import hashlib
import json
import logging
from django.core.serializers.json import DjangoJSONEncoder
from django.db import transaction
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from apps.account.models import User
from apps.ticket.models import Record, Node, CustomField, FlowHistory, SuperAdminEditAudit
from service.exception.custom_common_exception import CustomCommonException

logger = logging.getLogger('django')
EDITABLE = {'title', 'text', 'textarea', 'richtext', 'number', 'date', 'time', 'datetime',
            'select', 'radio', 'checkbox', 'user', 'department', 'file', 'image', 'inline_table', 'sensitive'}


def require_superadmin(tenant, user):
    if not User.objects.filter(tenant_id=tenant, id=user, type='admin', is_active=True).exists():
        raise CustomCommonException('仅超级管理员可执行强制编辑')


def digest(value):
    return hashlib.sha256(json.dumps(value, cls=DjangoJSONEncoder, sort_keys=True).encode()).hexdigest()


def form_revision(ticket, node):
    return digest([ticket.title, str(node.id), node.node.props,
        list(CustomField.objects.filter(tenant_id=ticket.tenant_id, ticket_id=ticket.id).order_by('field_key').values())])


def form(tenant, user, ticket_id, node_id=None):
    require_superadmin(tenant, user)
    ticket = Record.objects.get(tenant_id=tenant, id=ticket_id)
    active = list(Node.objects.filter(tenant_id=tenant, ticket_id=ticket_id, is_active=True).select_related('node').order_by('created_at', 'id'))
    node = next((item for item in active if str(item.node_id) == str(node_id)), None) if node_id else (active[0] if active else None)
    if node_id and node is None:
        raise CustomCommonException('节点已变化或未路由到该节点，请刷新')
    if node is None:
        return {'nodes': [], 'form_schema': {'component_info_list': []}, 'revision': '', 'node_id': ''}
    from service.workflow.workflow_base_service import workflow_base_service_ins
    from service.ticket.ticket_field_service import ticket_field_service_ins
    from service.ticket.inline_table_service import strip_inline_secrets
    rows = [] if node.node.type == 'end' else workflow_base_service_ins.get_workflow_node_form(tenant, ticket.workflow_id, ticket.workflow_version_id, node.node_id)
    values = ticket_field_service_ins.get_ticket_all_field_value(tenant, ticket_id)
    result = []
    for row in rows:
        if row.get('type') != 'row':
            continue
        children = []
        for field in row.get('children', []):
            if field['type'] not in EDITABLE or (node.node.props or {}).get('field_permissions', {}).get(field['component_key']) not in ('readonly', 'optional', 'required'):
                continue
            field['component_permission'] = 'optional'
            field.setdefault('props', {})['value'] = values.get(field['component_key'])
            children.append(field)
        if children:
            result.append(dict(row, children=children))
    strip_inline_secrets(result)
    return {'nodes': [{'id': str(item.node_id), 'name': item.node.name} for item in active],
        'node_id': str(node.node_id), 'revision': form_revision(ticket, node),
        'form_schema': {'component_info_list': result, 'workflow_metadata': {'id': str(ticket.workflow_id), 'version_id': str(ticket.workflow_version_id)}}}


def audit(tenant, user, ticket_id, kind, target, reason, before, after):
    record = SuperAdminEditAudit.objects.create(tenant_id=tenant, creator_id=user, ticket_id=ticket_id,
        kind=kind, target_id=target, reason=reason,
        before=json.loads(json.dumps(before, cls=DjangoJSONEncoder)),
        after=json.loads(json.dumps(after, cls=DjangoJSONEncoder)))
    logger.info('Superadmin edit: audit=%s ticket=%s operator=%s kind=%s target=%s', record.id, ticket_id, user, kind, target)


def reason_text(value):
    if not isinstance(value, str) or not 1 <= len(value.strip()) <= 1000:
        raise CustomCommonException('请填写不超过1000字的强制编辑原因')
    return value.strip()


@transaction.atomic
def save_form(tenant, user, ticket_id, data):
    require_superadmin(tenant, user)
    reason = reason_text(data.get('reason'))
    ticket = Record.objects.select_for_update().get(tenant_id=tenant, id=ticket_id)
    list(Node.objects.select_for_update().filter(tenant_id=tenant, ticket_id=ticket_id))
    list(CustomField.objects.select_for_update().filter(tenant_id=tenant, ticket_id=ticket_id))
    schema = form(tenant, user, ticket_id, data.get('node_id'))
    if not schema['node_id'] or data.get('revision') != schema['revision']:
        raise CustomCommonException('工单内容或当前节点已变化，请重新打开强制编辑')
    fields = data.get('fields')
    allowed = {field['component_key'] for row in schema['form_schema']['component_info_list'] for field in row['children']}
    if not isinstance(fields, dict) or not fields or set(fields) - allowed:
        raise CustomCommonException('只能编辑所选当前节点已路由且可见的表单字段')
    from service.ticket.ticket_field_service import ticket_field_service_ins as service
    from service.ticket.field_visibility import hidden_linked_fields
    from service.workflow.workflow_component_service import workflow_component_service_ins
    before = service.get_ticket_all_field_value(tenant, ticket_id)
    definitions = workflow_component_service_ins.get_workflow_custom_fields(tenant, ticket.workflow_id, ticket.workflow_version_id)
    node = Node.objects.select_related('node').get(tenant_id=tenant, ticket_id=ticket_id, node_id=schema['node_id'], is_active=True)
    hidden = hidden_linked_fields(definitions, dict(before, **fields), (node.node.props or {}).get('field_permissions', {}))
    fields = {key: value for key, value in fields.items() if key not in hidden}
    if not fields:
        raise CustomCommonException('没有可编辑的可见字段')
    service.update_ticket_fields(tenant, ticket_id, user, ticket.workflow_id, ticket.workflow_version_id, fields)
    after = service.get_ticket_all_field_value(tenant, ticket_id)
    audit(tenant, user, ticket_id, 'form', node.node_id, reason,
        {key: before.get(key) for key in fields}, {key: after.get(key) for key in fields})
    return True


def history_revision(item):
    return digest([str(item.id), item.comment, item.created_at, item.display_overrides])


@transaction.atomic
def save_history(tenant, user, ticket_id, history_id, data):
    require_superadmin(tenant, user)
    reason = reason_text(data.get('reason'))
    Record.objects.select_for_update().get(tenant_id=tenant, id=ticket_id)
    item = FlowHistory.objects.select_for_update().get(tenant_id=tenant, ticket_id=ticket_id, id=history_id)
    if data.get('revision') != history_revision(item):
        raise CustomCommonException('流转记录已被修改，请刷新后重试')
    changes = data.get('changes')
    if not isinstance(changes, dict) or not changes or set(changes) - {'comment', 'processor_id', 'action_name', 'operation_time'}:
        raise CustomCommonException('仅允许修改处理意见、显示操作人、动作名称和操作时间')
    before = {'comment': item.comment, 'display_overrides': item.display_overrides}
    overrides = dict(item.display_overrides)
    for key in ('comment', 'action_name'):
        if key in changes and (not isinstance(changes[key], str) or len(changes[key]) > (10000 if key == 'comment' else 100)):
            raise CustomCommonException('处理意见或动作名称格式无效')
    if 'processor_id' in changes:
        person = User.objects.filter(tenant_id=tenant, id=changes['processor_id'], is_active=True).first()
        if person is None:
            raise CustomCommonException('请选择有效的操作人')
        overrides['processor_id'] = str(person.id)
    if 'operation_time' in changes:
        moment = parse_datetime(changes['operation_time']) if isinstance(changes['operation_time'], str) else None
        if moment is None:
            raise CustomCommonException('操作时间格式无效')
        if timezone.is_naive(moment):
            moment = timezone.make_aware(moment)
        overrides['operation_time'] = moment.isoformat()
    if 'action_name' in changes:
        overrides['action_name'] = changes['action_name'].strip()
    if 'comment' in changes:
        item.comment = changes['comment']
    item.display_overrides = overrides
    item.save(update_fields=['comment', 'display_overrides', 'updated_at'])
    audit(tenant, user, ticket_id, 'history', item.id, reason, before,
        {'comment': item.comment, 'display_overrides': overrides})
    return True
