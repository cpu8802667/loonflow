import re
from datetime import timedelta
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from apps.account.models import Tenant, User
from apps.workflow.models import Record as Workflow, Version, Component, Node
from apps.ticket.sla_models import SLAService
from service.exception.custom_common_exception import CustomCommonException
from service.ticket.timing_rules import latest, catalog
from service.workflow.branch_conditions import validate_groups, prop

FIELD_TYPES = {'text', 'textarea', 'number', 'date', 'datetime', 'time', 'select', 'radio', 'checkbox', 'user', 'department', 'title'}


def services(tenant, at=None, workflow=None):
    rows = SLAService.objects.filter(tenant_id=tenant)
    if at:
        rows = rows.filter(created_at__lte=at, effective_from__lte=at)
    if workflow:
        rows = rows.filter(workflow_id=workflow)
    result = {}
    for row in rows.order_by('-revision'):
        result.setdefault(row.code, row)
    return list(result.values())


def service_dict(row):
    return {field: getattr(row, field) for field in ['id', 'code', 'name', 'description', 'workflow_id', 'revision', 'enabled',
        'effective_from', 'policy', 'targets', 'conditions', 'warning_percent', 'pause_categories', 'pause_reasons',
        'allow_ticket_hold', 'owner_id', 'created_at']}


def validate_conditions(tenant, workflow, groups):
    if not groups:
        return
    validate_groups(groups)
    version = Version.objects.filter(tenant_id=tenant, workflow_id=workflow, type='default').first()
    if not version:
        raise CustomCommonException('请先发布工作流，再配置目录匹配条件')
    start = Node.objects.filter(tenant_id=tenant, version=version, type='start').first()
    permissions = (start.props or {}).get('field_permissions', {}) if start else {}
    from service.ticket.ticket_search import controlled_keys
    controlled = controlled_keys(tenant, version.id)
    allowed = {row.component_key: row for row in Component.objects.filter(tenant_id=tenant, version=version, type__in=FIELD_TYPES)
        if permissions.get(row.component_key) in ('optional', 'required') and row.component_key not in controlled}
    for group in groups:
        for condition in group['conditions']:
            field = allowed.get(prop(condition, 'field_name'))
            kind = 'text' if field and field.type == 'title' else 'checkbox' if field and field.type == 'select' and (field.props or {}).get('multiple') else field.type if field else None
            if not field or kind != prop(condition, 'field_type'):
                raise CustomCommonException('目录条件仅支持已发布申请表单中可编辑的普通字段，暂不支持申请人身份、敏感或联动隐藏字段')


@transaction.atomic
def save_service(tenant, user, data):
    Tenant.objects.select_for_update().get(id=tenant)
    code, name = data.get('code', ''), data.get('name', '').strip()
    if not re.fullmatch(r'[a-zA-Z][a-zA-Z0-9_-]{0,49}', code) or not 1 <= len(name) <= 100:
        raise CustomCommonException('请填写服务名称及英文编码（可包含数字、下划线、短横线）')
    previous = SLAService.objects.filter(tenant_id=tenant, code=code).order_by('-revision').first()
    if previous and data.get('revision') != previous.revision:
        raise CustomCommonException('服务目录已更新，请刷新后重试')
    flow = Workflow.objects.filter(tenant_id=tenant, id=data.get('workflow_id')).first()
    if not flow:
        raise CustomCommonException('请选择本租户的工作流')
    if previous and previous.workflow_id != flow.id:
        raise CustomCommonException('目录已关联工作流，请新建目录以关联其他工作流')
    enabled = data.get('enabled', True)
    if type(enabled) is not bool or type(data.get('allow_ticket_hold', False)) is not bool:
        raise CustomCommonException('启用或挂起配置无效')
    now = timezone.now()
    effective = parse_datetime(data['effective_from']) if data.get('effective_from') else now
    if not effective or (timezone.is_naive(effective) and not timezone.is_naive(now)):
        raise CustomCommonException('生效时间需要包含时区')
    if effective < now-timedelta(minutes=1):
        raise CustomCommonException('新目录版本不能追溯修改过去已接受的服务承诺')
    catalog(tenant)
    policy = latest(tenant, 'policy', data.get('policy_code', (previous.policy if previous else {}).get('code', '24x7')))
    if not policy or (enabled and not policy.enabled):
        raise CustomCommonException('请选择已启用的服务时间方案')
    categories = {row['code'] for row in catalog(tenant) if row['kind'] == 'category' and row['enabled']}
    targets = data.get('targets')
    if not isinstance(targets, list) or not 1 <= len(targets) <= 50:
        raise CustomCommonException('请配置整体SLA和需要跟踪的阶段目标')
    keys = set()
    for target in targets:
        scope = target.get('scope')
        key = scope if scope in ('overall', 'response') else 'stage:'+target.get('category', '')
        if scope not in ('overall', 'response', 'stage') or key in keys:
            raise CustomCommonException('目标类型无效或重复')
        if enabled and scope == 'stage' and target.get('category') not in categories-{'application', 'end'}:
            raise CustomCommonException('请选择有效的业务阶段分类')
        seconds = target.get('seconds')
        if type(seconds) not in (int, float) or not 60 <= seconds <= 8760*3600:
            raise CustomCommonException('服务目标须在1分钟至8760小时之间')
        keys.add(key)
    if 'overall' not in keys:
        raise CustomCommonException('必须配置整体办结SLA目标')
    groups = data.get('conditions', [])
    if enabled:
        validate_conditions(tenant, flow.id, groups)
    if enabled and not groups:
        checkpoints = {max(effective, now)}
        for row in SLAService.objects.filter(tenant_id=tenant, workflow_id=flow.id).exclude(code=code):
            transition = max(row.created_at, row.effective_from)
            if transition >= effective:
                checkpoints.add(transition)
        for point in checkpoints:
            defaults = [row for row in services(tenant, at=point, workflow=flow.id) if row.code != code and row.enabled and not row.conditions]
            if defaults:
                raise CustomCommonException('此工作流在生效时间段内已有默认服务目录，请先停用旧目录、调整生效时间或配置匹配条件')
    percent = data.get('warning_percent', 80)
    if type(percent) is not int or not 1 <= percent <= 99:
        raise CustomCommonException('预警阈值应为目标耗时的1%～99%')
    reasons, pause_categories = data.get('pause_reasons', []), []
    # Legacy directory permission fields are retained only on historical snapshots.
    # New permissions are defined exclusively on workflow nodes.
    if not isinstance(reasons, list) or len(reasons) > 30 or any(not isinstance(reason, str) or not reason.strip() or len(reason) > 100 for reason in reasons):
        raise CustomCommonException('挂起原因须为有效文字，最多30项，每项100字')
    owner = data.get('owner_id') or None
    if owner:
        owners = User.objects.filter(tenant_id=tenant, id=owner)
        if enabled:
            owners = owners.filter(is_active=True)
        preserving_disabled_owner = not enabled and previous and str(previous.owner_id) == str(owner)
        if not owners.exists() and not preserving_disabled_owner:
            raise CustomCommonException('请选择本租户的有效服务负责人')
    description = data.get('description', '')
    if not isinstance(description, str) or len(description) > 1000:
        raise CustomCommonException('描述最多1000字')
    return SLAService.objects.create(tenant_id=tenant, creator_id=user, code=code, name=name,
        description=description, workflow_id=flow.id, revision=previous.revision+1 if previous else 1,
        enabled=enabled, effective_from=effective, policy={'code': policy.code, 'revision': policy.revision, 'rule_id': str(policy.id), 'name': policy.name},
        targets=targets, conditions=groups, warning_percent=percent, pause_categories=pause_categories,
        pause_reasons=list(dict.fromkeys(reason.strip() for reason in reasons)), allow_ticket_hold=False, owner_id=owner)
