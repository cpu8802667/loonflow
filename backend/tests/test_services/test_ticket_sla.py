from datetime import datetime, timedelta
from unittest.mock import patch
from zoneinfo import ZoneInfo
from django.test import TestCase, SimpleTestCase
from django.utils import timezone
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Node as WorkflowNode, Edge, Component
from apps.ticket.models import Record, Node, FlowHistory, User as TicketUser
from apps.ticket.timing_models import TicketNodeVisit, TicketTimingEvent
from apps.ticket.sla_models import SLAService, TicketSLA, TicketHold
from service.ticket.sla import refresh_ticket, bind_service, change_hold, require_resumed
from service.ticket.sla_catalog import save_service
from service.ticket.service_time import add_service_seconds, visit_time
from service.ticket.timing_rules import DEFAULTS
from service.ticket.timing_summary import calculate_visit
from service.exception.custom_common_exception import CustomCommonException


class ServiceClockTests(SimpleTestCase):
    def test_deadline_skips_weekends_and_holiday(self):
        zone = ZoneInfo('Asia/Shanghai')
        policy = {'data': {**DEFAULTS[-1][3], 'exceptions': {'2026-12-21': []}}}
        self.assertEqual(add_service_seconds(datetime(2026, 12, 18, 17, tzinfo=zone), 7200, policy), datetime(2026, 12, 22, 10, tzinfo=zone))


class TicketSLATests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='SLA')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Owner', email='sla@example.com')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='Other', email='sla2@example.com')
        self.flow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='虚机申请')
        self.start = self.node('开始', 'start')
        self.start.props = {'field_permissions': {'vm_type': 'optional'}}; self.start.save()
        self.approve = self.node('初审', 'normal')
        self.review = self.node('复审', 'normal')
        self.end = self.node('结束', 'end')
        self.edge = Edge.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version,
            source_node=self.start, target_node=self.approve, name='提交', type='accept', props={}, layout={})
        self.ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.flow,
            workflow_version=self.version, title='测试SLA', act_state='on_going')
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, user=self.user, as_creator=True, as_assignee=True)
        self.at = timezone.now()-timedelta(hours=3)
        history = FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.start,
            action=self.edge, action_type='create', processor_type='user', processor=str(self.user.id), ticket_data={'vm_type': 'kvm'})
        TicketTimingEvent.objects.filter(history_id=history.id).update(occurred_at=self.at)
        self.policy = {'code': '24x7', 'revision': 1, 'name': '7×24', 'data': DEFAULTS[-2][3]}

    def node(self, name, kind):
        return WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, type=kind,
            name=name, props={'allow_hold': True, 'allow_whole_hold': True} if kind == 'normal' else {}, layout={})

    def service(self, code='vm', conditions=None, target=4*3600, created=None):
        row = SLAService.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow_id=self.flow.id,
            code=code, name='虚机服务', effective_from=self.at-timedelta(days=1), policy=self.policy,
            targets=[{'scope': 'overall', 'seconds': target}, {'scope': 'stage', 'category': 'approval', 'name': '审批', 'seconds': 3600}],
            conditions=conditions or [], pause_categories=['approval'], pause_reasons=['等待资料'], allow_ticket_hold=True)
        SLAService.objects.filter(pk=row.pk).update(created_at=created or self.at-timedelta(hours=1))
        row.refresh_from_db()
        return row

    def visit(self, node=None, start=None, end=None):
        node = node or self.approve
        return TicketNodeVisit.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, sn=self.ticket.sn,
            workflow_id=self.flow.id, version_id=self.version.id, node_id=node.id, node_name=node.name, node_type=node.type,
            category='approval', category_name='审批', entered_at=start or self.at, left_at=end,
            raw_seconds=(end-(start or self.at)).total_seconds() if end else None, policy=self.policy)

    def active(self, node=None):
        Node.objects.bulk_create([Node(tenant_id=self.tenant.id, ticket=self.ticket, node=node or self.approve,
            assignee_type='users', assignee=str(self.user.id), all_assignee_result={})])

    def test_parallel_stage_uses_union_and_directory_snapshot_is_frozen(self):
        directory = self.service()
        self.visit(); self.visit(self.review)
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        sla = TicketSLA.objects.get(ticket_id=self.ticket.id)
        self.assertEqual(sla.metrics.get(key='stage:approval').consumed_seconds, 7200)
        self.assertEqual(sla.metrics.get(key='stage:approval').state, 'overdue')
        self.assertEqual(sla.metrics.get(key='overall').consumed_seconds, 7200)
        SLAService.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow_id=self.flow.id,
            code=directory.code, name='放宽目标', revision=2, enabled=True, effective_from=timezone.now(), policy=self.policy,
            targets=[{'scope': 'overall', 'seconds': 100*3600}])
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        sla.refresh_from_db(); self.assertEqual(sla.snapshot['revision'], 1)
        self.assertEqual(sla.metrics.get(key='overall').target_seconds, 4*3600)

    def test_branch_hold_does_not_stop_overall_sla_and_whole_hold_does(self):
        self.service(); visit = self.visit()
        TicketHold.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, visit=visit,
            reason='等待资料', started_at=self.at+timedelta(minutes=30), ended_at=self.at+timedelta(minutes=90), started_by=self.user.id)
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        sla = TicketSLA.objects.get(ticket_id=self.ticket.id)
        self.assertEqual(sla.metrics.get(key='overall').consumed_seconds, 7200)
        self.assertEqual(sla.metrics.get(key='stage:approval').consumed_seconds, 3600)
        TicketHold.objects.filter(visit=visit).update(scope='ticket')
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        self.assertEqual(sla.metrics.get(key='overall').consumed_seconds, 3600)

    def test_overlapping_global_holds_do_not_double_subtract_and_calendar_overlap_is_not_double_deducted(self):
        self.service()
        zone = ZoneInfo('Asia/Shanghai')
        start = datetime(2026, 12, 18, 9, tzinfo=zone)
        visit = self.visit(start=start)
        for lower, upper in [(10, 14), (11, 13)]:
            other = visit if lower == 10 else self.visit(self.review, start=start)
            TicketHold.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, visit=other, scope='ticket',
                reason='等待资料', started_at=start.replace(hour=lower), ended_at=start.replace(hour=upper), started_by=self.user.id)
        policy = {'data': DEFAULTS[-1][3]}
        effective, held, service = visit_time(visit, start, start.replace(hour=17), policy)
        self.assertEqual((effective, held, service), (4*3600, 4*3600, 4*3600))
        calculate_visit(visit, start.replace(hour=17), policy)
        self.assertEqual(visit.ticketvisitmetric.held_seconds, 4*3600)
        self.assertEqual(visit.ticketvisitmetric.raw_seconds, 8*3600)

    def test_unknown_and_conflicting_directories_are_not_treated_as_met(self):
        self.assertEqual(bind_service(self.tenant.id, self.ticket).binding, 'unconfigured')
        TicketSLA.objects.all().delete()
        Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, parent_component_id=None,
            type='radio', component_key='vm_type', component_name='虚机类型', props={}, layout={})
        conditions = [{'conditions': [{'field_type': 'radio', 'field_name': 'vm_type', 'operator': '==', 'value': 'kvm'}]}]
        self.service('one', conditions); self.service('two', conditions)
        self.assertEqual(bind_service(self.tenant.id, self.ticket).binding, 'conflict')
        self.assertFalse(TicketSLA.objects.get().metrics.exists())

    def test_conditional_directory_wins_over_default_and_uses_submission_values(self):
        self.service()
        Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, parent_component_id=None,
            type='radio', component_key='vm_type', component_name='虚机类型', props={}, layout={})
        conditions = [{'conditions': [{'field_type': 'radio', 'field_name': 'vm_type', 'operator': '==', 'value': 'kvm'}]}]
        specific = self.service('special', conditions)
        self.assertEqual(bind_service(self.tenant.id, self.ticket).service_id, specific.id)

    def test_suspend_resume_permission_and_progress_guard(self):
        self.service(); visit = self.visit(); self.active()
        bind_service(self.tenant.id, self.ticket)
        with self.assertRaises(CustomCommonException):
            change_hold(self.tenant.id, self.other.id, self.ticket.id, {'operation': 'suspend', 'visit_id': str(visit.id), 'reason': '等待资料'})
        with patch('service.ticket.sla.timezone.now', return_value=self.at+timedelta(hours=1)):
            hold = change_hold(self.tenant.id, self.user.id, self.ticket.id, {'operation': 'suspend', 'visit_id': str(visit.id), 'reason': '等待资料'})
        with self.assertRaises(CustomCommonException):
            require_resumed(self.tenant.id, self.ticket.id, 'agree', self.approve.id)
        require_resumed(self.tenant.id, self.ticket.id, 'add_comment', self.approve.id)
        require_resumed(self.tenant.id, self.ticket.id, 'force_close', self.approve.id)
        with patch('service.ticket.sla.timezone.now', return_value=self.at+timedelta(hours=2)):
            change_hold(self.tenant.id, self.user.id, self.ticket.id, {'operation': 'resume', 'visit_id': str(visit.id)})
        hold.refresh_from_db(); self.assertEqual((hold.ended_at-hold.started_at).total_seconds(), 3600)
        require_resumed(self.tenant.id, self.ticket.id, 'agree', self.approve.id)

    def test_first_response_does_not_count_submit_or_comments(self):
        service = self.service()
        service.targets += [{'scope': 'response', 'seconds': 1800}]; service.save()
        self.visit()
        TicketTimingEvent.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, sn=self.ticket.sn,
            workflow_id=self.flow.id, version_id=self.version.id, source_id=self.approve.id, action='comment',
            operator=str(self.user.id), occurred_at=self.at+timedelta(minutes=5))
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(minutes=40))
        self.assertEqual(TicketSLA.objects.get().metrics.get(key='response').state, 'overdue')

    def test_abnormal_closure_is_not_met(self):
        self.service(); self.visit(end=self.at+timedelta(minutes=5))
        self.ticket.act_state = 'force_closed'; self.ticket.save()
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(minutes=5))
        self.assertEqual(set(TicketSLA.objects.get().metrics.values_list('state', flat=True)), {'abnormal'})

    def test_catalog_rejects_duplicate_default_and_stale_revisions(self):
        payload = {'code': 'default', 'name': '默认目录', 'workflow_id': str(self.flow.id), 'targets': [{'scope': 'overall', 'seconds': 3600}]}
        first = save_service(self.tenant.id, self.user.id, payload)
        with self.assertRaises(CustomCommonException):
            save_service(self.tenant.id, self.user.id, {**payload, 'code': 'duplicate'})
        with self.assertRaises(CustomCommonException):
            save_service(self.tenant.id, self.user.id, {**payload, 'revision': 0})
        second = save_service(self.tenant.id, self.user.id, {**payload, 'revision': 1, 'enabled': False})
        self.assertEqual(second.revision, 2)
        first.refresh_from_db(); self.assertTrue(first.enabled)

    def test_unavailable_condition_field_does_not_silently_match_default(self):
        self.service()
        self.service('incompatible', [{'conditions': [{'field_type': 'text', 'field_name': 'retired', 'operator': 'is_empty'}]}])
        sla = bind_service(self.tenant.id, self.ticket)
        self.assertEqual(sla.binding, 'configuration_error')
        self.assertIsNone(sla.service_id)

    def test_refresh_batch_marks_only_successful_events_and_releases_lease(self):
        from service.ticket.sla import refresh_tenant
        from apps.ticket.sla_models import SLARefreshLease
        self.service(); self.visit()
        result = refresh_tenant(self.tenant.id)
        self.assertEqual((result['tickets'], result['failed']), (1, 0))
        self.assertFalse(TicketTimingEvent.objects.filter(sla_processed_at__isnull=True).exists())
        self.assertLessEqual(SLARefreshLease.objects.get().expires_at, timezone.now())
        SLARefreshLease.objects.filter(tenant_id=self.tenant.id).update(expires_at=timezone.now()+timedelta(minutes=1))
        self.assertEqual(refresh_tenant(self.tenant.id), {'skipped': True})

    def test_hold_does_not_reset_consumed_sla_on_resume(self):
        self.service(); visit = self.visit(); self.active()
        bind_service(self.tenant.id, self.ticket)
        TicketHold.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, visit=visit, scope='ticket',
            reason='等待资料', started_at=self.at+timedelta(minutes=30), ended_at=self.at+timedelta(minutes=90), started_by=self.user.id)
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        metric = TicketSLA.objects.get().metrics.get(key='overall')
        self.assertEqual(metric.consumed_seconds, 3600)
        self.assertEqual(metric.remaining_seconds, 3*3600)
        self.assertEqual(metric.due_at, self.at+timedelta(hours=5))

    def test_service_published_after_submission_does_not_retroactively_bind(self):
        self.service(created=timezone.now())
        self.assertEqual(bind_service(self.tenant.id, self.ticket).binding, 'unconfigured')

    def test_duplicate_hold_is_rejected_and_terminal_close_ends_the_hold(self):
        from service.ticket.timing import finish
        self.service(); visit = self.visit(); self.active()
        bind_service(self.tenant.id, self.ticket)
        payload = {'operation': 'suspend', 'visit_id': str(visit.id), 'reason': '等待资料'}
        hold = change_hold(self.tenant.id, self.user.id, self.ticket.id, payload)
        with self.assertRaises(CustomCommonException):
            change_hold(self.tenant.id, self.user.id, self.ticket.id, payload)
        finish(visit, timezone.now(), 'force_closed')
        hold.refresh_from_db(); self.assertTrue(hold.ended_at)

    def test_missing_terminal_visit_timing_is_not_claimed_as_met(self):
        self.service(); self.visit()
        self.ticket.act_state = 'finished'; self.ticket.save()
        refresh_ticket(self.tenant.id, self.ticket.id)
        self.assertEqual(set(TicketSLA.objects.get().metrics.values_list('state', flat=True)), {'data_incomplete'})

    def test_catalog_api_requires_explicit_permission_and_rejects_cross_tenant_workflow(self):
        import json
        from django.test import RequestFactory
        from apps.ticket.sla_views import SLAServiceView
        request = RequestFactory().get('/api/v1.0/manage/sla/services', HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id))
        self.assertEqual(json.loads(SLAServiceView().get(request).content)['code'], -1)
        other_tenant = Tenant.objects.create(name='Other tenant')
        other_flow = Workflow.objects.create(tenant_id=other_tenant.id)
        with self.assertRaises(CustomCommonException):
            save_service(self.tenant.id, self.user.id, {'code': 'other', 'name': '跨租户', 'workflow_id': str(other_flow.id), 'targets': [{'scope': 'overall', 'seconds': 3600}]})

    def test_active_whole_hold_freezes_metrics_and_suppresses_moving_deadline(self):
        self.service(); visit = self.visit()
        TicketHold.objects.create(tenant_id=self.tenant.id, ticket_id=self.ticket.id, visit=visit, scope='ticket', reason='等待资料',
            started_at=self.at+timedelta(minutes=10), started_by=self.user.id)
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(hours=2))
        metric = TicketSLA.objects.get().metrics.get(key='overall')
        self.assertEqual(metric.state, 'held')
        self.assertEqual(metric.consumed_seconds, 600)
        self.assertIsNone(metric.due_at)

    def test_terminal_without_completion_evidence_is_not_claimed_as_met(self):
        self.service()
        self.ticket.act_state = 'finished'; self.ticket.save()
        refresh_ticket(self.tenant.id, self.ticket.id)
        self.assertEqual(TicketSLA.objects.get().metrics.get(key='overall').state, 'data_incomplete')

    def test_first_response_counts_real_human_action(self):
        service = self.service(); service.targets += [{'scope': 'response', 'seconds': 1800}]; service.save()
        self.visit()
        history = FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.approve,
            action_type='accept', processor_type='user', processor=str(self.user.id))
        TicketTimingEvent.objects.filter(history_id=history.id).update(occurred_at=self.at+timedelta(minutes=10))
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(minutes=40))
        response = TicketSLA.objects.get().metrics.get(key='response')
        self.assertEqual(response.state, 'met')
        self.assertEqual(response.consumed_seconds, 600)

    def test_automatic_child_driver_does_not_fake_human_response(self):
        service = self.service(); service.targets += [{'scope': 'response', 'seconds': 1800}]; service.save()
        self.visit()
        self.approve.props = {'assignee_type': 'childticket'}; self.approve.save()
        history = FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.approve,
            action_type='accept', processor_type='user', processor=str(self.user.id))
        TicketTimingEvent.objects.filter(history_id=history.id).update(occurred_at=self.at+timedelta(minutes=10))
        refresh_ticket(self.tenant.id, self.ticket.id, self.at+timedelta(minutes=40))
        self.assertEqual(TicketSLA.objects.get().metrics.get(key='response').state, 'overdue')

    def test_retired_owner_does_not_prevent_disabling_a_service(self):
        row = self.service(); row.owner_id = self.other.id; row.save()
        self.other.is_active = False; self.other.save()
        disabled = save_service(self.tenant.id, self.user.id, {'code': row.code, 'name': row.name,
            'workflow_id': str(self.flow.id), 'revision': row.revision, 'owner_id': str(self.other.id),
            'enabled': False, 'targets': row.targets})
        self.assertFalse(disabled.enabled)
        row.refresh_from_db(); self.assertTrue(row.enabled)

    def test_future_default_schedule_cannot_overlap_a_new_default(self):
        row = self.service(); row.enabled = False; row.save()
        SLAService.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow_id=self.flow.id, code=row.code,
            name='未来启用', revision=2, enabled=True, effective_from=timezone.now()+timedelta(days=2), policy=self.policy, targets=row.targets)
        with self.assertRaises(CustomCommonException):
            save_service(self.tenant.id, self.user.id, {'code': 'new-default', 'name': '新默认', 'workflow_id': str(self.flow.id), 'targets': [{'scope': 'overall', 'seconds': 3600}]})
