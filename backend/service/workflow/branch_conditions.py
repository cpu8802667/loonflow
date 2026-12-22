"""Typed, non-executable gateway rules shared by live routing and simulation."""
from decimal import Decimal, InvalidOperation
from datetime import date, datetime, time

from django.utils import timezone
from service.exception.custom_common_exception import CustomCommonException

OPS = {'==', '!=', '>', '>=', '<', '<=', 'contains', 'not_contains', 'starts_with',
       'in', 'not_in', 'contains_any', 'contains_all', 'between', 'is_empty', 'not_empty'}
TYPES = {'text', 'textarea', 'number', 'date', 'time', 'datetime', 'select', 'radio',
         'checkbox', 'user', 'department', 'creator', 'creator_department', 'creator_role'}


def prop(value, snake, default=None):
    parts = snake.split('_')
    return value.get(snake, value.get(parts[0] + ''.join(p.title() for p in parts[1:]), default))


def items(value):
    if value is None or value == '':
        return []
    if isinstance(value, list):
        return [str(v.get('id', v.get('value', ''))) if isinstance(v, dict) else str(v) for v in value]
    if isinstance(value, dict):
        return [str(value.get('id', value.get('value', '')))]
    return [part for part in str(value).split(',') if part]


def typed(value, kind):
    if kind == 'number':
        result = Decimal(str(value))
        if not result.is_finite():
            raise ValueError('nonfinite')
        return result
    if kind == 'datetime':
        result = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return timezone.make_aware(result) if timezone.is_naive(result) else result
    if kind == 'date':
        return date.fromisoformat(str(value))
    if kind == 'time':
        return time.fromisoformat(str(value))
    return value


def validate_groups(groups):
    if not isinstance(groups, list) or not 1 <= len(groups) <= 20:
        raise CustomCommonException('请至少添加一个条件组（最多20组）')
    for group in groups:
        if not isinstance(group, dict) or not isinstance(group.get('conditions'), list) or not 1 <= len(group['conditions']) <= 30:
            raise CustomCommonException('每组需配置1至30条条件')
        for rule in group['conditions']:
            if not isinstance(rule, dict):
                raise CustomCommonException('条件格式无效')
            kind = prop(rule, 'field_type', 'text')
            op = rule.get('operator')
            if kind not in TYPES or op not in OPS or not prop(rule, 'field_name'):
                raise CustomCommonException('请选择有效的条件对象和判断方式')
            if kind in ('creator', 'creator_department', 'creator_role') and prop(rule, 'field_name') != kind:
                raise CustomCommonException('申请人条件对象无效')
            if op in ('>', '>=', '<', '<=', 'between') and kind not in ('number', 'date', 'datetime', 'time'):
                raise CustomCommonException('此字段不支持大小或区间判断')
            if op in ('is_empty', 'not_empty'):
                continue
            value = rule.get('value')
            if value is None or value == '' or value == []:
                raise CustomCommonException('请填写条件比较值')
            if op == 'between' and (not isinstance(value, list) or len(value) != 2):
                raise CustomCommonException('请填写区间起止值')
            if kind in ('number', 'date', 'datetime', 'time'):
                try:
                    values = value if isinstance(value, list) else [value]
                    converted = [typed(v, kind) for v in values]
                    if op == 'between' and converted[0] > converted[1]:
                        raise ValueError('range')
                except (ValueError, TypeError, InvalidOperation):
                    raise CustomCommonException('数字、日期或区间值无效')


def applicant_context(tenant_id, user_id):
    from apps.account.models import User, UserDept, UserRole, Dept
    if not user_id:
        return {}
    user = User.objects.filter(tenant_id=tenant_id, id=user_id, is_active=True).first()
    if not user:
        raise CustomCommonException('申请人不存在或已停用')
    departments = list(UserDept.objects.filter(tenant_id=tenant_id, user=user).values('dept_id', 'is_primary'))
    all_ids = [str(d['dept_id']) for d in departments]
    primary = [str(d['dept_id']) for d in departments if d['is_primary']]
    # A single tenant-scoped tree query; do not load any employee directory.
    parents = {str(k): str(v) for k, v in Dept.objects.filter(tenant_id=tenant_id).values_list('id', 'parent_dept_id')}
    def ancestors(ids):
        result = set(ids)
        for start in ids:
            current = start
            seen = set()
            while current in parents and current not in seen:
                seen.add(current)
                current = parents[current]
                result.add(current)
        return list(result)
    return {'creator': [str(user.id)], 'creator_department': primary,
            'creator_department_all': all_ids, 'creator_department_tree': ancestors(primary),
            'creator_department_all_tree': ancestors(all_ids),
            'creator_role': [str(v) for v in UserRole.objects.filter(tenant_id=tenant_id, user=user,
                          role__tenant_id=tenant_id, role__kind='ticket').values_list('role_id', flat=True)]}


def evaluate_rule(rule, fields, context):
    kind = prop(rule, 'field_type', 'text')
    key = prop(rule, 'field_name', '')
    if kind in ('creator', 'creator_department', 'creator_role'):
        key = kind
        if kind == 'creator_department':
            key += '_all' if prop(rule, 'department_scope') == 'all' else ''
            key += '_tree' if prop(rule, 'include_children', False) else ''
        lhs = context.get(key)
    else:
        lhs = fields.get(key)
    op, rhs = rule.get('operator'), rule.get('value')
    empty = lhs is None or lhs == '' or lhs == []
    if op == 'is_empty':
        return empty
    if op == 'not_empty':
        return not empty
    if empty:
        return False
    try:
        if kind in ('creator', 'creator_department', 'creator_role', 'user', 'department', 'checkbox'):
            actual, expected = set(items(lhs)), set(items(rhs))
            if op in ('==', 'in', 'contains_any', 'contains'):
                return bool(actual & expected)
            if op == 'contains_all':
                return bool(expected) and expected <= actual
            if op in ('!=', 'not_in', 'not_contains'):
                return not bool(actual & expected)
        left = typed(lhs, kind)
        if op == 'between':
            return typed(rhs[0], kind) <= left < typed(rhs[1], kind)
        if op in ('in', 'not_in'):
            found = left in [typed(v, kind) for v in (rhs if isinstance(rhs, list) else str(rhs).split('\n'))]
            return found if op == 'in' else not found
        right = typed(rhs, kind)
        if op == '==': return left == right
        if op == '!=': return left != right
        if op == '>': return left > right
        if op == '>=': return left >= right
        if op == '<': return left < right
        if op == '<=': return left <= right
        if op == 'contains': return str(right) in str(left)
        if op == 'not_contains': return str(right) not in str(left)
        if op == 'starts_with': return str(left).startswith(str(right))
    except (ValueError, TypeError, InvalidOperation, IndexError):
        return False
    return False


def evaluate_groups(groups, fields, context):
    details = []
    for group in groups:
        rows = [evaluate_rule(rule, fields, context) for rule in group.get('conditions', [])]
        details.append({'conditions': rows, 'matched': bool(rows) and (any(rows) if group.get('match') == 'any' else all(rows))})
    return any(group['matched'] for group in details), details


def select_branch(branches, fields, context, strict=True):
    for branch in branches:
        priority = prop(branch.get('props', {}), 'priority', 0)
        if not isinstance(priority, int) or not 0 <= priority <= 10000:
            raise CustomCommonException('分支排序值无效')
    ordered = sorted(enumerate(branches), key=lambda pair: (prop(pair[1].get('props', {}), 'priority', pair[0]), pair[0]))
    results, winner, fallback = [], None, None
    for _, branch in ordered:
        props = branch.get('props', {}) or {}
        if prop(props, 'is_default', False):
            if fallback is not None:
                raise CustomCommonException('排他网关只能设置一个默认分支')
            fallback = branch['id']
            results.append({'id': branch['id'], 'is_default': True, 'matched': False, 'groups': []})
            continue
        matched, details = evaluate_groups(prop(props, 'condition_groups', []), fields, context)
        results.append({'id': branch['id'], 'matched': matched, 'groups': details})
        if matched and winner is None:
            winner = branch['id']
    winner = winner if winner is not None else fallback
    if winner is None and strict:
        raise CustomCommonException('条件分支均未命中，请配置默认分支或完善条件')
    return {'selected': winner, 'branches': results}


def validate_definition(data):
    """Only upgraded gateways require the new rules; legacy workflows still load."""
    process = data.get('process_schema', {})
    components = data.get('form_schema', {}).get('component_info_list', [])
    fields = {}
    def collect(rows):
        for component in rows:
            if component.get('type') == 'row':
                collect(component.get('children', []))
            else:
                fields[component.get('component_key')] = component
    collect(components)
    for node in process.get('node_info_list', []):
        if node.get('type') != 'exclusive':
            continue
        edges = [e for e in process.get('edge_info_list', []) if e.get('source_node_id') == node.get('id')]
        if not any(prop(e.get('props', {}), 'condition_version') == 2 for e in edges):
            continue
        if sum(bool(prop(e.get('props', {}), 'is_default', False)) for e in edges) != 1:
            raise CustomCommonException('排他网关“%s”必须设置一个默认分支' % node.get('name', ''))
        for edge in edges:
            props = edge.get('props', {})
            if prop(props, 'is_default', False):
                continue
            groups = prop(props, 'condition_groups', [])
            validate_groups(groups)
            for group in groups:
                for rule in group['conditions']:
                    kind, key = prop(rule, 'field_type'), prop(rule, 'field_name')
                    if kind not in ('creator', 'creator_department', 'creator_role'):
                        if key not in fields or fields[key].get('type') in ('sensitive', 'file', 'image', 'inline_table', 'externaldata'):
                            raise CustomCommonException('条件引用的字段已删除或不支持条件判断')
                        actual = fields[key].get('type')
                        expected = 'text' if actual == 'title' else ('checkbox' if actual == 'select' and fields[key].get('props', {}).get('multiple') else actual)
                        if kind != expected:
                            raise CustomCommonException('条件字段类型已变化，请重新选择判断对象')
