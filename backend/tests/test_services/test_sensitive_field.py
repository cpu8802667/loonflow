import json
import os
import tempfile
from pathlib import Path
from unittest.mock import patch
from django.test import TestCase, RequestFactory, override_settings
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, Component, BasicInfo
from apps.ticket.models import Record as Ticket, CustomField
from apps.ticket.views import SensitiveFieldRevealView
from service.ticket.sensitive_field import encrypt_value, decrypt_value, without_sensitive_fields
from service.ticket.ticket_field_service import ticket_field_service_ins as fields
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.account.account_base_service import account_base_service_ins as accounts
from service.exception.custom_common_exception import CustomCommonException


@override_settings(SENSITIVE_FIELD_ENCRYPTION_KEY='unit-test-key-only')
class SensitiveFieldTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Sensitive')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='User', email='u@example.com')
        self.workflow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Sensitive flow', description='')
        self.component = Component.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            type='sensitive', component_key='secret', component_name='Secret', props={}, layout={}, parent_component_id=None)
        self.ticket = Ticket.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, workflow_version=self.version, creator_id=self.user.id, title='test')

    def save_value(self, value, **kwargs):
        fields.update_ticket_fields(self.tenant.id, self.ticket.id, self.user.id, self.workflow.id,
            self.version.id, {'secret': value}, **kwargs)

    def test_authenticated_encryption_binds_ticket_and_field(self):
        encrypted = encrypt_value('secret text', self.tenant.id, self.ticket.id, 'secret')
        self.assertNotIn('secret text', encrypted)
        self.assertEqual(decrypt_value(encrypted, self.tenant.id, self.ticket.id, 'secret'), 'secret text')
        for tenant, ticket, key in [('other', self.ticket.id, 'secret'), (self.tenant.id, 'other', 'secret'), (self.tenant.id, self.ticket.id, 'other')]:
            with self.assertRaises(CustomCommonException): decrypt_value(encrypted, tenant, ticket, key)
        with self.assertRaises(CustomCommonException): decrypt_value(encrypted[:-5] + 'xxxxx', self.tenant.id, self.ticket.id, 'secret')

    def test_generated_key_is_persistent_and_missing_key_fails_closed(self):
        with tempfile.TemporaryDirectory() as directory, override_settings(SENSITIVE_FIELD_ENCRYPTION_KEY='', LOONFLOW_DATA_DIR=directory), patch.dict(os.environ, {'SENSITIVE_FIELD_ENCRYPTION_KEY': ''}):
            encrypted = encrypt_value('private', self.tenant.id, self.ticket.id, 'secret')
            path = Path(directory) / 'secrets' / 'sensitive-field.key'
            key = path.read_bytes()
            self.assertEqual(decrypt_value(encrypted, self.tenant.id, self.ticket.id, 'secret'), 'private')
            encrypt_value('new', self.tenant.id, self.ticket.id, 'secret')
            self.assertEqual(path.read_bytes(), key)
            path.unlink()
            with self.assertRaises(CustomCommonException): decrypt_value(encrypted, self.tenant.id, self.ticket.id, 'secret')
            self.assertFalse(path.exists())

    def test_draft_and_updates_encrypt_and_ordinary_reads_mask(self):
        self.save_value('private', draft=True)
        stored = CustomField.objects.get(ticket=self.ticket)
        self.assertIsNone(stored.common_value)
        self.assertNotIn('private', stored.rich_text_value)
        self.assertEqual(fields.get_ticket_field_value(self.tenant.id, self.ticket.id, 'secret'), {'sensitive_set': True})
        self.assertEqual(fields.get_ticket_all_field_value(self.tenant.id, self.ticket.id)['secret'], {'sensitive_set': True})
        self.save_value({'sensitive_set': True}, required_fields=['secret'])
        self.save_value('')
        stored.refresh_from_db()
        self.assertEqual(decrypt_value(stored.rich_text_value, self.tenant.id, self.ticket.id, 'secret'), 'private')
        self.assertEqual(without_sensitive_fields(self.tenant.id, self.workflow.id, self.version.id, {'secret': 'private', 'other': 'ok'}), {'other': 'ok'})

    def test_mask_cannot_fake_required_value(self):
        with self.assertRaises(CustomCommonException): self.save_value({'sensitive_set': True}, required_fields=['secret'])
        with self.assertRaises(CustomCommonException): self.save_value(None, required_fields=['secret'])
        self.save_value('', draft=True)
        with self.assertRaises(CustomCommonException): self.save_value('', required_fields=['secret'])

    def reveal(self, allowed=True, schema=None):
        request = RequestFactory().post('/', json.dumps({'field_key': 'secret'}), content_type='application/json',
            HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        with patch.object(accounts, 'app_ticket_permission_check'), patch.object(tickets, 'ticket_view_permission_check', return_value=allowed), patch.object(tickets, 'get_ticket_detail_form', return_value=(schema or [{'type': 'row', 'children': [{'component_key': 'secret', 'type': 'sensitive', 'props': {}}]}], {})):
            return SensitiveFieldRevealView.as_view()(request, ticket_id=str(self.ticket.id))

    def test_reveal_requires_permission_and_visible_field_and_never_caches(self):
        self.save_value('private')
        self.assertEqual(json.loads(self.reveal(False).content)['code'], -1)
        self.assertEqual(json.loads(self.reveal(schema=[{'type': 'row', 'children': []}]).content)['code'], -1)
        response = self.reveal()
        self.assertEqual(json.loads(response.content)['data']['value'], 'private')
        self.assertIn('no-store', response['Cache-Control'])

    def test_linkage_hidden_field_cannot_be_revealed(self):
        self.save_value('private')
        Component.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, type='radio',
            component_key='choice', component_name='choice', layout={}, parent_component_id=None, props={'options_with_keys': [{'key': 'A'}],
            'option_visibility': [{'option_key': 'A', 'show_field_keys': ['secret']}]})
        schema = [{'type': 'row', 'children': [{'component_key': 'secret', 'type': 'sensitive', 'props': {}},
            {'component_key': 'choice', 'type': 'radio', 'props': {'value': ''}}]}]
        self.assertEqual(json.loads(self.reveal(schema=schema).content)['code'], -1)
