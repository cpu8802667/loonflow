import json
import uuid
from django.test import TestCase, RequestFactory
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, BasicInfo, TicketCategory
from apps.ticket.models import Record
from apps.workflow.category_views import TicketCategoryView
from service.workflow.ticket_category import save_category, resolve_category, list_categories, delete_category, ensure_default_category
from service.exception.custom_common_exception import CustomCommonException


class TicketCategoryTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Category tests')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='category@example.com', type='admin')
        self.category = save_category(self.tenant.id, self.user.id, {'name': '服务单', 'prefix': 'SR-'})

    def test_binding_uses_category_prefix_and_changes_only_future_tickets(self):
        basic = {'ticket_category_id': str(self.category.id), 'sn_prefix': 'WRONG-'}
        resolve_category(self.tenant.id, self.user.id, basic)
        self.assertEqual(basic['sn_prefix'], 'SR-')
        flow = Workflow.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=flow, version=version, ticket_category=self.category, sn_prefix='OLD-', name='资源')
        first = Record.objects.create(tenant_id=self.tenant.id, workflow=flow, workflow_version=version, title='资源')
        original = first.sn
        self.assertTrue(original.startswith('SR-'))
        save_category(self.tenant.id, self.user.id, {'name': '服务单', 'prefix': 'SR_'}, self.category.id)
        second = Record.objects.create(tenant_id=self.tenant.id, workflow=flow, workflow_version=version, title='资源')
        first.refresh_from_db(); self.assertEqual(first.sn, original)
        self.assertTrue(second.sn.startswith('SR_'))
        rows = list_categories(self.tenant.id)['categories']
        self.assertEqual(rows[0]['workflow_count'], 1)
        self.assertEqual(rows[0]['creator_info']['name'], 'Admin')
        with self.assertRaises(CustomCommonException): delete_category(self.tenant.id, self.category.id)

    def test_validation_duplicates_and_unused_deletion(self):
        with self.assertRaises(CustomCommonException): save_category(self.tenant.id, self.user.id, {'name': '其他', 'prefix': 'SR-'})
        with self.assertRaises(CustomCommonException): save_category(self.tenant.id, self.user.id, {'name': '服务单', 'prefix': 'OTHER-'})
        basic = {'ticket_category_id': ''}
        resolve_category(self.tenant.id, self.user.id, basic)
        self.assertEqual(basic['ticket_category_id'], str(self.category.id))
        row = save_category(self.tenant.id, self.user.id, {'name': '事件单', 'prefix': 'INC-'})
        delete_category(self.tenant.id, row.id)
        self.assertEqual(list_categories(self.tenant.id)['total'], 1)

    def test_legacy_prefix_maps_to_category_and_cross_tenant_binding_is_denied(self):
        basic = {'sn_prefix': 'SR-'}
        resolve_category(self.tenant.id, self.user.id, basic)
        self.assertEqual(basic['ticket_category_id'], str(self.category.id))
        other = Tenant.objects.create(name='Other')
        with self.assertRaises(CustomCommonException): resolve_category(other.id, self.user.id, {'ticket_category_id': str(self.category.id)})

    def test_api_requires_workflow_permission_and_rejects_other_tenant_edits(self):
        normal = User.objects.create(tenant_id=self.tenant.id, name='Normal', email='normal.category@example.com')
        def request(method, actor):
            req = getattr(RequestFactory(), method)('/api/v1.0/workflows/ticket_categories', data=json.dumps({'name': 'Changed', 'prefix': 'CH-'}) if method == 'patch' else {}, content_type='application/json')
            req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(actor.id), HTTP_APPNAME='loonflow')
            return req
        view = TicketCategoryView.as_view()
        self.assertEqual(json.loads(view(request('get', normal)).content)['code'], -1)
        response = view(request('patch', self.user), category_id=uuid.uuid4())
        self.assertEqual(json.loads(response.content)['code'], -1)

    def test_unconfigured_tenant_gets_a_default_and_empty_selection_uses_it(self):
        tenant = Tenant.objects.create(name='No categories')
        self.assertFalse(TicketCategory.objects.filter(tenant_id=tenant.id).exists())
        data = list_categories(tenant.id)
        default = data['default_category']
        self.assertEqual((default['name'], default['prefix']), ('服务单', 'SR-'))
        basic = {'ticket_category_id': ''}
        row = resolve_category(tenant.id, self.user.id, basic)
        self.assertEqual(str(row.id), default['id'])
        self.assertTrue(row.is_default)
        self.assertEqual(TicketCategory.objects.filter(tenant_id=tenant.id).count(), 1)
        with self.assertRaises(CustomCommonException): delete_category(tenant.id, row.id)

    def test_default_identity_survives_renaming_and_prefix_changes(self):
        default = ensure_default_category(self.tenant.id)
        save_category(self.tenant.id, self.user.id, {'name': '通用服务单', 'prefix': 'SR_'}, default.id)
        basic = {}
        row = resolve_category(self.tenant.id, self.user.id, basic)
        self.assertEqual(row.id, default.id)
        self.assertEqual(basic['sn_prefix'], 'SR_')
        self.assertEqual(TicketCategory.objects.filter(tenant_id=self.tenant.id, is_default=True).count(), 1)
