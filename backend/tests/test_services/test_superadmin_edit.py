from unittest.mock import patch
import json
from django.test import TestCase, RequestFactory, override_settings
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, Component, BasicInfo, Node as WorkflowNode
from apps.ticket.models import Record as Ticket, Node, CustomField, FlowHistory, SuperAdminEditAudit
from service.ticket.superadmin_edit import form, save_form, save_history, history_revision
from service.ticket.ticket_field_service import ticket_field_service_ins
from service.exception.custom_common_exception import CustomCommonException


class SuperAdminEditTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Audit')
        self.admin = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='a@test.com', type='admin')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Dispatcher', email='d@test.com', type='user')
        self.workflow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Test', description='')
        self.row = Component.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            type='row', component_key='row', component_name='row', layout={}, props={}, parent_component_id=None)
        for key in ['visible', 'future', 'hidden']:
            Component.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
                type='text', component_key=key, component_name=key, layout={}, props={}, parent_component=self.row)
        self.current = WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            name='Current', type='common', layout={}, props={'field_permissions': {'visible': 'readonly', 'hidden': 'hidden'}})
        self.future = WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            name='Future', type='common', layout={}, props={'field_permissions': {'future': 'required'}})
        self.ticket = Ticket.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, workflow_version=self.version,
            creator_id=self.admin.id, title='test', act_state='on_going')
        self.active = Node.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.current,
            assignee_type='users', assignee=str(self.user.id), all_assignee_result={str(self.user.id): ''})
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, field_key='visible', field_type='text', common_value='before')
        self.history = FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.current,
            processor_type='user', processor=str(self.user.id), action_type='accept', comment='original', ticket_data={})

    def data(self, **updates):
        schema = form(self.tenant.id, self.admin.id, self.ticket.id)
        return dict({'node_id': schema['node_id'], 'revision': schema['revision'], 'reason': '修正填写错误', 'fields': {'visible': 'after'}}, **updates)

    def test_superadmin_only_and_no_future_or_hidden_field(self):
        with self.assertRaises(CustomCommonException): form(self.tenant.id, self.user.id, self.ticket.id)
        schema = form(self.tenant.id, self.admin.id, self.ticket.id)
        self.assertEqual([f['component_key'] for row in schema['form_schema']['component_info_list'] for f in row['children']], ['visible'])
        for key in ['future', 'hidden']:
            with self.assertRaises(CustomCommonException): save_form(self.tenant.id, self.admin.id, self.ticket.id, self.data(fields={key: 'forged'}))
        with self.assertRaises(CustomCommonException): form(self.tenant.id, self.admin.id, self.ticket.id, str(self.future.id))

    def test_edit_readonly_field_audits_without_flow_history_or_notifications(self):
        with patch('tasks.flow_notification_task.apply_async') as notify, patch('tasks.flow_action_hook_task.apply_async') as hook:
            with self.captureOnCommitCallbacks(execute=True): save_form(self.tenant.id, self.admin.id, self.ticket.id, self.data())
            notify.assert_not_called(); hook.assert_not_called()
        self.assertEqual(CustomField.objects.get(ticket=self.ticket, field_key='visible').common_value, 'after')
        self.assertEqual(FlowHistory.objects.filter(ticket=self.ticket).count(), 1)
        record = SuperAdminEditAudit.objects.get(ticket=self.ticket)
        self.assertEqual(record.before, {'visible': 'before'})
        self.assertEqual(record.after, {'visible': 'after'})
        self.active.refresh_from_db(); self.assertTrue(self.active.is_active)

    def test_stale_form_and_route_changes_rejected(self):
        data = self.data()
        CustomField.objects.filter(ticket=self.ticket, field_key='visible').update(common_value='newer')
        with self.assertRaises(CustomCommonException): save_form(self.tenant.id, self.admin.id, self.ticket.id, data)
        data = self.data()
        self.active.is_active = False; self.active.save()
        with self.assertRaises(CustomCommonException): save_form(self.tenant.id, self.admin.id, self.ticket.id, data)
        self.assertFalse(SuperAdminEditAudit.objects.exists())

    @override_settings(SENSITIVE_FIELD_ENCRYPTION_KEY='audit-test-only-key')
    def test_sensitive_force_edit_keeps_plaintext_out_of_storage_and_audit(self):
        self.current.props['field_permissions']['secret'] = 'readonly'; self.current.save()
        Component.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, parent_component=self.row,
            type='sensitive', component_key='secret', component_name='Secret', props={}, layout={})
        save_form(self.tenant.id, self.admin.id, self.ticket.id, self.data(fields={'secret': 'private-content'}))
        stored = CustomField.objects.get(ticket=self.ticket, field_key='secret')
        self.assertNotIn('private-content', stored.rich_text_value)
        record = SuperAdminEditAudit.objects.get()
        self.assertNotIn('private-content', json.dumps([record.before, record.after]))
        self.assertEqual(record.after['secret'], {'sensitive_set': True})

    def test_history_edit_preserves_routing_and_original_event_time(self):
        created = self.history.created_at
        changes = {'comment': 'corrected', 'processor_id': str(self.admin.id), 'action_name': '修正展示', 'operation_time': '2026-12-16T08:00:00+08:00'}
        save_history(self.tenant.id, self.admin.id, self.ticket.id, self.history.id,
            {'revision': history_revision(self.history), 'reason': '修正记录', 'changes': changes})
        self.history.refresh_from_db()
        self.assertEqual(self.history.node_id, self.current.id)
        self.assertEqual(self.history.processor, str(self.user.id))
        self.assertEqual(self.history.action_type, 'accept')
        self.assertEqual(self.history.created_at, created)
        self.assertEqual(self.history.comment, 'corrected')
        self.assertEqual(FlowHistory.objects.count(), 1)
        self.assertEqual(SuperAdminEditAudit.objects.get().kind, 'history')
        from service.ticket.ticket_flow_history_service import ticket_flow_history_service_ins
        item = ticket_flow_history_service_ins.get_ticket_flow_history(self.tenant.id, self.ticket.id)['ticket_flow_history_object_format_list'][0]
        self.assertEqual(item['processor_info']['processor'], str(self.admin.id))
        self.assertEqual(item['action_name'], '修正展示')
        self.assertEqual(item['created_at'], self.history.display_overrides['operation_time'])

    def test_history_cannot_change_route_or_cross_ticket_and_requires_revision_and_reason(self):
        for changes in [{'node_id': str(self.future.id)}, {'action_type': 'reject'}]:
            with self.assertRaises(CustomCommonException): save_history(self.tenant.id, self.admin.id, self.ticket.id, self.history.id,
                {'revision': history_revision(self.history), 'reason': 'test', 'changes': changes})
        with self.assertRaises(CustomCommonException): save_history(self.tenant.id, self.user.id, self.ticket.id, self.history.id, {})
        with self.assertRaises(CustomCommonException): save_history(self.tenant.id, self.admin.id, self.ticket.id, self.history.id,
            {'revision': 'outdated', 'reason': 'test', 'changes': {'comment': 'bad'}})
        with self.assertRaises(CustomCommonException): save_form(self.tenant.id, self.admin.id, self.ticket.id, self.data(reason=''))

    def test_http_endpoints_enforce_superadmin_and_ticket_scope(self):
        from apps.ticket.views import SuperAdminFormEditView, SuperAdminHistoryEditView
        from service.account.account_base_service import account_base_service_ins
        factory = RequestFactory()
        with patch.object(account_base_service_ins, 'app_ticket_permission_check'):
            request = factory.get('/', HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
            self.assertEqual(json.loads(SuperAdminFormEditView.as_view()(request, ticket_id=str(self.ticket.id)).content)['code'], -1)
            request = factory.post('/', json.dumps(self.data()), content_type='application/json',
                HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.admin.id), HTTP_APPNAME='loonflow')
            response = SuperAdminFormEditView.as_view()(request, ticket_id=str(self.ticket.id))
            self.assertEqual(json.loads(response.content)['code'], 0)
            other = Ticket.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, workflow_version=self.version,
                creator_id=self.admin.id, title='other')
            request = factory.post('/', json.dumps({'revision': history_revision(self.history), 'reason': 'test', 'changes': {'comment': 'forged'}}),
                content_type='application/json', HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.admin.id), HTTP_APPNAME='loonflow')
            response = SuperAdminHistoryEditView.as_view()(request, ticket_id=str(other.id), history_id=str(self.history.id))
            self.assertEqual(json.loads(response.content)['code'], -1)
            self.history.refresh_from_db()
            self.assertEqual(self.history.comment, 'original')
