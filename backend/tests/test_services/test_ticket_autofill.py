from unittest.mock import patch
from django.test import TestCase
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Component, Node as WorkflowNode
from apps.ticket.models import Record, CustomField, User as TicketUser
from service.ticket.autofill import autofill
from service.exception.custom_common_exception import CustomCommonException


class TicketAutofillTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Fill')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='User', type='normal', email='fill@example.com')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='Other', type='normal', email='fill2@example.com')
        self.flow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='申请')
        self.source = self.ticket('finished')
        self.app = patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission', return_value=[str(self.flow.id)]).start()
        patch('service.permission.menu_permission.permissions', return_value=set()).start()
        self.addCleanup(patch.stopall)

    def ticket(self, state, owner=None, version=None):
        ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=(owner or self.user).id,
            workflow=self.flow, workflow_version=version or self.version, title='历史申请', act_state=state)
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=ticket, user=owner or self.user, as_creator=True)
        return ticket

    def call(self, **kwargs):
        return autofill(str(self.tenant.id), str(self.user.id), 'loonflow', str(self.flow.id), str(self.version.id), **kwargs)

    def test_only_natural_completion_same_version_and_visible_history(self):
        for state in ['closed', 'force_closed', 'in_draft', 'on-going', 'rejected']:
            self.ticket(state)
        self.ticket('finished', self.other)
        old = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='old', type='archived')
        self.ticket('finished', version=old)
        data = self.call(keyword=self.source.sn[-6:])
        self.assertEqual([row['id'] for row in data['items']], [str(self.source.id)])
        self.assertEqual(self.call()['total'], 1)

    def test_direct_source_cannot_bypass_scope(self):
        for ticket in [self.ticket('force_closed'), self.ticket('finished', self.other)]:
            with self.assertRaises(CustomCommonException):
                self.call(source=str(ticket.id))
        self.app.return_value = []
        with self.assertRaises(CustomCommonException):
            self.call()

    def test_copy_only_editable_plain_fields_and_never_changes_database(self):
        definitions = [{'component_key': key, 'component_name': key, 'type': kind,
                        'component_permission': permission, 'props': {}}
                       for key, kind, permission in [('title', 'title', 'required'), ('cpu', 'number', 'optional'),
                           ('secret', 'sensitive', 'optional'), ('picture', 'image', 'optional'),
                           ('sn', 'sn', 'readonly'), ('locked', 'text', 'readonly')]]
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='cpu', field_type='number', number_value=4)
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='locked', field_type='text', common_value='approval only')
        form = [{'type': 'row', 'children': definitions}]
        with patch('service.workflow.workflow_base_service.workflow_base_service_ins.get_ticket_creation_form', return_value=(form, {})), \
             patch('service.workflow.workflow_base_service.workflow_base_service_ins.get_workflow_view_form', return_value=form):
            before = Record.objects.count()
            data = self.call(source=str(self.source.id))
            self.assertEqual({row['key'] for row in data['fields']}, {'title', 'cpu'})
            self.assertEqual(data['skipped'], ['secret', 'picture'])
            self.assertEqual(Record.objects.count(), before)
            self.source.refresh_from_db()
            self.assertEqual(self.source.act_state, 'finished')

    def test_unselected_linked_fields_are_not_copied(self):
        form = [{'type': 'row', 'children': [
            {'component_key': 'choice', 'component_name': '选择', 'type': 'radio', 'component_permission': 'optional',
             'props': {'options_with_keys': [{'key': 'yes'}], 'option_visibility': [{'option_key': 'yes', 'show_field_keys': ['details']}]}},
            {'component_key': 'details', 'component_name': '说明', 'type': 'text', 'component_permission': 'optional', 'props': {}}
        ]}]
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='choice', field_type='radio', common_value='no')
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='details', field_type='text', common_value='not visible')
        with patch('service.workflow.workflow_base_service.workflow_base_service_ins.get_ticket_creation_form', return_value=(form, {})), \
             patch('service.workflow.workflow_base_service.workflow_base_service_ins.get_workflow_view_form', return_value=form):
            data = self.call(source=str(self.source.id))
            self.assertNotIn('details', {row['key'] for row in data['fields']})

    def test_real_form_schema_respects_start_node_permissions(self):
        row = Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version,
            parent_component_id=None, type='row', component_key='row', component_name='行', props={}, layout={})
        for key in ['title', 'custom_field_cpu', 'hidden']:
            Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version,
                parent_component=row, type='title' if key == 'title' else 'text', component_key=key,
                component_name=key, props={}, layout={})
        WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version,
            type='start', name='开始', props={'field_permissions': {'title': 'required', 'custom_field_cpu': 'optional', 'hidden': 'hidden'}}, layout={})
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='custom_field_cpu', field_type='text', common_value='8')
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=self.source, field_key='hidden', field_type='text', common_value='not copied')
        with patch('service.workflow.workflow_base_service.workflow_base_service_ins.build_workflow_metadata_for_ticket_form', return_value={}), \
             patch('service.ticket.ticket_progress_service.get_creation_flow_steps', return_value=[]):
            data = self.call(source=str(self.source.id))
            self.assertEqual({item['key']: item['value'] for item in data['fields']}, {'title': '历史申请', 'custom_field_cpu': '8'})
