import json
import re
from datetime import timedelta
from unittest.mock import patch
from django.test import TestCase, override_settings, RequestFactory
from django.core import mail
from django.utils import timezone
from django.core.exceptions import ValidationError
from apps.account.models import Tenant, User, EmailVerification
from service.account import self_service as service
from service.exception.custom_common_exception import CustomCommonException
from service.account.account_user_service import account_user_service_ins
from service.permission.app_permission import AppPermissionCheck
from apps.account.self_service_views import RegistrationPolicyView

@override_settings(JWT_SALT='account-self-service-test-key', EMAIL_BACKEND='django.core.mail.backends.locmem.EmailBackend', EMAIL_HOST='smtp.example.com', DEFAULT_FROM_EMAIL='sender@example.com')
class AccountSelfServiceTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Example', domain='example.com', label={'allow_registration': True})
        self.user = User.objects.create(tenant_id=self.tenant.id, email='user@example.com', name='User', type='normal', is_active=True)
        self.user.set_password('OriginalPassword-942!')
        self.user.save()

    def code(self, email='new@example.com', purpose='register'):
        service.request_code(self.tenant, email, purpose, '127.0.0.1')
        return re.search(r'\b[0-9]{6}\b', mail.outbox[-1].body).group()

    def test_registration_verified_normal_and_code_one_use(self):
        code = self.code()
        service.complete(self.tenant, {'email': 'new@example.com', 'name': 'New', 'password': 'StrongNewPassword-942!', 'code': code, 'type': 'admin'}, 'register')
        user = User.objects.get(email='new@example.com')
        self.assertEqual(user.type, 'normal')
        self.assertTrue(user.check_password('StrongNewPassword-942!'))
        with self.assertRaises(CustomCommonException):
            service.consume_code(self.tenant.id, 'new@example.com', 'register', code)

    def test_policy_off_blocks_both_sending_and_completion(self):
        code = self.code()
        self.tenant.label['allow_registration'] = False
        self.tenant.save()
        with self.assertRaises(CustomCommonException):
            service.request_code(self.tenant, 'another@example.com', 'register', '127.0.0.1')
        with self.assertRaises(CustomCommonException):
            service.complete(self.tenant, {'email': 'new@example.com', 'name': 'New', 'password': 'StrongNewPassword-942!', 'code': code}, 'register')

    def test_reset_changes_password_and_revokes_existing_jwt(self):
        _, old_token = account_user_service_ins.get_user_jwt(self.user.email)
        code = self.code(self.user.email, 'reset')
        service.complete(self.tenant, {'email': self.user.email, 'password': 'UpdatedPassword-942!', 'code': code}, 'reset')
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password('UpdatedPassword-942!'))
        with self.assertRaises(CustomCommonException):
            AppPermissionCheck(lambda request: None).jwt_permission_check_token(old_token)
        _, new_token = account_user_service_ins.get_user_jwt(self.user.email)
        self.assertEqual(AppPermissionCheck(lambda request: None).jwt_permission_check_token(new_token).id, self.user.id)

    def test_rate_limit_expiry_purpose_and_attempt_limit(self):
        code = self.code()
        with self.assertRaises(CustomCommonException):
            service.request_code(self.tenant, 'new@example.com', 'register', '127.0.0.1')
        with self.assertRaises(CustomCommonException):
            service.consume_code(self.tenant.id, 'new@example.com', 'reset', code)
        wrong = '111111' if code != '111111' else '222222'
        for _ in range(5):
            with self.assertRaises(CustomCommonException):
                service.consume_code(self.tenant.id, 'new@example.com', 'register', wrong)
        with self.assertRaises(CustomCommonException):
            service.consume_code(self.tenant.id, 'new@example.com', 'register', code)
        challenge = EmailVerification.objects.get(email='new@example.com')
        self.assertEqual(challenge.attempts, 5)
        self.assertTrue(challenge.consumed)
        challenge.consumed = False
        challenge.attempts = 0
        challenge.expires_at = timezone.now() - timedelta(seconds=1)
        challenge.save()
        with self.assertRaises(CustomCommonException):
            service.consume_code(self.tenant.id, 'new@example.com', 'register', code)

    def test_tenant_isolation(self):
        code = self.code()
        other = Tenant.objects.create(name='Other', domain='other.example.com', label={'allow_registration': True})
        with self.assertRaises(CustomCommonException):
            service.consume_code(other.id, 'new@example.com', 'register', code)

    def test_password_validation_and_smtp_secret_encryption(self):
        with self.assertRaises(ValidationError):
            service.complete(self.tenant, {'email': 'new@example.com', 'name': 'New', 'password': '123', 'code': ''}, 'register')
        service.update_smtp(self.tenant, dict(host='smtp.example.com', port=465, from_email='sender@example.com', username='sender', password='secret-value', security='ssl'))
        self.assertNotIn('secret-value', json.dumps(self.tenant.label))
        self.assertNotIn('encrypted_password', service.smtp_public(self.tenant))
        self.assertTrue(service.smtp_public(self.tenant)['password_configured'])
        self.assertTrue(service.mail_ready(self.tenant))

    def test_registration_policy_admin_only(self):
        request = RequestFactory().patch('/', data=json.dumps({'allow_registration': True}), content_type='application/json')
        request.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_EMAIL=self.user.email, HTTP_APPNAME='loonflow')
        response = RegistrationPolicyView.as_view()(request)
        self.assertEqual(json.loads(response.content)['code'], -1)
