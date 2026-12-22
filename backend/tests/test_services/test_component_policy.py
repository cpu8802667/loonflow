import copy
import io
import json
import tempfile
import uuid
from pathlib import Path
from PIL import Image
from django.test import TestCase, RequestFactory, override_settings
from django.core.files.uploadedfile import SimpleUploadedFile
from apps.account.models import Tenant, User
from apps.manage.models import ComponentPolicy
from apps.manage.component_views import ComponentPolicyView
from apps.ticket.views import TicketDraftFileUploadView
from service.manage.component_policy import DEFAULTS, normalize, rules, validate_upload, validate_values
from service.exception.custom_common_exception import CustomCommonException


class ComponentPolicyTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Image policy')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='policy@example.com', type='admin')
        self.directory = tempfile.TemporaryDirectory(); self.addCleanup(self.directory.cleanup)
        self.override = override_settings(LOONFLOW_DATA_DIR=self.directory.name); self.override.enable(); self.addCleanup(self.override.disable)
        buffer = io.BytesIO(); Image.new('RGB', (4, 4), 'blue').save(buffer, format='PNG'); self.png = buffer.getvalue()

    def test_upload_checks_extension_size_and_actual_image(self):
        validate_upload(self.tenant.id, SimpleUploadedFile('photo.PNG', self.png), 'image')
        for name, data in [('photo.svg', b'<svg/>'), ('fake.png', b'not an image'), ('wrong.jpg', self.png)]:
            with self.assertRaises(CustomCommonException): validate_upload(self.tenant.id, SimpleUploadedFile(name, data), 'image')
        policy = copy.deepcopy(DEFAULTS); policy['attachment']['max_size_mb'] = 1
        ComponentPolicy.objects.create(tenant_id=self.tenant.id, rules=policy)
        with self.assertRaises(CustomCommonException): validate_upload(self.tenant.id, SimpleUploadedFile('large.pdf', b'0' * (1024 * 1024 + 1)))
        with self.assertRaises(CustomCommonException): validate_upload(self.tenant.id, SimpleUploadedFile('program.exe', b'test'))

    def test_policy_normalization_and_tenant_isolation(self):
        policy = copy.deepcopy(DEFAULTS); policy['image']['extensions'] = ['.PNG', 'png']
        policy = normalize(policy); self.assertEqual(policy['image']['extensions'], ['png'])
        ComponentPolicy.objects.create(tenant_id=self.tenant.id, rules=policy)
        other = Tenant.objects.create(name='Other')
        self.assertIn('jpg', rules(other.id)['image']['extensions'])
        for bad in [dict(DEFAULTS, image={'extensions': ['svg'], 'max_size_mb': 10, 'max_files': 10}), dict(DEFAULTS, image={'extensions': ['png'], 'max_size_mb': 51, 'max_files': 10})]:
            with self.assertRaises(CustomCommonException): normalize(bad)

    def test_uploaded_image_value_round_trip_and_wrong_ticket_is_rejected(self):
        request = RequestFactory().post('/api/v1.0/tickets/draft/files', {'file': SimpleUploadedFile('example.png', self.png, content_type='image/png'), 'kind': 'image'})
        request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id))
        response = json.loads(TicketDraftFileUploadView.as_view()(request).content)
        self.assertEqual(response['code'], 0, response)
        value = [{'file_name': response['data']['name'], 'file_path': response['data']['url']}]
        normalized = validate_values(self.tenant.id, uuid.uuid4(), value, 'image')
        self.assertNotIn('?', normalized[0]['file_path'])
        with self.assertRaises(CustomCommonException): validate_values(uuid.uuid4(), uuid.uuid4(), value, 'image')
        with self.assertRaises(CustomCommonException): validate_values(self.tenant.id, uuid.uuid4(), [{'file_name': 'a.png', 'file_path': 'https://example.com/a.png'}], 'image')

    def test_new_count_limit_does_not_invalidate_saved_images(self):
        policy = copy.deepcopy(DEFAULTS); policy['image']['max_files'] = 1
        ComponentPolicy.objects.create(tenant_id=self.tenant.id, rules=policy)
        old = [{'file_name': 'a.png', 'file_path': '/saved/a.png'}, {'file_name': 'b.png', 'file_path': '/saved/b.png'}]
        self.assertEqual(validate_values(self.tenant.id, uuid.uuid4(), old, 'image', existing=old), old)
        with self.assertRaises(CustomCommonException): validate_values(self.tenant.id, uuid.uuid4(), old, 'image')

    def test_image_field_is_persisted_and_can_be_read_after_submission(self):
        from apps.workflow.models import Record as Workflow, Version, Component, BasicInfo
        from apps.ticket.models import Record, CustomField
        from service.ticket.ticket_field_service import ticket_field_service_ins as fields
        flow = Workflow.objects.create(tenant_id=self.tenant.id)
        version = Version.objects.create(tenant_id=self.tenant.id, workflow=flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=flow, version=version, name='图片测试')
        Component.objects.create(tenant_id=self.tenant.id, workflow=flow, version=version, type='image', component_key='photos', component_name='现场图片', props={}, layout={}, parent_component_id=None)
        ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=flow, workflow_version=version, title='图片测试')
        filename = str(uuid.uuid4()) + '.png'
        folder = Path(self.directory.name) / str(self.tenant.id) / 'ticket_uploads' / str(ticket.id)
        folder.mkdir(parents=True); (folder / filename).write_bytes(self.png)
        value = [{'file_name': '现场.png', 'file_path': f'/api/v1.0/tickets/{self.tenant.id}/{ticket.id}/files/{filename}'}]
        with self.assertRaises(CustomCommonException): fields.update_ticket_fields(self.tenant.id, ticket.id, self.user.id, flow.id, version.id, {'photos': []}, required_fields=['photos'])
        fields.update_ticket_fields(self.tenant.id, ticket.id, self.user.id, flow.id, version.id, {'photos': value}, required_fields=['photos'])
        self.assertEqual(CustomField.objects.get(ticket=ticket).field_type, 'image')
        saved = json.loads(fields.get_ticket_all_field_value(self.tenant.id, ticket.id)['photos'])
        self.assertEqual(saved[0]['file_name'], '现场.png')
        self.assertIn('?token=', saved[0]['file_path'])

    def test_setting_write_requires_permission_but_rules_can_be_read(self):
        normal = User.objects.create(tenant_id=self.tenant.id, name='Normal', email='normal.policy@example.com')
        def request(method, actor):
            req = getattr(RequestFactory(), method)('/api/v1.0/manage/component_policy', data=json.dumps({'rules': DEFAULTS}) if method == 'patch' else {}, content_type='application/json')
            req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(actor.id), HTTP_APPNAME='loonflow')
            return req
        view = ComponentPolicyView.as_view()
        self.assertEqual(json.loads(view(request('patch', normal)).content)['code'], -1)
        self.assertFalse(ComponentPolicy.objects.exists())
        self.assertEqual(json.loads(view(request('patch', self.user)).content)['code'], 0)
        self.assertEqual(json.loads(view(request('get', normal)).content)['code'], 0)
