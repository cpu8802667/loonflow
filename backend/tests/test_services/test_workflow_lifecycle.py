import json
from django.test import TestCase, RequestFactory
from apps.account.models import User, Tenant
from apps.workflow.models import Record, Version, BasicInfo, Draft
from apps.workflow.lifecycle_views import WorkflowLifecycleView
from apps.workflow.draft_views import WorkflowDraftDetailView
from service.workflow.workflow_catalog_service import get_workflow_catalog
from service.workflow.workflow_base_service import workflow_base_service_ins
from service.ticket.ticket_base_service import ticket_base_service_ins
from service.exception.custom_common_exception import CustomCommonException

class WorkflowLifecycleTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Lifecycle')
        self.user = User.objects.create(tenant_id=self.tenant.id, email='lifecycle@example.com', type='admin')
        self.flow = Record.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, type='default', name='v1')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='Flow', description='')
        self.draft = Draft.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, source_workflow_id=self.flow.id, revision=1, title='Flow')

    def request(self, method, payload):
        req = getattr(RequestFactory(), method)('/api/v1.0/workflows', data=json.dumps(payload), content_type='application/json')
        req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_EMAIL=self.user.email, HTTP_APPNAME='loonflow')
        return req

    def test_catalog_groups_by_workflow_before_pagination(self):
        Draft.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, source_workflow_id=self.flow.id, title='Other draft')
        result = get_workflow_catalog(self.tenant.id, self.user.id, grouped=True, per_page=1)
        self.assertEqual(result['total'], 1)
        row = result['workflow_info_list'][0]
        self.assertEqual(row['status'], 'published')
        self.assertEqual(row['draft_count'], 2)

    def test_disable_blocks_creation_and_old_version_form_then_reenable(self):
        response = WorkflowLifecycleView.as_view()(self.request('patch', {'is_active': False}), workflow_id=self.flow.id)
        self.assertEqual(json.loads(response.content)['code'], 0)
        with self.assertRaises(CustomCommonException):
            ticket_base_service_ins.new_ticket(self.tenant.id, 'loonflow', self.user.id, {'workflow_id': str(self.flow.id)})
        with self.assertRaises(CustomCommonException):
            workflow_base_service_ins.get_ticket_creation_form(self.flow.id, self.tenant.id, self.user.id, 'v1')
        row = get_workflow_catalog(self.tenant.id, self.user.id, grouped=True)['workflow_info_list'][0]
        self.assertFalse(row['is_active'])
        WorkflowLifecycleView.as_view()(self.request('patch', {'is_active': True}), workflow_id=self.flow.id)
        self.flow.refresh_from_db(); self.assertTrue(self.flow.is_active)

    def test_lifecycle_rejects_foreign_tenant_and_ordinary_user(self):
        foreign = Record.objects.create(tenant_id=Tenant.objects.create(name='Other').id)
        response = WorkflowLifecycleView.as_view()(self.request('patch', {'is_active': False}), workflow_id=foreign.id)
        self.assertEqual(json.loads(response.content)['code'], -1)
        self.user.type = 'normal'; self.user.save()
        response = WorkflowLifecycleView.as_view()(self.request('patch', {'is_active': False}), workflow_id=self.flow.id)
        self.assertEqual(json.loads(response.content)['code'], -1)

    def test_delete_owned_draft_checks_revision_and_preserves_published_workflow(self):
        view = WorkflowDraftDetailView.as_view()
        response = view(self.request('delete', {'revision': 0}), draft_id=self.draft.id)
        self.assertEqual(response.status_code, 409)
        response = view(self.request('delete', {'revision': 1}), draft_id=self.draft.id)
        self.assertEqual(json.loads(response.content)['code'], 0)
        self.draft.refresh_from_db(); self.assertTrue(self.draft.archived)
        self.assertTrue(Record.objects.filter(id=self.flow.id, is_active=True).exists())
        self.assertEqual(get_workflow_catalog(self.tenant.id, self.user.id, grouped=True)['workflow_info_list'][0]['draft_count'], 0)
