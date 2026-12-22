import re
from functools import lru_cache
from datetime import date, datetime, time, timedelta
from datetime import timezone as datetime_timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from django.db import transaction
from apps.account.models import Tenant
from apps.ticket.timing_models import TimingRule
from service.exception.custom_common_exception import CustomCommonException

DEFAULTS = [('category', 'application', '申请', {}), ('category', 'approval', '审批', {}),
    ('category', 'implementation', '实施', {}), ('category', 'verification', '验证', {}),
    ('category', 'system', '系统处理', {}), ('category', 'end', '结束', {}),
    ('policy', '24x7', '7×24', {'timezone': 'Asia/Shanghai', 'weekdays': list(range(7)), 'slots': [['00:00', '24:00']], 'exceptions': {}}),
    ('policy', '8x5', '5×8', {'timezone': 'Asia/Shanghai', 'weekdays': list(range(5)), 'slots': [['09:00', '12:00'], ['13:00', '18:00']], 'exceptions': {}})]


def latest(tenant, kind, code):
    return TimingRule.objects.filter(tenant_id=tenant, kind=kind, code=code).defer('data').order_by('-revision').first()


@transaction.atomic
def catalog(tenant):
    # Settings-only path; never called during approval to avoid a tenant-wide lock.
    Tenant.objects.select_for_update().get(pk=tenant)
    from apps.ticket.timing_models import TimingJob
    TimingJob.objects.get_or_create(tenant_id=tenant)
    for kind, code, name, data in DEFAULTS:
        TimingRule.objects.get_or_create(tenant_id=tenant, kind=kind, code=code, revision=1, defaults={'name': name, 'data': data})
    found = {}
    for rule in TimingRule.objects.filter(tenant_id=tenant).order_by('-revision', 'code'):
        found.setdefault((rule.kind, rule.code), rule)
    return [{'kind': row.kind, 'code': row.code, 'name': row.name, 'revision': row.revision,
             'enabled': row.enabled, 'data': row.data, 'created_at': row.created_at} for row in found.values()]


def minutes(value):
    if not isinstance(value, str) or not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d|24:00', value):
        raise CustomCommonException('工作时段请使用 HH:mm 格式')
    hour, minute = map(int, value.split(':'))
    return hour * 60 + minute


def validate_slots(slots):
    if not isinstance(slots, list) or len(slots) > 12:
        raise CustomCommonException('每天最多设置12个工作时段')
    previous = -1
    for slot in slots:
        if not isinstance(slot, list) or len(slot) != 2:
            raise CustomCommonException('工作时段格式无效')
        start, end = map(minutes, slot)
        if start >= end or start < previous:
            raise CustomCommonException('工作时段必须按时间排列，不能重叠或跨天')
        previous = end


@transaction.atomic
def save_rule(tenant, user, data):
    Tenant.objects.select_for_update().get(pk=tenant)
    kind, code, name = data.get('kind'), data.get('code', ''), data.get('name', '').strip()
    if kind not in ('category', 'policy') or not re.fullmatch(r'[a-z0-9][a-z0-9_]{0,49}', code) or not 1 <= len(name) <= 100:
        raise CustomCommonException('请填写分类或方案名称及小写英文编码（可用数字、下划线）')
    if kind == 'category' and code in ('application', 'end'):
        raise CustomCommonException('申请和结束分类为系统固定分类')
    if kind == 'policy' and code == '24x7' and data.get('enabled') is False:
        raise CustomCommonException('系统默认7×24服务方案不能停用')
    if not isinstance(data.get('enabled', True), bool):
        raise CustomCommonException('启用状态无效')
    payload = data.get('data', {})
    if not isinstance(payload, dict):
        raise CustomCommonException('规则内容格式无效')
    if kind == 'policy':
        try:
            ZoneInfo(payload.get('timezone', 'Asia/Shanghai'))
        except (ZoneInfoNotFoundError, TypeError, ValueError):
            raise CustomCommonException('时区无效')
        days = payload.get('weekdays')
        if not isinstance(days, list) or any(type(day) is not int or day not in range(7) for day in days) or len(set(days)) != len(days):
            raise CustomCommonException('请选择有效工作日')
        validate_slots(payload.get('slots'))
        exceptions = payload.get('exceptions', {})
        if not isinstance(exceptions, dict) or len(exceptions) > 2000:
            raise CustomCommonException('最多设置2000条日期例外')
        for day, slots in exceptions.items():
            try:
                if date.fromisoformat(day).isoformat() != day:
                    raise ValueError
            except (TypeError, ValueError):
                raise CustomCommonException('节假日日期格式无效')
            validate_slots(slots)
    previous = latest(tenant, kind, code)
    if previous and data.get('revision') != previous.revision:
        raise CustomCommonException('规则已被修改，请刷新后重试')
    return TimingRule.objects.create(tenant_id=tenant, kind=kind, code=code, name=name,
        revision=previous.revision + 1 if previous else 1, enabled=data.get('enabled', True), data=payload, creator_id=user)


def snapshot(tenant, node, start_props=None):
    props = node.props or {}
    code = 'application' if node.type == 'start' else 'end' if node.type == 'end' else props.get('timing_category', 'system' if node.type in ('hook', 'exclusive', 'parallel') else 'approval')
    category = latest(tenant, 'category', code)
    fallback_name = next((name for kind, key, name, _ in DEFAULTS if kind == 'category' and key == code), code)
    policy_code = props.get('timing_policy') or (start_props or {}).get('timing_policy') or '24x7'
    policy = latest(tenant, 'policy', policy_code)
    default = next((payload for kind, key, _, payload in DEFAULTS if kind == 'policy' and key == policy_code), DEFAULTS[-2][3])
    frozen = {'code': policy_code, 'revision': policy.revision if policy else 1, 'name': policy.name if policy else policy_code}
    if policy:
        # Immutable rule revisions are retained. Avoid copying a large holiday calendar on approval.
        frozen['rule_id'] = str(policy.id)
    else:
        frozen['data'] = default
    return code, category.name if category else fallback_name, frozen


def validate_nodes(tenant, nodes):
    for node in nodes:
        props = node.get('props') or {}
        for key in ('allow_hold', 'allow_whole_hold'):
            if key in props and type(props[key]) is not bool:
                raise CustomCommonException('节点挂起权限必须为布尔值')
        if node.get('type') not in ('normal', 'common') and (props.get('allow_hold') or props.get('allow_whole_hold')):
            raise CustomCommonException('只有处理节点可以配置挂起权限')
        if node.get('type') == 'start':
            props['timing_category'] = 'application'
        elif node.get('type') == 'end':
            props['timing_category'] = 'end'
        for kind, key in [('category', 'timing_category'), ('policy', 'timing_policy')]:
            code = props.get(key)
            if not code:
                continue
            row = latest(tenant, kind, code)
            if row and not row.enabled:
                raise CustomCommonException('节点引用了已停用的计时分类或服务方案')
            if not row and not any(item[0] == kind and item[1] == code for item in DEFAULTS):
                raise CustomCommonException('节点计时分类或服务方案不存在')
        node['props'] = props


@lru_cache(maxsize=128)
def stored_policy_data(rule_id):
    return TimingRule.objects.get(id=rule_id).data


def business_seconds(start, end, policy):
    start, end = start.astimezone(datetime_timezone.utc), end.astimezone(datetime_timezone.utc)
    if end <= start:
        return 0.0
    data = policy.get('data') if 'data' in policy else stored_policy_data(policy['rule_id']) if policy.get('rule_id') else policy
    zone = ZoneInfo(data.get('timezone', 'Asia/Shanghai'))
    day, last = start.astimezone(zone).date(), end.astimezone(zone).date()
    total = 0.0
    while day <= last:
        slots = data.get('exceptions', {}).get(day.isoformat())
        if slots is None:
            slots = data.get('slots', []) if day.weekday() in data.get('weekdays', []) else []
        base = datetime.combine(day, time(), zone)
        for lower, upper in slots:
            left = (base + timedelta(minutes=minutes(lower))).astimezone(start.tzinfo)
            right = (base + timedelta(minutes=minutes(upper))).astimezone(start.tzinfo)
            total += max(0, (min(end, right) - max(start, left)).total_seconds())
        day += timedelta(days=1)
    return total
