from datetime import date
from decimal import Decimal
from unittest.mock import patch
import json
from django.test import TestCase
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Node as WorkflowNode, Component
from apps.ticket.models import Record, Node, User as TicketUser, CustomField
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.ticket.ticket_search import search_fields
from service.exception.custom_common_exception import CustomCommonException


class TicketSearchTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Search')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Owner', email='search@example.com', type='normal')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='Other', email='other.search@example.com')
        self.flow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='虚机申请')
        self.fields = {}
        types = {'hostname': 'text', 'vm_type': 'radio', 'cpu': 'number', 'networks': 'checkbox', 'planned': 'date', 'cost': 'number', 'secret': 'sensitive', 'details': 'text'}
        for key, kind in types.items():
            props = {}
            if kind in ('radio', 'checkbox'):
                props['options_with_keys'] = [{'key': value, 'label': label} for value, label in [('kvm', '虚拟机'), ('desktop', '虚拟桌面')]] if kind == 'radio' else [{'key': 'net', 'label': '内网'}, {'key': 'net-long', 'label': '扩展网络'}]
            if key == 'vm_type':
                props['option_visibility'] = [{'option_key': 'kvm', 'show_field_keys': ['details']}]
            self.fields[key] = Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, parent_component_id=None, type=kind, component_key=key, component_name={'vm_type': '虚机类型', 'cpu': 'CPU数量'}.get(key, key), props=props, layout={})
        permissions = {key: 'readonly' for key in types}; permissions['cost'] = 'hidden'
        self.node = WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, type='normal', name='审批', props={'field_permissions': permissions}, layout={})
        self.first = self.ticket('alpha', 'kvm', 2, 'net-long', date(2026, 12, 10))
        self.second = self.ticket('beta', 'desktop', 8, 'net,net-long', date(2026, 12, 20))
        self.app = patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission', return_value=[str(self.flow.id)]).start()
        self.addCleanup(patch.stopall)

    def ticket(self, hostname, vm_type, cpu, networks, planned, owner=None):
        owner = owner or self.user
        ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=owner.id, workflow=self.flow, workflow_version=self.version, title=hostname, act_state='on-going')
        Node.objects.create(tenant_id=self.tenant.id, ticket=ticket, node=self.node, assignee_type='users', assignee=str(owner.id), all_assignee_result={})
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=ticket, user=owner, as_creator=True, as_assignee=True, assignee_node_ids=str(self.node.id))
        for key, value in {'hostname': hostname, 'vm_type': vm_type, 'cpu': Decimal(cpu), 'networks': networks, 'planned': planned, 'cost': Decimal(99)}.items():
            kind = self.fields[key].type
            column = {'number': 'number_value', 'date': 'date_value'}.get(kind, 'common_value')
            CustomField.objects.create(tenant_id=self.tenant.id, ticket=ticket, field_key=key, field_type=kind, **{column: value})
        return ticket

    def condition(self, key, operator, value=None):
        return {'field_id': str(self.fields[key].id), 'operator': operator, 'value': value}

    def query(self, conditions=(), user=None, keyword=''):
        return tickets.get_ticket_list(tenant_id=str(self.tenant.id), user_id=str((user or self.user).id), app_name='loonflow',
            workflow_ids=str(self.flow.id), category='owner', search_value=keyword, custom_filters=json.dumps(list(conditions)))['ticket_result_restful_list']

    def test_metadata_discovers_names_options_and_omits_hidden_sensitive_linked_fields(self):
        data = search_fields(str(self.tenant.id), str(self.user.id), 'loonflow', str(self.flow.id), 'owner')
        found = {field['name']: field for field in data['fields']}
        self.assertIn('虚机类型', found)
        self.assertEqual(found['虚机类型']['options'][0], {'key': 'kvm', 'label': '虚拟机'})
        self.assertFalse({'cost', 'secret', 'details'} & set(found))
        self.assertEqual(data['versions'][0]['name'], 'v1')

    def test_typed_conditions_are_combined_with_and(self):
        rows = self.query([self.condition('vm_type', 'eq', 'desktop'), self.condition('cpu', 'gte', '4')])
        self.assertEqual([row['id'] for row in rows], [str(self.second.id)])
        self.assertEqual(self.query([self.condition('vm_type', 'eq', 'kvm'), self.condition('cpu', 'gt', '4')]), [])
        self.assertEqual([row['id'] for row in self.query([self.condition('planned', 'between', ['2026-12-01', '2026-12-15'])])], [str(self.first.id)])

    def test_partial_sn_text_and_token_matching(self):
        fragment = self.second.sn[-6:]
        self.assertIn(str(self.second.id), [row['id'] for row in self.query(keyword=fragment)])
        self.assertEqual([row['id'] for row in self.query([self.condition('hostname', 'contains', 'ALP')])], [str(self.first.id)])
        self.assertEqual([row['id'] for row in self.query([self.condition('networks', 'any', ['net'])])], [str(self.second.id)])

    def test_hidden_field_cannot_be_inferred_even_by_negative_conditions(self):
        self.assertEqual(self.query([self.condition('cost', 'ne', '100')]), [])
        self.assertEqual(self.query([self.condition('cost', 'empty')]), [])
        with self.assertRaises(CustomCommonException): self.query([self.condition('secret', 'contains', 'password')])
        with self.assertRaises(CustomCommonException): self.query([self.condition('details', 'empty')])

    def test_existing_ticket_scope_is_not_expanded(self):
        other = self.ticket('private', 'desktop', 16, 'net', date(2026, 12, 20), self.other)
        rows = self.query([self.condition('cpu', 'gte', '1')])
        self.assertNotIn(str(other.id), [row['id'] for row in rows])
        self.assertEqual([row['id'] for row in self.query([self.condition('cpu', 'gte', '1')], user=self.other)], [str(other.id)])

    def test_invalid_values_operators_and_range_are_rejected(self):
        for condition in [self.condition('cpu', 'gte', 'NaN'), self.condition('cpu', 'between', ['10', '1']), self.condition('vm_type', 'eq', 'deleted-option'), self.condition('planned', 'gte', 'bad-date'), self.condition('hostname', 'execute', 'x')]:
            with self.assertRaises(CustomCommonException): self.query([condition])
        with self.assertRaises(CustomCommonException): self.query([self.condition('cpu', 'eq', 1)] * 11)

    def test_field_definition_is_bound_to_its_ticket_version(self):
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v2', type='candidate')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=version, name='虚机申请新版')
        Component.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=version, parent_component_id=None, type='text', component_key='cpu', component_name='CPU描述', props={}, layout={})
        ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.flow, workflow_version=version, title='新版')
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=ticket, field_key='cpu', field_type='text', common_value='16')
        rows = self.query([self.condition('cpu', 'gte', '1')])
        self.assertNotIn(str(ticket.id), [row['id'] for row in rows])
