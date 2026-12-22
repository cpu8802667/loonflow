from unittest.mock import patch
from django.db.models import F
from django.test import TestCase
from django.utils import timezone
from apps.account.models import Dept, UserDept
from apps.ticket.sla_models import TicketSLA, TicketSLAMetric
from apps.ticket.timing_models import TicketAssignmentSpan
from service.ticket.sla import bind_service, change_hold
from service.ticket.sla_dashboard import dashboard
from service.exception.custom_common_exception import CustomCommonException
from tests.test_services import test_ticket_sla as fixtures


class DashboardTests(TestCase):
    setUp = fixtures.TicketSLATests.setUp
    node = fixtures.TicketSLATests.node
    service = fixtures.TicketSLATests.service
    visit = fixtures.TicketSLATests.visit
    active = fixtures.TicketSLATests.active

    def read(self, **params):
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission', return_value=[self.flow.id]):
            return dashboard(self.tenant.id, self.user.id, 'app', params)

    def metric(self, scope='overall', state='overdue', category=''):
        sla = bind_service(self.tenant.id, self.ticket)
        return TicketSLAMetric.objects.create(tenant_id=self.tenant.id, sla=sla, key=scope+category, scope=scope,
            category=category, name=category or scope, target_seconds=3600, consumed_seconds=7200,
            state=state, calculated_at=timezone.now())

    def test_risks_deduplicated_and_stage_only_risk_is_included(self):
        self.service(); self.metric(); self.metric('stage', 'risk', 'approval')
        data = self.read()
        self.assertEqual(data['counts']['overdue'], 1)
        self.assertEqual(data['counts']['risk'], 0)
        self.assertEqual(data['total'], 1)
        self.assertEqual(data['items'][0]['id'], self.ticket.id)

    def test_missing_standard_not_counted_as_compliant(self):
        self.user.type = 'admin'; self.user.save()
        data = self.read(kind='missing')
        self.assertEqual(data['counts']['missing'], 1)
        self.assertIsNone(data['counts']['rate'])
        self.assertEqual(data['counts']['evaluated'], 0)
        self.assertEqual(data['item_type'], 'workflow')
        self.assertEqual(data['items'][0]['workflow_id'], self.flow.id)
        self.assertNotIn('sn', data['items'][0])

    def test_department_requires_leadership_and_existing_visibility_permission(self):
        self.user.type = 'normal'; self.user.save()
        with self.assertRaises(CustomCommonException):
            self.read(scope='department')
        dept = Dept.objects.create(tenant_id=self.tenant.id, name='运维', leader=self.user)
        UserDept.objects.create(tenant_id=self.tenant.id, user=self.other, dept=dept)
        with patch('service.ticket.sla_dashboard.has_permission', return_value=True), patch('service.permission.menu_permission.has_permission', return_value=True), patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.permission_grants') as grants:
            from apps.workflow.models import Version
            grants.return_value = Version.objects.filter(id=self.version.id).values(version_id=F('id'))
            data = self.read(scope='department')
        self.assertEqual(data['counts']['pending'], 0)
        self.assertTrue(data['department_available'])

    def test_finished_denominator_and_stage_drilldown(self):
        self.service(); metric = self.metric(state='met'); self.metric('stage', 'overdue', 'approval')
        visit = self.visit(end=timezone.now())
        TicketAssignmentSpan.objects.create(tenant_id=self.tenant.id, visit=visit, user_id=self.user.id, assigned_at=self.at)
        TicketSLA.objects.filter(pk=metric.sla_id).update(closed_at=timezone.now(), outcome='finished')
        data = self.read(kind='stage', category='approval')
        self.assertEqual(data['counts']['rate'], 100)
        self.assertEqual(data['stages'][0]['overdue'], 1)
        self.assertEqual(data['items'][0]['sla']['state'], 'overdue')
        TicketSLA.objects.filter(pk=metric.sla_id).update(outcome='force_closed')
        data = self.read()
        self.assertIsNone(data['counts']['rate'])
        self.assertEqual(data['counts']['excluded'], 1)

    def test_node_permission_overrides_directory_and_resume_remains_possible(self):
        self.service(); visit = self.visit(); self.active(); bind_service(self.tenant.id, self.ticket)
        self.approve.props = {}; self.approve.save()
        payload = {'operation':'suspend', 'visit_id':str(visit.id), 'reason':'等待资料'}
        with self.assertRaisesMessage(CustomCommonException, '工作流节点未开启'):
            change_hold(self.tenant.id, self.user.id, self.ticket.id, payload)
        self.approve.props = {'allow_hold':True}; self.approve.save()
        with self.assertRaisesMessage(CustomCommonException, '不允许整单'):
            change_hold(self.tenant.id, self.user.id, self.ticket.id, {**payload, 'scope':'ticket'})
        hold = change_hold(self.tenant.id, self.user.id, self.ticket.id, payload)
        self.approve.props = {}; self.approve.save()
        change_hold(self.tenant.id, self.user.id, self.ticket.id, {'operation':'resume', 'visit_id':str(visit.id)})
        hold.refresh_from_db()
        self.assertIsNotNone(hold.ended_at)

    def test_invalid_range_rejected(self):
        with self.assertRaises(CustomCommonException):
            self.read(days=365)

    def test_personal_data_respects_existing_ticket_visibility(self):
        from apps.ticket.models import User as TicketUser
        TicketUser.objects.filter(tenant_id=self.tenant.id, user=self.user).delete()
        self.assertEqual(self.read(kind='pending')['total'], 0)

    def test_action_metadata_uses_node_permission_not_catalog_flag(self):
        import json
        from django.test import RequestFactory
        from apps.ticket.sla_views import TicketSLAView
        self.service(); self.visit(); self.active(); bind_service(self.tenant.id, self.ticket)
        request = RequestFactory().get('/')
        request.META.update(HTTP_TENANTID=self.tenant.id, HTTP_USERID=self.user.id)
        with patch('service.ticket.ticket_base_service.ticket_base_service_ins.ticket_view_permission_check', return_value=True):
            self.approve.props = {}; self.approve.save()
            body = json.loads(TicketSLAView().get(request, self.ticket.id).content)
            self.assertEqual(body['data']['actions'], [])
            self.approve.props = {'allow_hold':True}; self.approve.save()
            body = json.loads(TicketSLAView().get(request, self.ticket.id).content)
            self.assertFalse(body['data']['actions'][0]['allow_whole_hold'])

    def test_invalid_hold_flags_rejected_when_publishing(self):
        from service.ticket.timing_rules import validate_nodes
        with self.assertRaises(CustomCommonException):
            validate_nodes(self.tenant.id, [{'type':'normal', 'props':{'allow_hold':'true'}}])
        with self.assertRaises(CustomCommonException):
            validate_nodes(self.tenant.id, [{'type':'end', 'props':{'allow_hold':True}}])

    def test_ordinary_user_cannot_access_diagnostics_or_counts(self):
        self.user.type = 'normal'; self.user.save()
        result = self.read()
        self.assertFalse(result['diagnostics_available'])
        self.assertNotIn('missing', result['counts'])
        self.assertNotIn('abnormal', result['counts'])
        for kind in ('missing', 'abnormal'):
            with self.assertRaisesMessage(CustomCommonException, '没有SLA管理检查权限'):
                self.read(kind=kind)

    def test_menu_role_grants_diagnostics_and_revocation_is_immediate(self):
        from apps.account.models import Role, UserRole
        self.user.type = 'normal'; self.user.save()
        role = Role.objects.create(tenant_id=self.tenant.id, kind='menu', name='SLA检查员', menu_permissions=['sla_diagnostics'])
        membership = UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=role)
        result = self.read(kind='missing')
        self.assertTrue(result['diagnostics_available'])
        self.assertFalse(result['can_configure_sla'])
        self.assertEqual(result['total'], 1)
        membership.delete()
        with self.assertRaises(CustomCommonException):
            self.read(kind='missing')

    def test_workflow_admin_diagnostics_are_limited_to_granted_versions(self):
        from apps.workflow.models import Permission, Record as Workflow, Version, BasicInfo
        self.user.type = 'normal'; self.user.save()
        Permission.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version,
            permission='admin', target_type='user', target=str(self.user.id))
        other_flow = Workflow.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=other_flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=other_flow, version=version, name='其他工作流')
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission', return_value=[self.flow.id, other_flow.id]):
            result = dashboard(self.tenant.id, self.user.id, 'app', {'kind':'missing'})
        self.assertEqual(result['total'], 1)
        self.assertEqual(result['items'][0]['workflow_id'], self.flow.id)

    def test_configured_workflow_is_not_missing_even_if_ticket_was_unmatched(self):
        self.user.type = 'admin'; self.user.save()
        self.service()
        self.assertEqual(self.read(kind='missing')['total'], 0)
        from apps.ticket.models import User as TicketUser
        TicketUser.objects.filter(tenant_id=self.tenant.id, user=self.user).delete()
        self.assertEqual(self.read(kind='missing')['total'], 0)
        from apps.ticket.sla_models import SLAService
        SLAService.objects.all().delete()
        self.assertEqual(self.read(kind='missing')['total'], 1)
