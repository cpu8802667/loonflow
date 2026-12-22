"""Typed custom-field search, restricted to the existing ticket/field visibility."""
import json
from decimal import Decimal, InvalidOperation
from uuid import UUID
from django.db.models import Q, Exists, OuterRef
from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime, parse_time
from apps.ticket.models import Record, CustomField, Node, User as TicketUser
from apps.workflow.models import Component, Version, Node as WorkflowNode
from service.exception.custom_common_exception import CustomCommonException

SUPPORTED = {'text', 'textarea', 'number', 'date', 'datetime', 'time', 'select', 'radio', 'checkbox', 'user', 'department'}
VISIBLE = {'required', 'optional', 'readonly'}
ENDED = ['finished', 'closed', 'force_closed']
OPERATORS = {
    'text': ['contains', 'not_contains', 'eq', 'ne', 'empty', 'not_empty'],
    'textarea': ['contains', 'not_contains', 'eq', 'ne', 'empty', 'not_empty'],
    'number': ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'],
    'date': ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'],
    'datetime': ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'],
    'time': ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'between', 'empty', 'not_empty'],
    'select': ['eq', 'ne', 'any', 'all', 'empty', 'not_empty'],
    'radio': ['eq', 'ne', 'any', 'empty', 'not_empty'],
    'checkbox': ['any', 'all', 'empty', 'not_empty'],
    'user': ['any', 'all', 'empty', 'not_empty'],
    'department': ['any', 'all', 'empty', 'not_empty'],
}


def uuid_value(value):
    try:
        return UUID(str(value))
    except (ValueError, TypeError, AttributeError):
        raise CustomCommonException('请选择有效的工作流或表单字段')


def assigned_ticket_ids(tenant, user):
    return TicketUser.objects.filter(tenant_id=tenant, user_id=user, as_assignee=True).values('ticket_id')


def own_nodes(tenant, user):
    user = str(user)
    member = Q(assignee=user) | Q(assignee__startswith=user + ',') | Q(assignee__endswith=',' + user) | Q(assignee__contains=',' + user + ',')
    return Node.objects.filter(member, tenant_id=tenant, is_active=True, assignee_type__in=['user', 'users'])


def controlled_keys(tenant, version):
    result = set()
    for props in Component.objects.filter(tenant_id=tenant, version_id=version, type__in=['radio', 'select', 'checkbox']).values_list('props', flat=True):
        for rule in (props or {}).get('option_visibility', []):
            result.update(rule.get('show_field_keys', []))
    return result


def safe_field_tickets(tenant, user, definition):
    """Non-assignees see the view form; assignees use current node permissions."""
    nodes = own_nodes(tenant, user).filter(ticket_id=OuterRef('pk'))
    visible_nodes = [node_id for node_id, props in WorkflowNode.objects.filter(
        tenant_id=tenant, version_id=definition.version_id).values_list('id', 'props')
        if (props or {}).get('field_permissions', {}).get(definition.component_key) in VISIBLE]
    hidden = nodes.exclude(node_id__in=visible_nodes)
    return Record.objects.filter(tenant_id=tenant, workflow_version_id=definition.version_id).alias(
        search_has_node=Exists(nodes), search_hidden=Exists(hidden)).filter(
            Q(act_state__in=ENDED) | ~Q(pk__in=assigned_ticket_ids(tenant, user)) | Q(search_has_node=True, search_hidden=False))


def search_fields(tenant, user, app_name, workflow, category, version=None):
    if category not in ('all', 'duty', 'owner', 'relation', 'worked', 'view', 'intervene'):
        raise CustomCommonException('工单列表类型无效')
    from service.ticket.ticket_base_service import ticket_base_service_ins
    workflow = uuid_value(workflow)
    scope = ticket_base_service_ins.get_ticket_list(tenant_id=tenant, user_id=user, app_name=app_name,
        workflow_ids=str(workflow), category=category, return_queryset=True)
    versions = list(Version.objects.filter(tenant_id=tenant, workflow_id=workflow, id__in=scope.order_by().values('workflow_version_id'))
                    .order_by('-created_at', '-id').values('id', 'name'))
    if not versions:
        return {'versions': [], 'version_id': None, 'fields': []}
    selected = uuid_value(version) if version else versions[0]['id']
    if selected not in {row['id'] for row in versions}:
        raise CustomCommonException('此版本没有当前权限范围内的可检索工单')
    definitions = list(Component.objects.filter(tenant_id=tenant, version_id=selected, type__in=SUPPORTED).order_by('order_id', 'id'))
    hidden = controlled_keys(tenant, selected)
    candidates = {field.component_key for field in definitions} - hidden
    version_scope = scope.filter(workflow_version_id=selected)
    full_view = version_scope.filter(Q(act_state__in=ENDED) | ~Q(pk__in=assigned_ticket_ids(tenant, user))).exists()
    visible = candidates if full_view else set()
    if not full_view:
        groups = {}
        for ticket, permissions in own_nodes(tenant, user).filter(ticket_id__in=version_scope.values('id')).values_list('ticket_id', 'node__props__field_permissions'):
            keys = {key for key, access in (permissions or {}).items() if access in VISIBLE}
            groups[ticket] = groups.get(ticket, candidates) & keys
        for keys in groups.values():
            visible.update(keys)
    fields = []
    for definition in definitions:
        if definition.component_key not in visible or definition.component_key in hidden:
            continue
        props = definition.props or {}
        fields.append({'id': str(definition.id), 'name': definition.component_name, 'type': definition.type,
            'operators': OPERATORS[definition.type], 'options': [{'key': str(option['key']), 'label': str(option.get('label', option['key']))}
                for option in props.get('options_with_keys', []) if isinstance(option, dict) and option.get('key')]})
    return {'versions': [{'id': str(row['id']), 'name': row['name']} for row in versions], 'version_id': str(selected), 'fields': fields}


def typed_value(kind, value):
    if not isinstance(value, (str, int, float)) or isinstance(value, bool) or len(str(value)) > 100:
        raise CustomCommonException('请填写有效的比较值')
    try:
        if kind == 'number':
            result = Decimal(str(value))
            if not result.is_finite():
                raise ValueError()
            return result
        if kind == 'date':
            result = parse_date(str(value))
        elif kind == 'time':
            result = parse_time(str(value))
        else:
            result = parse_datetime(str(value))
            if result and timezone.is_naive(result):
                result = timezone.make_aware(result)
        if result is None:
            raise ValueError()
        return result
    except (ValueError, TypeError, InvalidOperation):
        raise CustomCommonException('数字、日期或时间格式无效')


def token_query(token):
    return Q(common_value=token) | Q(common_value__startswith=token + ',') | Q(common_value__endswith=',' + token) | Q(common_value__contains=',' + token + ',')


def build_filters(tenant, user, workflow, raw):
    if isinstance(raw, str):
        if len(raw) > 20000:
            raise CustomCommonException('筛选条件过长')
        try:
            raw = json.loads(raw)
        except ValueError:
            raise CustomCommonException('表单筛选条件格式无效')
    if not isinstance(raw, list) or len(raw) > 10:
        raise CustomCommonException('最多支持10条表单字段筛选条件')
    if not raw:
        return Q()
    workflow = uuid_value(workflow)
    field_ids = []
    for condition in raw:
        if not isinstance(condition, dict):
            raise CustomCommonException('表单筛选条件格式无效')
        field_ids.append(uuid_value(condition.get('field_id', condition.get('fieldId'))))
    definitions = {field.id: field for field in Component.objects.filter(tenant_id=tenant, workflow_id=workflow, id__in=field_ids, type__in=SUPPORTED)}
    controlled = {}
    result = Q()
    for field_id, condition in zip(field_ids, raw):
        field = definitions.get(field_id)
        if not field:
            raise CustomCommonException('字段不存在或不支持检索，请重新选择')
        if field.version_id not in controlled:
            controlled[field.version_id] = controlled_keys(tenant, field.version_id)
        if field.component_key in controlled[field.version_id]:
            raise CustomCommonException('受显示联动控制的字段暂不支持检索')
        operator = condition.get('operator')
        if operator not in OPERATORS[field.type]:
            raise CustomCommonException('此字段不支持所选判断方式')
        fields = CustomField.objects.filter(tenant_id=tenant, field_key=field.component_key, field_type=field.type,
            ticket__workflow_version_id=field.version_id)
        column = {'textarea': 'rich_text_value', 'number': 'number_value', 'date': 'date_value', 'datetime': 'datetime_value', 'time': 'time_value'}.get(field.type, 'common_value')
        result &= Q(pk__in=safe_field_tickets(tenant, user, field).values('id'))
        if operator in ('empty', 'not_empty'):
            fields = fields.filter(**{column + '__isnull': False})
            if column in ('common_value', 'rich_text_value'):
                fields = fields.exclude(**{column: ''})
            matching = Q(pk__in=fields.values('ticket_id'))
            result &= ~matching if operator == 'empty' else matching
            continue
        value = condition.get('value')
        if field.type in ('text', 'textarea'):
            if not isinstance(value, str) or not value.strip() or len(value) > 1000:
                raise CustomCommonException('请填写1～1000字的检索内容')
            lookup = 'icontains' if operator in ('contains', 'not_contains') else 'iexact'
            fields = fields.filter(**{column + '__' + lookup: value.strip()})
        elif field.type in ('number', 'date', 'datetime', 'time'):
            if operator == 'between':
                if not isinstance(value, list) or len(value) != 2:
                    raise CustomCommonException('请填写范围的起止值')
                lower, upper = [typed_value(field.type, part) for part in value]
                if lower > upper:
                    raise CustomCommonException('范围起始值不能大于结束值')
                fields = fields.filter(**{column + '__gte': lower, column + '__lte': upper})
            else:
                fields = fields.filter(**{column + '__' + ('exact' if operator in ('eq', 'ne') else operator): typed_value(field.type, value)})
        else:
            values = value if isinstance(value, list) else [value]
            if not 1 <= len(values) <= 50 or any(not isinstance(part, str) or not part or len(part) > 100 for part in values):
                raise CustomCommonException('请选择有效的检索选项')
            if field.type in ('select', 'radio', 'checkbox'):
                valid = {str(option['key']) for option in (field.props or {}).get('options_with_keys', []) if isinstance(option, dict) and option.get('key')}
                if any(part not in valid for part in values):
                    raise CustomCommonException('选项已变化，请重新选择')
            else:
                values = [str(uuid_value(part)) for part in values]
                from apps.account.models import User, Dept
                model = User if field.type == 'user' else Dept
                if model.objects.filter(tenant_id=tenant, id__in=values).count() != len(set(values)):
                    raise CustomCommonException('请选择本组织的有效人员或部门')
            tokens = Q()
            for part in values:
                tokens = tokens & token_query(part) if operator == 'all' else tokens | token_query(part)
            fields = fields.filter(tokens)
        matching = Q(pk__in=fields.values('ticket_id'))
        result &= ~matching if operator in ('ne', 'not_contains') else matching
    return result
