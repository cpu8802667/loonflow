import json
from django.test import TestCase, SimpleTestCase, RequestFactory, override_settings
from apps.account.models import Tenant, User, Dept, UserDept, Role, UserRole
from apps.workflow.models import Record, Version, Node, Edge
from apps.workflow.branch_views import WorkflowBranchPreviewView
from service.workflow.branch_conditions import evaluate_rule, evaluate_groups, select_branch, validate_groups, validate_definition, applicant_context
from service.exception.custom_common_exception import CustomCommonException
from service.ticket.ticket_base_service import ticket_base_service_ins


def rule(kind='text', op='==', value='aa', key='field', **kwargs):
    return dict(field_type=kind, field_name=key, operator=op, value=value, **kwargs)


def branch(name, conditions=None, priority=0, default=False):
    return {'id': name, 'props': {'condition_version': 2, 'priority': priority, 'is_default': default,
            'condition_groups': [{'conditions': conditions or []}]}}


class BranchEvaluationTests(SimpleTestCase):
    def test_strings_and_missing_values(self):
        for op, value, expected in [('==', 'aa', True), ('!=', 'bb', True), ('contains', 'a', True), ('not_contains', 'b', True), ('starts_with', 'a', True), ('in', ['aa', 'bb'], True)]:
            self.assertEqual(evaluate_rule(rule(op=op, value=value), {'field': 'aa'}, {}), expected)
        self.assertFalse(evaluate_rule(rule(op='!='), {}, {}))
        self.assertTrue(evaluate_rule(rule(op='is_empty'), {}, {}))

    def test_decimal_precision_and_invalid_number(self):
        self.assertTrue(evaluate_rule(rule('number', '>', '9007199254740992'), {'field': '9007199254740993'}, {}))
        self.assertTrue(evaluate_rule(rule('number', '==', '0.1'), {'field': '0.100'}, {}))
        self.assertFalse(evaluate_rule(rule('number', '>', 1), {'field': 'not a number'}, {}))
        with self.assertRaises(CustomCommonException): validate_groups([{'conditions': [rule('number', value='NaN')]}])

    @override_settings(TIME_ZONE='Asia/Shanghai')
    def test_dates_times_timezone_and_exclusive_upper_bound(self):
        for kind, begin, end in [('date', '2026-12-01', '2026-12-02'), ('time', '09:00', '18:00'), ('datetime', '2026-12-01T09:00', '2026-12-01T18:00')]:
            condition = rule(kind, 'between', [begin, end])
            self.assertTrue(evaluate_rule(condition, {'field': begin}, {}))
            self.assertFalse(evaluate_rule(condition, {'field': end}, {}))
        self.assertTrue(evaluate_rule(rule('datetime', '==', '2026-12-01T09:00'), {'field': '2026-12-01T01:00:00+00:00'}, {}))

    def test_multiple_choices_support_saved_csv_and_incoming_array(self):
        for value in ['a,b', ['a', 'b']]:
            self.assertTrue(evaluate_rule(rule('checkbox', 'contains_all', ['a', 'b']), {'field': value}, {}))
            self.assertFalse(evaluate_rule(rule('checkbox', 'not_contains', ['b']), {'field': value}, {}))

    def test_groups_and_first_match_priority_and_default(self):
        groups = [{'match': 'any', 'conditions': [rule(value='bb'), rule(value='aa')]}]
        self.assertTrue(evaluate_groups(groups, {'field': 'aa'}, {})[0])
        groups[0]['match'] = 'all'
        self.assertFalse(evaluate_groups(groups, {'field': 'aa'}, {})[0])
        branches = [branch('fallback', default=True), branch('later', [rule()], 2), branch('first', [rule()], 1)]
        self.assertEqual(select_branch(branches, {'field': 'aa'}, {})['selected'], 'first')
        self.assertEqual(select_branch(branches, {'field': 'cc'}, {})['selected'], 'fallback')
        with self.assertRaises(CustomCommonException): select_branch([branch('only', [rule()])], {}, {})

    def test_publish_rejects_missing_default_deleted_field_and_invalid_ranges(self):
        data = {'form_schema': {'component_info_list': [{'component_key': 'field', 'type': 'text'}]},
                'process_schema': {'node_info_list': [{'id': 'gateway', 'type': 'exclusive'}],
                    'edge_info_list': [dict(branch('a', [rule()]), source_node_id='gateway')]}}
        with self.assertRaises(CustomCommonException): validate_definition(data)
        data['process_schema']['edge_info_list'].append(dict(branch('default', default=True), source_node_id='gateway'))
        validate_definition(data)
        data['form_schema']['component_info_list'][0]['type'] = 'sensitive'
        with self.assertRaises(CustomCommonException): validate_definition(data)
        with self.assertRaises(CustomCommonException): validate_groups([{'conditions': [rule('date', 'between', ['2026-12-03', '2026-12-01'])]}])


class BranchOrganizationAndRoutingTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Branches')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Applicant', email='branch@example.com', type='admin')
        self.parent = Dept.objects.create(tenant_id=self.tenant.id, name='Technology', leader=self.user)
        self.child = Dept.objects.create(tenant_id=self.tenant.id, name='Operations', parent_dept=self.parent, leader=self.user)
        UserDept.objects.create(tenant_id=self.tenant.id, user=self.user, dept=self.child, is_primary=True)
        self.role = Role.objects.create(tenant_id=self.tenant.id, name='Approvers', kind='ticket')
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=self.role)

    def test_department_descendants_primary_membership_role_kind_and_tenant_isolation(self):
        menu = Role.objects.create(tenant_id=self.tenant.id, name='Menu', kind='menu')
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=menu)
        context = applicant_context(self.tenant.id, self.user.id)
        condition = rule('creator_department', 'contains_any', [str(self.parent.id)], 'creator_department', include_children=True)
        self.assertTrue(evaluate_rule(condition, {}, context))
        condition['include_children'] = False
        self.assertFalse(evaluate_rule(condition, {}, context))
        self.assertTrue(evaluate_rule(rule('creator_role', 'contains_any', [str(self.role.id)], 'creator_role'), {}, context))
        self.assertFalse(evaluate_rule(rule('creator_role', 'contains_any', [str(menu.id)], 'creator_role'), {}, context))
        with self.assertRaises(CustomCommonException): applicant_context(Tenant.objects.create(name='Other').id, self.user.id)

    def test_real_router_matches_current_submitted_fields_and_falls_back(self):
        flow = Record.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=flow, name='v1')
        common = dict(tenant_id=self.tenant.id, workflow=flow, version=version)
        source = Node.objects.create(**common, type='start', name='Start', props={}, layout={})
        gateway = Node.objects.create(**common, type='exclusive', name='Gateway', props={}, layout={})
        first = Node.objects.create(**common, type='normal', name='First', props={}, layout={})
        fallback = Node.objects.create(**common, type='normal', name='Other', props={}, layout={})
        incoming = Edge.objects.create(**common, source_node=source, target_node=gateway, type='accept', name='Submit', props={}, layout={})
        Edge.objects.create(**common, source_node=gateway, target_node=first, type='condition', name='AA', props=branch('a', [rule()])['props'], layout={})
        Edge.objects.create(**common, source_node=gateway, target_node=fallback, type='condition', name='Other', props=branch('b', default=True)['props'], layout={})
        for value, expected in [('aa', first), ('cc', fallback)]:
            result = ticket_base_service_ins.get_action_next_node_dict_list(self.tenant.id, '', self.user.id, flow.id, version.id, incoming.id, {'fields': {'field': value}})
            self.assertEqual(result[0]['id'], str(expected.id))

    def test_preview_uses_same_evaluator_and_rejects_unprivileged_users(self):
        factory = RequestFactory()
        payload = {'branches': [branch('department', [rule('creator_department', 'contains_any', [str(self.parent.id)], 'creator_department', include_children=True)]), branch('other', default=True)], 'creator_id': str(self.user.id), 'fields': {}}
        request = factory.post('/api/v1.0/workflows/branch_preview', data=json.dumps(payload), content_type='application/json')
        request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_EMAIL=self.user.email, HTTP_APPNAME='loonflow')
        response = WorkflowBranchPreviewView.as_view()(request)
        self.assertEqual(json.loads(response.content)['data']['selected'], 'department')
        self.user.type = 'normal'; self.user.save()
        response = WorkflowBranchPreviewView.as_view()(request)
        self.assertEqual(json.loads(response.content)['code'], -1)
