import copy
import json
from unittest.mock import Mock, patch
from django.test import TestCase, SimpleTestCase, RequestFactory
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, Component, Node, BasicInfo
from apps.ticket.models import Record as Ticket, CustomField, Node as TicketNode, User as TicketUser
from apps.ticket.views import InlineTableResolveView
from service.ticket.inline_table_service import normalize_table, validate_columns, resolve_external, strip_inline_secrets
from service.ticket.ticket_field_service import ticket_field_service_ins as fields
from service.exception.custom_common_exception import CustomCommonException

PROPS = {'columns': [{'key': 'col_text', 'name': '名称', 'type': 'text', 'required': True},
                     {'key': 'col_date', 'name': '日期', 'type': 'date'},
                     {'key': 'col_select', 'name': '类型', 'type': 'select', 'options': [{'key': 'option_key', 'label': '选项'}]}]}
VALUE = {'rows': [{'id': 'row_1', 'cells': [{'columnKey': 'col_text', 'value': '申请A'}, {'columnKey': 'col_date', 'value': '2026-12-16'}, {'columnKey': 'col_select', 'value': 'option_key'}]}]}

class InlineTableValueTests(SimpleTestCase):
    def test_checkbox_multi_select_and_radio_validation(self):
        props = {'columns': [{'key': 'x', 'name': '用途', 'type': 'checkbox', 'required': True, 'options': [{'key': 'a', 'label': '开发'}]}]}
        value = {'rows': [{'id': 'r', 'cells': [{'column_key': 'x', 'value': ['a']}]}]}
        self.assertEqual(normalize_table(value, props), value)
        value['rows'][0]['cells'][0]['value'] = []
        with self.assertRaises(CustomCommonException): normalize_table(value, props)
        props['columns'][0]['required'] = False
        props['columns'][0]['type'] = 'select'; props['columns'][0]['multiple'] = True
        self.assertEqual(normalize_table(value, props)['rows'][0]['cells'][0]['value'], [])
        props['columns'][0]['type'] = 'radio'
        value['rows'][0]['cells'][0]['value'] = 'invalid'
        with self.assertRaises(CustomCommonException): normalize_table(value, props)

    def test_nested_draft_attachments_migrate_and_share_same_file(self):
        import os
        import tempfile
        from service.ticket.ticket_base_service import _migrate_draft_files_in_fields
        props = {'columns': [{'key': 'f', 'name': '附件', 'type': 'file', 'required': True}]}
        value = {'rows': [{'id': f'r{i}', 'cells': [{'column_key': 'f', 'value': [{'file_name': '说明.pdf', 'file_path': '/api/v1.0/tickets/tenant/draft/files/a.pdf?token=x'}]}]} for i in range(2)]}
        with tempfile.TemporaryDirectory() as folder:
            os.mkdir(os.path.join(folder, 'draft'))
            with open(os.path.join(folder, 'draft', 'a.pdf'), 'wb') as file: file.write(b'example')
            moved = _migrate_draft_files_in_fields('ticket', {'table': value}, folder)['table']
            normalized = normalize_table(moved, props, tenant_id=None, ticket_id='ticket')
            self.assertEqual(normalized['rows'][1]['cells'][0]['value'][0]['file_path'], '/api/v1.0/tickets/tenant/ticket/files/a.pdf')
            self.assertTrue(os.path.isfile(os.path.join(folder, 'ticket', 'a.pdf')))
        value['rows'][0]['cells'][0]['value'][0]['file_path'] = 'https://outside.example/file'
        with self.assertRaises(CustomCommonException): normalize_table(value, props, ticket_id='ticket')
        # Deprecated attachment columns cannot block adding a new data row.
        empty = {'rows': [{'id': 'new_row', 'cells': []}]}
        self.assertEqual(normalize_table(empty, props)['rows'][0]['cells'][0]['value'], [])
    def test_json_shape_and_stable_keys(self):
        normalized = normalize_table(VALUE, PROPS)
        self.assertEqual(normalized['rows'][0]['cells'][0], {'column_key': 'col_text', 'value': '申请A'})
        renamed = copy.deepcopy(PROPS); renamed['columns'][0]['name'] = '新名称'
        self.assertEqual(normalize_table(VALUE, renamed), normalized)
        self.assertEqual(VALUE['rows'][0]['cells'][0]['columnKey'], 'col_text')

    def test_draft_allows_incomplete_and_required_table_rejects_empty(self):
        empty = {'rows': [{'id': 'r', 'cells': []}]}
        normalize_table(empty, PROPS, draft=True)
        with self.assertRaisesRegex(CustomCommonException, '名称'): normalize_table(empty, PROPS)
        with self.assertRaisesRegex(CustomCommonException, '至少'): normalize_table({'rows': []}, PROPS, required=True)
        self.assertEqual(normalize_table({'rows': []}, PROPS, required=False), {'rows': []})
        with self.assertRaisesRegex(CustomCommonException, '名称'): normalize_table(empty, PROPS, required=False)

    def test_invalid_shape_dates_options_duplicates_limits(self):
        for value in ([], {'rows': 'bad'}, {'rows': [VALUE['rows'][0], VALUE['rows'][0]]}):
            with self.assertRaises(CustomCommonException): normalize_table(value, PROPS)
        for key, value in [('col_date', 'not-date'), ('col_select', 'unknown'), ('col_text', {'bad': 'object'})]:
            sample = copy.deepcopy(VALUE)
            next(cell for cell in sample['rows'][0]['cells'] if cell['columnKey'] == key)['value'] = value
            with self.assertRaises(CustomCommonException): normalize_table(sample, PROPS)
        with self.assertRaises(CustomCommonException): validate_columns({'columns': [PROPS['columns'][0]] * 2})
        with self.assertRaises(CustomCommonException): normalize_table(VALUE, {**PROPS, 'max_rows': 0})

    def test_external_value_is_server_resolved_and_secret_is_removed(self):
        props = copy.deepcopy(PROPS)
        props['columns'].append({'key': 'ext', 'name': '外部数据', 'type': 'externaldata', 'data_source_url': 'https://example.com/data', 'data_source_token': 'SECRET'})
        sample = copy.deepcopy(VALUE); sample['rows'][0]['cells'].append({'column_key': 'ext', 'value': 'forged'})
        table = normalize_table(sample, props)
        fetch = Mock(return_value=(True, 'server value', ''))
        result = resolve_external(table, props, {}, fetch, 'my_table')
        self.assertEqual(result['rows'][0]['cells'][-1]['value'], 'server value')
        payload = fetch.call_args.args[2]['_inline_table']
        self.assertEqual(payload['row']['col_text'], '申请A')
        self.assertNotIn('ext', payload['row'])
        self.assertEqual(payload['field_key'], 'my_table')
        schema = [{'type': 'row', 'children': [{'type': 'inline_table', 'props': props}]}]
        strip_inline_secrets(schema)
        self.assertNotIn('SECRET', json.dumps(schema))


class InlineTablePersistenceTests(TestCase):
    def test_user_department_ids_are_tenant_scoped_and_saved_as_arrays(self):
        from apps.account.models import Dept
        dept = Dept.objects.create(tenant=self.tenant, name='研发', leader=self.user)
        props = {'columns': [{'key': 'u', 'name': '人员', 'type': 'user'}, {'key': 'd', 'name': '部门', 'type': 'department', 'multiple': True}]}
        value = {'rows': [{'id': 'r', 'cells': [{'column_key': 'u', 'value': [str(self.user.id)]}, {'column_key': 'd', 'value': [str(dept.id)]}]}]}
        self.component.props = props; self.component.save()
        fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.w.id, self.v.id, {'my_table': value})
        self.assertEqual(CustomField.objects.get(ticket=self.ticket).json_value, value)
        foreign = Tenant.objects.create(name='Foreign')
        outsider = User.objects.create(tenant_id=foreign.id, name='Other', email='other@test.com')
        value['rows'][0]['cells'][0]['value'] = [str(outsider.id)]
        with self.assertRaises(CustomCommonException): normalize_table(value, props, tenant_id=self.tenant.id, ticket_id=self.ticket.id)
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Inline')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='User', email='user@test.com')
        self.w = Workflow.objects.create(tenant_id=self.tenant.id)
        self.v = Version.objects.create(tenant_id=self.tenant.id, workflow=self.w, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.w, version=self.v, name='Inline flow', description='')
        self.component = Component.objects.create(tenant_id=self.tenant.id, workflow=self.w, version=self.v,
            parent_component=None, type='inline_table', component_key='my_table', component_name='明细', layout={}, props=PROPS)
        self.ticket = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.w, workflow_version=self.v, act_state='on-going')

    def test_round_trip_and_row_delete_in_json_storage(self):
        fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.w.id, self.v.id, {'my_table': VALUE})
        stored = CustomField.objects.get(ticket=self.ticket, field_key='my_table')
        self.assertIsInstance(stored.json_value, dict)
        self.assertIsNone(stored.common_value)
        self.assertEqual(fields.get_ticket_all_field_value(self.tenant.id, self.ticket.id)['my_table'], normalize_table(VALUE, PROPS))
        fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.w.id, self.v.id, {'my_table': {'rows': []}})
        stored.refresh_from_db(); self.assertEqual(stored.json_value, {'rows': []})

    def test_external_endpoint_checks_node_permissions_before_network(self):
        props = copy.deepcopy(PROPS)
        props['columns'].append({'key': 'ext', 'name': '数据', 'type': 'externaldata', 'data_source_url': 'https://example.com/data', 'data_source_token': 'SECRET'})
        self.component.props = props; self.component.save()
        node = Node.objects.create(tenant_id=self.tenant.id, workflow=self.w, version=self.v, type='common', layout={}, props={'field_permissions': {'my_table': 'optional'}})
        TicketNode.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=node, assignee=str(self.user.id), assignee_type='users', all_assignee_result={})
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, user_id=self.user.id, as_assignee=True, assignee_node_ids=str(node.id))
        def request():
            req = RequestFactory().post('/', data=json.dumps({'workflow_id': str(self.w.id), 'version_id': str(self.v.id), 'ticket_id': str(self.ticket.id), 'field_key': 'my_table', 'row': VALUE['rows'][0]}), content_type='application/json')
            req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
            return json.loads(InlineTableResolveView.as_view()(req).content)
        with patch.object(fields, 'fetch_external_data_source_value', return_value=(True, 'loaded', '')) as fetch:
            response = request()
            self.assertEqual(response['code'], 0, response)
            self.assertNotIn('SECRET', json.dumps(response))
            self.assertEqual(response['data']['row']['cells'][-1]['value'], 'loaded')
            fetch.assert_called_once()
            fetch.reset_mock(); node.props = {'field_permissions': {'my_table': 'hidden'}}; node.save()
            self.assertEqual(request()['code'], -1)
            fetch.assert_not_called()

    def test_external_snapshot_is_saved_from_server_and_draft_does_not_call_source(self):
        props = copy.deepcopy(PROPS)
        props['columns'].append({'key': 'ext', 'name': '数据', 'type': 'externaldata', 'data_source_url': 'https://example.com/data', 'data_source_token': 'SECRET'})
        self.component.props = props; self.component.save()
        sample = copy.deepcopy(VALUE); sample['rows'][0]['cells'].append({'column_key': 'ext', 'value': 'client forged'})
        with patch.object(type(fields), 'fetch_external_data_source_value', return_value=(True, 'actual snapshot', '')) as fetch:
            fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.w.id, self.v.id, {'my_table': sample})
            self.assertEqual(CustomField.objects.get(ticket=self.ticket).json_value['rows'][0]['cells'][-1]['value'], 'actual snapshot')
            fetch.assert_called_once()
            fetch.reset_mock()
            fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.w.id, self.v.id, {'my_table': {'rows': [{'id': 'r', 'cells': []}]}}, draft=True)
            fetch.assert_not_called()
