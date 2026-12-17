"""Inline table definitions and values. Cell keys are values, never JSON object keys."""
import copy
import json
import re
from datetime import date, time, datetime
from decimal import Decimal, InvalidOperation
from concurrent.futures import ThreadPoolExecutor
from service.exception.custom_common_exception import CustomCommonException

KINDS = {'text', 'textarea', 'number', 'select', 'radio', 'checkbox', 'date', 'time', 'datetime', 'user', 'department', 'file', 'externaldata'}


def prop(value, name, default=None):
    camel = re.sub(r'_([a-z])', lambda m: m[1].upper(), name)
    return value.get(name, value.get(camel, default))


def validate_columns(props):
    if not isinstance(props, dict):
        raise CustomCommonException('内联表配置必须为对象')
    limit = prop(props, 'max_rows', 100)
    if not isinstance(limit, int) or isinstance(limit, bool) or not 1 <= limit <= 200:
        raise CustomCommonException('内联表最大行数必须为1至200的整数')
    columns = props.get('columns') or []
    if not isinstance(columns, list) or not 1 <= len(columns) <= 20:
        raise CustomCommonException('内联表需要配置1至20列')
    seen = set()
    for col in columns:
        if not isinstance(col, dict) or col.get('type') not in KINDS:
            raise CustomCommonException('内联表列类型不支持')
        key = col.get('key')
        if not isinstance(key, str) or not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_]{0,49}', key) or key in seen:
            raise CustomCommonException('内联表列标识为空、重复或格式不正确')
        seen.add(key)
        if 'multiple' in col and not isinstance(col['multiple'], bool):
            raise CustomCommonException('内联表多选设置必须为布尔值')
        if col['type'] == 'file' and (not isinstance(prop(col, 'max_files', 10), int) or not 1 <= prop(col, 'max_files', 10) <= 10):
            raise CustomCommonException('附件数量上限必须为1至10')
        if not str(col.get('name') or '').strip() or len(str(col['name'])) > 50:
            raise CustomCommonException('请填写内联表列名称（最多50字）')
        if col['type'] in ('select', 'radio', 'checkbox'):
            options = col.get('options') or []
            if not isinstance(options, list) or not options or len(options) > 100:
                raise CustomCommonException('下拉列需要配置1至100个选项')
            keys = [item.get('key') for item in options if isinstance(item, dict)]
            if len(keys) != len(options) or any(not isinstance(key, str) or not key for key in keys) or len(keys) != len(set(keys)):
                raise CustomCommonException('内联表选项标识无效或重复')
            if any(not isinstance(item.get('label'), str) or not item['label'].strip() for item in options):
                raise CustomCommonException('内联表选项名称不能为空')
        if col['type'] == 'externaldata':
            url, token = prop(col, 'data_source_url', ''), prop(col, 'data_source_token', '')
            if not isinstance(url, str) or not url.startswith(('https://', 'http://')) or not token:
                raise CustomCommonException('外部数据源列需要配置HTTP地址和Token')
    if sum(col['type'] == 'externaldata' for col in columns) > 3:
        raise CustomCommonException('内联表最多配置3个外部数据源列')
    return columns


def normalize_table(value, props, required=False, draft=False, tenant_id=None, ticket_id=None):
    columns = validate_columns(props)
    if value in (None, ''):
        value = {'rows': []}
    if not isinstance(value, dict) or not isinstance(value.get('rows'), list):
        raise CustomCommonException('内联表必须为包含rows数组的JSON对象')
    rows = value['rows']
    limit = min(int(prop(props, 'max_rows', 100) or 100), 200)
    if len(rows) > limit or (any(c['type'] == 'externaldata' for c in columns) and len(rows) > 20):
        raise CustomCommonException('内联表行数超出上限（含外部数据源时最多20行）')
    if required and not draft and not rows:
        raise CustomCommonException('内联表至少填写一行')
    result, seen = [], set()
    for index, row in enumerate(rows):
        if not isinstance(row, dict) or not isinstance(row.get('id'), str) or not row['id'] or len(row['id']) > 80 or row['id'] in seen:
            raise CustomCommonException('内联表行标识无效或重复')
        seen.add(row['id'])
        if not isinstance(row.get('cells'), list) or len(row['cells']) > 20:
            raise CustomCommonException('内联表单元格结构无效')
        cells = {}
        for cell in row['cells']:
            if not isinstance(cell, dict):
                raise CustomCommonException('内联表单元格结构无效')
            key = prop(cell, 'column_key')
            if key not in {col['key'] for col in columns} or key in cells:
                raise CustomCommonException('内联表单元格列标识无效或重复')
            cells[key] = cell.get('value')
        normalized = []
        for col in columns:
            val = cells.get(col['key'], '')
            kind = col['type']
            error = f'第{index + 1}行“{col["name"]}”'
            if kind == 'externaldata':
                # External values are always computed server-side, never trusted from the client.
                val = None
            elif val is None or val == '' or val == []:
                if col.get('required') and kind != 'file' and not draft:
                    raise CustomCommonException(error + '不能为空')
                val = [] if kind in ('checkbox', 'user', 'department', 'file') or (kind == 'select' and col.get('multiple')) else ''
            elif kind in ('checkbox', 'user', 'department') or (kind == 'select' and col.get('multiple')):
                from uuid import UUID
                values = val if isinstance(val, list) else [val]
                if len(values) > 50 or any(not isinstance(item, str) for item in values):
                    raise CustomCommonException(error + '请选择有效条目（最多50项）')
                if kind in ('user', 'department'):
                    try:
                        values = [str(UUID(item)) for item in values]
                    except (ValueError, TypeError):
                        raise CustomCommonException(error + '人员或部门标识无效')
                    if not col.get('multiple') and len(values) > 1:
                        raise CustomCommonException(error + '仅允许选择一项')
                elif not set(values) <= {item['key'] for item in col.get('options', [])}:
                    raise CustomCommonException(error + '选项无效')
                val = list(dict.fromkeys(values))
            elif kind == 'file':
                if not isinstance(val, list) or len(val) > prop(col, 'max_files', 10):
                    raise CustomCommonException(error + '附件数量超出上限')
                files = []
                for item in val:
                    if not isinstance(item, dict):
                        raise CustomCommonException(error + '附件信息无效')
                    name, path = prop(item, 'file_name'), prop(item, 'file_path')
                    if not isinstance(name, str) or not name or len(name) > 255 or not isinstance(path, str):
                        raise CustomCommonException(error + '附件信息无效')
                    base = path.split('?')[0]
                    match = re.fullmatch(r'/api/v1\.0/tickets/([^/]+)/([^/]+)/files/([^/\\]+)', base)
                    if not match or '..' in match[3] or (tenant_id and match[1] != str(tenant_id)) or (ticket_id and match[2] != str(ticket_id)) or (not ticket_id and match[2] != 'draft'):
                        raise CustomCommonException(error + '附件不属于当前工单')
                    files.append({'file_name': name, 'file_path': path if match[2] == 'draft' else base})
                val = files
            else:
                if isinstance(val, (dict, list, bool)):
                    raise CustomCommonException(error + '格式无效')
                val = str(val).strip()
                if len(val) > 2000:
                    raise CustomCommonException(error + '最多2000字')
                if col.get('required') and not val and not draft:
                    raise CustomCommonException(error + '不能为空')
                try:
                    if kind == 'number':
                        number = Decimal(val)
                        if not number.is_finite() or len(val) > 50:
                            raise ValueError
                    elif kind == 'date': date.fromisoformat(val)
                    elif kind == 'time': time.fromisoformat(val)
                    elif kind == 'datetime': datetime.fromisoformat(val)
                    elif kind in ('select', 'radio') and val not in {option['key'] for option in col.get('options', [])}: raise ValueError
                except (InvalidOperation, ValueError, TypeError):
                    raise CustomCommonException(error + '值无效')
            normalized.append({'column_key': col['key'], 'value': val})
        result.append({'id': row['id'], 'cells': normalized})
    if len(json.dumps(result, ensure_ascii=False).encode('utf-8')) > 1024 * 1024:
        raise CustomCommonException('内联表内容不能超过1MB')
    if tenant_id:
        from apps.account.models import User, Dept
        for kind, model in [('user', User), ('department', Dept)]:
            keys = {col['key'] for col in columns if col['type'] == kind}
            ids = {item for row in result for cell in row['cells'] if cell['column_key'] in keys for item in cell['value']}
            valid = {str(item) for item in model.objects.filter(tenant_id=tenant_id, id__in=ids).values_list('id', flat=True)}
            if ids != valid:
                raise CustomCommonException('内联表包含不存在或其他组织的人员、部门')
    return {'rows': result}


def resolve_external(table, props, fields, fetch, field_key=''):
    result = copy.deepcopy(table)
    columns = [col for col in props['columns'] if col['type'] == 'externaldata']
    jobs = [(row, col) for row in result['rows'] for col in columns]
    def resolve(job):
        row, col = job
        external_keys = {item['key'] for item in columns}
        payload = dict(fields, _inline_table={'field_key': field_key, 'row_id': row['id'], 'row': {cell['column_key']: cell['value'] for cell in row['cells'] if cell['column_key'] not in external_keys}, 'column_key': col['key']})
        ok, value, _ = fetch(prop(col, 'data_source_url'), prop(col, 'data_source_token'), payload)
        if not ok:
            raise CustomCommonException(f'外部数据源列“{col["name"]}”加载失败，请重试')
        if len(json.dumps(value, ensure_ascii=False).encode()) > 10000:
            raise CustomCommonException('外部数据源单元格返回内容过大')
        for cell in row['cells']:
            if cell['column_key'] == col['key']:
                cell['value'] = value
    if jobs:
        with ThreadPoolExecutor(max_workers=min(8, len(jobs))) as executor:
            list(executor.map(resolve, jobs))
    if len(json.dumps(result, ensure_ascii=False).encode()) > 1024 * 1024:
        raise CustomCommonException('内联表内容不能超过1MB')
    return result


def strip_inline_secrets(components):
    for item in components:
        if item.get('type') == 'row':
            strip_inline_secrets(item.get('children') or [])
        elif item.get('type') == 'inline_table':
            for col in item.get('props', {}).get('columns', []):
                col.pop('data_source_token', None)
                col.pop('dataSourceToken', None)
