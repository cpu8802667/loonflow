"""Tenant-wide upload policy shared by attachments and image components."""
import copy
import json
import os
import re
import warnings
from pathlib import Path
from urllib.parse import urlsplit
from django.conf import settings
from apps.manage.models import ComponentPolicy
from service.exception.custom_common_exception import CustomCommonException

IMAGE_FORMATS = {'jpg': 'JPEG', 'jpeg': 'JPEG', 'png': 'PNG', 'gif': 'GIF', 'webp': 'WEBP', 'bmp': 'BMP'}
DEFAULTS = {
    'attachment': {'extensions': ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'log', 'json', 'zip', 'rar', '7z', 'jpg', 'jpeg', 'png', 'gif', 'webp'], 'max_size_mb': 10, 'max_files': 10},
    'image': {'extensions': ['jpg', 'jpeg', 'png', 'gif', 'webp'], 'max_size_mb': 10, 'max_files': 10},
}


def rules(tenant):
    record = ComponentPolicy.objects.filter(tenant_id=tenant).first()
    return copy.deepcopy(record.rules if record else DEFAULTS)


def normalize(data):
    result = {}
    if not isinstance(data, dict):
        raise CustomCommonException('组件参数格式无效')
    for kind in DEFAULTS:
        item = data.get(kind, {})
        extensions = item.get('extensions')
        if not isinstance(extensions, list) or not extensions or len(extensions) > 100:
            raise CustomCommonException('请配置允许的文件后缀，最多100种')
        if any(not isinstance(ext, str) or not re.fullmatch(r'\.?[a-zA-Z0-9]{1,12}', ext) for ext in extensions):
            raise CustomCommonException('后缀只支持字母和数字，如 pdf、jpg，不支持通配符')
        extensions = list(dict.fromkeys(ext.lower().lstrip('.') for ext in extensions))
        if kind == 'image' and any(ext not in IMAGE_FORMATS for ext in extensions):
            raise CustomCommonException('图片仅支持 jpg、jpeg、png、gif、webp、bmp')
        size, count = item.get('max_size_mb'), item.get('max_files')
        if type(size) is not int or not 1 <= size <= (50 if kind == 'image' else 1024):
            raise CustomCommonException('附件大小范围为1～1024 MB，图片为1～50 MB')
        if type(count) is not int or not 1 <= count <= 50:
            raise CustomCommonException('单字段文件数量范围为1～50')
        result[kind] = {'extensions': extensions, 'max_size_mb': size, 'max_files': count}
    return result


def validate_upload(tenant, uploaded, kind='attachment', policy=None):
    if kind not in DEFAULTS:
        raise CustomCommonException('上传类型无效')
    rule = (policy or rules(tenant))[kind]
    ext = Path(uploaded.name).suffix.lower().lstrip('.')
    if ext not in rule['extensions']:
        raise CustomCommonException('不支持此文件后缀，允许：' + '、'.join(rule['extensions']))
    if uploaded.size > rule['max_size_mb'] * 1024 * 1024:
        raise CustomCommonException(f'单个文件不能超过 {rule["max_size_mb"]} MB')
    if kind == 'image':
        verify_image(uploaded, ext)


def verify_image(stream, ext):
    from PIL import Image, UnidentifiedImageError
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            image = Image.open(stream)
            if image.format != IMAGE_FORMATS.get(ext) or image.width * image.height > 40_000_000:
                raise CustomCommonException('图片格式与后缀不一致或分辨率过大（最多4000万像素）')
            image.verify()
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, EOFError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise CustomCommonException('文件不是有效图片或图片已损坏')
    finally:
        stream.seek(0)


def validate_values(tenant, ticket, raw, kind, existing=None, props=None):
    """Validate newly attached files; policy updates do not invalidate saved files."""
    try:
        values = json.loads(raw) if isinstance(raw, str) else raw or []
        old = json.loads(existing) if isinstance(existing, str) else existing or []
    except (ValueError, TypeError):
        raise CustomCommonException('附件或图片字段格式无效')
    if not isinstance(values, list) or any(not isinstance(item, dict) or not isinstance(item.get('file_path'), str) or not isinstance(item.get('file_name'), str) for item in values):
        raise CustomCommonException('附件或图片字段必须是文件列表')
    old_paths = {item.get('file_path', '').split('?')[0] for item in old if isinstance(item, dict)}
    rule = rules(tenant)[kind]
    limit = min(rule['max_files'], (props or {}).get('max_files') or rule['max_files'])
    if len(values) > limit and (len(values) > len(old) or any(item['file_path'].split('?')[0] not in old_paths for item in values)):
        raise CustomCommonException(f'此字段最多允许 {limit} 个文件')
    for item in values:
        path = item['file_path'].split('?')[0]
        if path in old_paths:
            continue
        parts = urlsplit(path)
        match = re.fullmatch(r'/api/v1\.0/tickets/([^/]+)/([^/]+)/files/([a-fA-F0-9-]+\.[a-zA-Z0-9]+)', parts.path)
        if parts.scheme or parts.netloc or not match or match[1] != str(tenant) or match[2] not in ('draft', str(ticket)):
            raise CustomCommonException('文件地址无效或不属于此工单')
        filename = match[3]
        base = getattr(settings, 'LOONFLOW_DATA_DIR', '')
        file_path = os.path.join(base, str(tenant), 'ticket_uploads', match[2], filename)
        if not base or not os.path.isfile(file_path):
            raise CustomCommonException('上传文件不存在，请重新上传')
        # Validate using the server's generated filename and actual size/content.
        with open(file_path, 'rb') as stream:
            class Stored:
                name = filename
                size = os.path.getsize(file_path)
            stored = Stored()
            stored.seek, stored.read, stored.tell = stream.seek, stream.read, stream.tell
            validate_upload(tenant, stored, kind, policy={kind: rule})
            cap = (props or {}).get('max_size')
            if cap and stored.size > cap:
                raise CustomCommonException('文件超过该字段设置的大小限制')
    return [dict(item, file_path=item['file_path'].split('?')[0]) for item in values]
