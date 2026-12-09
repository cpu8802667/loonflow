import secrets
import uuid
import hashlib
import base64
from cryptography.fernet import Fernet
from datetime import timedelta
from django.conf import settings
from django.contrib.auth.hashers import make_password, check_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.core.mail import send_mail, get_connection
from django.db import transaction
from django.utils import timezone
from apps.account.models import Tenant, User, EmailVerification
from service.account.account_tenant_service import account_tenant_service_ins
from service.exception.custom_common_exception import CustomCommonException


def tenant_for_domain(domain):
    info = account_tenant_service_ins.get_tenant_by_domain(domain)
    tenant = Tenant.objects.get(id=info['id'], is_active=True)
    return tenant


def registration_enabled(tenant):
    return (tenant.label or {}).get('allow_registration', False) is True


def cipher():
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(settings.SECRET_KEY.encode()).digest()))


def smtp_public(tenant):
    config = (tenant.label or {}).get('smtp', {})
    return {**{key: config.get(key, '') for key in ['host', 'port', 'username', 'from_email', 'security']},
            'password_configured': bool(config.get('encrypted_password'))}


def update_smtp(tenant, config):
    if not isinstance(config, dict):
        raise ValidationError('邮件配置无效')
    host = str(config.get('host', '')).strip()
    port = int(config.get('port', 587))
    sender = normalize_email(config.get('from_email'))
    security = config.get('security', 'starttls')
    if not host or len(host) > 255 or any(char in host for char in ['/', '\\', ' ', '\n', '\r']) or not 1 <= port <= 65535 or security not in ('ssl', 'starttls'):
        raise ValidationError('SMTP服务器、端口或加密方式无效（仅支持SSL或STARTTLS）')
    old = (tenant.label or {}).get('smtp', {})
    encrypted = old.get('encrypted_password', '')
    if config.get('password'):
        encrypted = cipher().encrypt(str(config['password']).encode()).decode()
    if not encrypted:
        raise ValidationError('请填写SMTP密码或授权码')
    tenant.label = {**(tenant.label or {}), 'smtp': dict(host=host, port=port,
        username=str(config.get('username', '')).strip(), from_email=sender,
        security=security, encrypted_password=encrypted)}


def mail_ready(tenant=None):
    config = (tenant.label or {}).get('smtp', {}) if tenant else {}
    return bool(config.get('host') and config.get('from_email') and config.get('encrypted_password')) or bool(getattr(settings, 'EMAIL_HOST', '') and getattr(settings, 'DEFAULT_FROM_EMAIL', ''))


def mail_connection(tenant):
    config = (tenant.label or {}).get('smtp', {})
    if not config:
        return None, settings.DEFAULT_FROM_EMAIL
    password = cipher().decrypt(config['encrypted_password'].encode()).decode()
    return get_connection(backend='django.core.mail.backends.smtp.EmailBackend', host=config['host'],
        port=config['port'], username=config.get('username', ''), password=password,
        use_tls=config['security'] == 'starttls', use_ssl=config['security'] == 'ssl', timeout=15), config['from_email']


def normalize_email(value):
    value = str(value or '').strip().lower()
    validate_email(value)
    return value


def request_code(tenant, email, purpose, ip):
    email = normalize_email(email)
    if purpose not in ('register', 'reset'):
        raise CustomCommonException('验证码用途无效')
    if purpose == 'register' and not registration_enabled(tenant):
        raise CustomCommonException('当前已禁止注册')
    if not mail_ready(tenant):
        raise CustomCommonException('邮件服务尚未配置，请联系管理员')
    now = timezone.now()
    with transaction.atomic():
        Tenant.objects.select_for_update().get(id=tenant.id)
        recent = EmailVerification.objects.filter(tenant_id=tenant.id, created_at__gte=now-timedelta(hours=1))
        if recent.filter(email=email).count() >= 5 or recent.filter(ip_address=ip).count() >= 30:
            raise CustomCommonException('请求过于频繁，请稍后再试')
        if recent.filter(email=email, created_at__gte=now-timedelta(seconds=60)).exists():
            raise CustomCommonException('请在60秒后重新发送验证码')
        EmailVerification.objects.filter(tenant_id=tenant.id, email=email, purpose=purpose, consumed=False).update(consumed=True)
        code = f'{secrets.randbelow(1000000):06d}'
        EmailVerification.objects.create(tenant_id=tenant.id, email=email, purpose=purpose,
            code_hash=make_password(code), expires_at=now+timedelta(minutes=10), ip_address=ip)
        user = User.objects.filter(tenant_id=tenant.id, email__iexact=email, is_active=True).first()
        if purpose == 'register' or user:
            title = '注册账号' if purpose == 'register' else '重置密码'
            connection, sender = mail_connection(tenant)
            send_mail(f'[{tenant.name}] {title}验证码', f'您的验证码为 {code}，10分钟内有效。请勿向他人透露验证码。如非本人操作，请忽略。', sender, [email], fail_silently=False, connection=connection)


def consume_code(tenant_id, email, purpose, code):
    valid = False
    with transaction.atomic():
        challenge = EmailVerification.objects.select_for_update().filter(tenant_id=tenant_id, email=email, purpose=purpose).order_by('-created_at').first()
        if challenge and not challenge.consumed and challenge.attempts < 5 and challenge.expires_at > timezone.now():
            challenge.attempts += 1
            valid = check_password(str(code), challenge.code_hash)
            challenge.consumed = valid or challenge.attempts >= 5
            challenge.save(update_fields=['attempts', 'consumed'])
    if not valid:
        raise CustomCommonException('验证码错误或已失效')


def complete(tenant, data, purpose):
    email = normalize_email(data.get('email'))
    password = str(data.get('password') or '')
    user = User.objects.filter(tenant_id=tenant.id, email__iexact=email, is_active=True).first()
    if len(password) > 128:
        raise ValidationError('密码不能超过128位')
    validate_password(password, user=user)
    if len(password) < 8:
        raise ValidationError('密码至少8位')
    name = str(data.get('name') or '').strip()
    if purpose == 'register' and (not name or len(name) > 50):
        raise ValidationError('姓名需为1至50个字符')
    # Lock the policy row so switching registration off also blocks in-flight registrations.
    with transaction.atomic():
        locked = Tenant.objects.select_for_update().get(id=tenant.id)
        if purpose == 'register' and not registration_enabled(locked):
            raise CustomCommonException('当前已禁止注册')
    consume_code(tenant.id, email, purpose, data.get('code', ''))
    with transaction.atomic():
        locked = Tenant.objects.select_for_update().get(id=tenant.id)
        if purpose == 'register':
            if not registration_enabled(locked):
                raise CustomCommonException('当前已禁止注册')
            if User.objects.filter(email__iexact=email).exists():
                raise CustomCommonException('该邮箱已注册，请登录或重置密码')
            new_user = User(tenant_id=tenant.id, name=name, email=email, type='normal', is_active=True, lang='zh-cn')
            new_user.set_password(password)
            new_user.save()
        else:
            if not user:
                raise CustomCommonException('验证码错误或账号不可用')
            user = User.objects.select_for_update().get(id=user.id, tenant_id=tenant.id, is_active=True)
            user.set_password(password)
            user.label = {**(user.label or {}), 'auth_version': uuid.uuid4().hex}
            user.save(update_fields=['password', 'label', 'updated_at'])
