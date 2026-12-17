import base64
import hashlib
import json
import os
from pathlib import Path
from cryptography.fernet import Fernet, InvalidToken
from django.conf import settings
from service.exception.custom_common_exception import CustomCommonException


def cipher(create=True):
    key = getattr(settings, 'SENSITIVE_FIELD_ENCRYPTION_KEY', '') or os.environ.get('SENSITIVE_FIELD_ENCRYPTION_KEY', '')
    if not key:
        # Keep a random key outside the database; never fall back to a published sample key.
        key_path = Path(settings.LOONFLOW_DATA_DIR) / 'secrets' / 'sensitive-field.key'
        if not create and not key_path.exists():
            raise CustomCommonException('敏感字段加密密钥缺失，请恢复原密钥文件')
        key_path.parent.mkdir(parents=True, exist_ok=True)
        try:
            descriptor = os.open(key_path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        except FileExistsError:
            pass
        else:
            with os.fdopen(descriptor, 'wb') as stream:
                stream.write(Fernet.generate_key())
        key = key_path.read_text().strip()
        if len(key) < 32:
            raise CustomCommonException('敏感字段加密密钥不可用，请检查服务端密钥文件')
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(('ticket-sensitive-v1:' + key).encode()).digest()))


def encrypt_value(value, tenant_id, ticket_id, field_key):
    if not isinstance(value, str) or len(value) > 10000:
        raise CustomCommonException('敏感字段请输入不超过10000字符的文本')
    payload = json.dumps([str(tenant_id), str(ticket_id), field_key, value], ensure_ascii=False)
    return cipher().encrypt(payload.encode()).decode()


def decrypt_value(value, tenant_id, ticket_id, field_key):
    try:
        payload = json.loads(cipher(create=False).decrypt(value.encode()).decode())
        if payload[:3] != [str(tenant_id), str(ticket_id), field_key]:
            raise ValueError
        return payload[3]
    except (InvalidToken, ValueError, TypeError, IndexError):
        raise CustomCommonException('敏感字段解密失败，请联系管理员检查加密密钥')


def masked_value(value):
    return {'sensitive_set': bool(value)}


def without_sensitive_fields(tenant_id, workflow_id, version_id, values):
    from apps.workflow.models import Component
    keys = set(Component.objects.filter(tenant_id=tenant_id, workflow_id=workflow_id,
        version_id=version_id, type='sensitive').values_list('component_key', flat=True))
    return {key: value for key, value in values.items() if key not in keys}
