"""Durable child-task batches. Only the active node batch may advance its parent."""
import logging
import re
import hashlib
from decimal import Decimal, InvalidOperation
from datetime import datetime
from django.db import transaction
from django.core.serializers.json import DjangoJSONEncoder
import json
from apps.ticket.models import Record, Node, ChildTicketBatch, ChildTicketTask, FlowHistory
from apps.workflow.models import Record as WorkflowRecord, Version, Node as WorkflowNode, Edge, Component
from service.exception.custom_common_exception import CustomCommonException
from service.workflow.branch_conditions import validate_groups, evaluate_groups, applicant_context

TERMINAL = {'finished', 'closed', 'force_closed'}
log = logging.getLogger('django')


def resolve_version(tenant, task):
    versions = Version.objects.filter(tenant_id=tenant, workflow_id=task.get('workflow_id'))
    if task.get('version_mode') == 'current' or not task.get('version_name'):
        return versions.filter(type='default').first()
    return versions.filter(name=task['version_name']).first()

def definition_signature(version):
    content = {
        'nodes': list(WorkflowNode.objects.filter(tenant_id=version.tenant_id, version=version).order_by('id').values('id', 'type', 'props')),
        'edges': list(Edge.objects.filter(tenant_id=version.tenant_id, version=version).order_by('id').values('id', 'source_node_id', 'target_node_id', 'type', 'props')),
        'fields': list(Component.objects.filter(tenant_id=version.tenant_id, version=version).order_by('id').values('component_key', 'type', 'props')),
    }
    return hashlib.sha256(json.dumps(content, cls=DjangoJSONEncoder, sort_keys=True).encode()).hexdigest()


def validate_config(tenant, data):
    process = data.get('process_schema', {})
    fields = {f['component_key']: f for row in data.get('form_schema', {}).get('component_info_list', [])
              for f in (row.get('children', []) if row.get('type') == 'row' else [row])}
    for node in process.get('node_info_list', []):
        props = node.get('props', {})
        if props.get('assignee_type') != 'childticket':
            continue
        if node.get('type') not in ('normal', 'common'):
            raise CustomCommonException('子工单驱动仅用于普通处理节点')
        tasks = props.get('child_tasks', [])
        if props.get('child_generation', 'visual') not in ('visual', 'hook'):
            raise CustomCommonException('请选择有效的子工单生成方式')
        if not isinstance(tasks, list) or not 1 <= len(tasks) <= 30:
            raise CustomCommonException('子工单驱动节点需配置1至30个任务')
        keys = [t.get('key') for t in tasks]
        if any(not isinstance(k, str) or not k or len(k) > 100 for k in keys) or len(set(keys)) != len(keys):
            raise CustomCommonException('子任务标识缺失或重复')
        exits = [e for e in process.get('edge_info_list', []) if e.get('source_node_id') == node['id'] and e.get('type') != 'reject']
        if len(exits) != 1:
            raise CustomCommonException('子工单驱动节点必须配置且仅配置一条非驳回出线')
        for task in tasks:
            if task.get('creation_mode', 'submit') not in ('draft', 'submit'):
                raise CustomCommonException('请选择创建草稿或自动提交')
            if not isinstance(task.get('name'), str) or not 1 <= len(task['name'].strip()) <= 200:
                raise CustomCommonException('请填写子任务名称（最多200字）')
            if task.get('conditions'):
                validate_groups(task['conditions'])
                for group in task['conditions']:
                    for rule in group['conditions']:
                        if rule.get('field_type') not in ('creator', 'creator_department', 'creator_role'):
                            source = fields.get(rule.get('field_name'))
                            if not source or source.get('type') in ('sensitive', 'externaldata', 'file', 'image'):
                                raise CustomCommonException('生成条件引用的父字段不存在或不支持判断')
            version = resolve_version(tenant, task)
            if not version or version.type == 'archived' or not version.workflow.is_active:
                raise CustomCommonException('请选择本组织已启用的子工作流及有效版本')
            if WorkflowNode.objects.filter(tenant_id=tenant, version=version, props__assignee_type='childticket').exists():
                raise CustomCommonException('第一期不支持子工单再次派生子工单')
            targets = {c.component_key: c for c in Component.objects.filter(tenant_id=tenant, version=version)}
            mappings = task.get('field_mappings', [])
            if not isinstance(mappings, list) or len(mappings) > 100:
                raise CustomCommonException('每个子任务最多配置100条字段映射')
            target_keys = [mapping.get('target_key') for mapping in mappings]
            if len(set(target_keys)) != len(target_keys):
                raise CustomCommonException('同一个子工单字段只能配置一条映射')
            for mapping in task.get('field_mappings', []):
                if mapping.get('source_type') not in ('parent_field', 'constant', 'template'):
                    raise CustomCommonException('请选择有效的字段来源')
                target = targets.get(mapping.get('target_key'))
                if not target or target.type in ('sensitive', 'externaldata', 'file', 'image', 'sn'):
                    raise CustomCommonException('子工单映射字段不存在或不支持自动复制')
                if mapping.get('source_type') == 'parent_field':
                    source = fields.get(mapping.get('source_key'))
                    if not source or source.get('type') in ('sensitive', 'externaldata', 'file', 'image'):
                        raise CustomCommonException('父工单映射字段不存在或不支持自动复制')
            if props.get('child_generation', 'visual') == 'visual':
                starts = WorkflowNode.objects.filter(tenant_id=tenant, version=version, type='start')
                if starts.count() != 1 or Edge.objects.filter(tenant_id=tenant, version=version, source_node__in=starts).exclude(type='reject').count() != 1:
                    raise CustomCommonException('子工作流必须只有一个开始节点和一条提交出线')
                # Required values are validated on submission, not while defining
                # the parent workflow; designated users may complete the draft.
            if task.get('creation_mode') == 'draft':
                recipients(tenant, task)


def recipients(tenant, task):
    from apps.account.models import User, UserRole, Role
    ids = task.get('recipient_ids') or []
    if not isinstance(ids, list) or task.get('recipient_type', 'users') not in ('users', 'roles'):
        raise CustomCommonException('请选择有效的草稿接收对象')
    if task.get('recipient_type', 'users') == 'roles':
        valid_roles = Role.objects.filter(tenant_id=tenant, id__in=ids, kind='ticket')
        if valid_roles.count() != len(set(ids)):
            raise CustomCommonException('请选择本组织有效的工单角色')
        ids = list(UserRole.objects.filter(tenant_id=tenant, role__in=valid_roles).values_list('user_id', flat=True))
    users = list(User.objects.filter(tenant_id=tenant, id__in=ids, is_active=True).values_list('id', flat=True))
    if task.get('recipient_type', 'users') == 'users' and len(users) != len(set(ids)):
        raise CustomCommonException('请选择本组织有效的草稿接收人')
    if not users:
        raise CustomCommonException('子工单草稿至少需要一位有效接收人')
    return [str(user) for user in users]


def can_edit_draft(ticket, user_id):
    delegated = any(str(user_id) in (node.label or {}).get('leave_origins', {}).values()
                    for node in Node.objects.filter(tenant_id=ticket.tenant_id, ticket=ticket, is_active=True))
    if delegated or ChildTicketTask.objects.filter(tenant_id=ticket.tenant_id, child=ticket).exists():
        return Node.objects.filter(tenant_id=ticket.tenant_id, ticket=ticket, is_active=True, assignee_type='users').filter(
            ticket__ticket_user__user_id=user_id, ticket__ticket_user__as_assignee=True).exists()
    return str(ticket.creator_id) == str(user_id)


def create_draft(batch, task, version, fields):
    from apps.ticket.models import User as TicketUser
    from service.ticket.ticket_field_service import ticket_field_service_ins
    users = recipients(batch.tenant_id, task.payload)
    from service.account.leave_takeover import replace_ids
    users, _, origins = replace_ids(batch.tenant_id, users)
    start = WorkflowNode.objects.get(tenant_id=batch.tenant_id, version=version, type='start')
    editable = start.props.get('field_permissions', {})
    fields = {key: value for key, value in fields.items() if editable.get(key) in ('required', 'optional')}
    child = Record.objects.create(tenant_id=batch.tenant_id, creator_id=batch.parent.creator_id, workflow_id=version.workflow_id,
        workflow_version=version, parent_ticket_id=batch.parent_id, parent_ticket_node_id=batch.node_id,
        title=fields.get('title') or '%s－%s' % (batch.parent.title, task.name), act_state='in_draft')
    Node.objects.create(tenant_id=batch.tenant_id, creator_id=batch.parent.creator_id, ticket=child, node=start,
        label={'leave_origins': origins},
        assignee_type='users', assignee=','.join(users), all_assignee_result={})
    user_set = set(users)
    TicketUser.objects.bulk_create([TicketUser(tenant_id=batch.tenant_id, ticket=child, user_id=user, as_creator=user == str(batch.parent.creator_id),
        as_assignee=user in user_set, assignee_node_ids=str(start.id) if user in user_set else '') for user in user_set | {str(batch.parent.creator_id)}], batch_size=500)
    ticket_field_service_ins.update_ticket_fields(batch.tenant_id, child.id, batch.parent.creator_id, version.workflow_id, version.id, fields, draft=True)
    FlowHistory.objects.create(tenant_id=batch.tenant_id, ticket=child, node=start, creator_id=None, processor_type='system', processor='system',
        action_type='create', comment='系统：由父工单创建草稿，等待指定人员补充提交', ticket_data={})
    from tasks import flow_notification_task
    transaction.on_commit(lambda: flow_notification_task.apply_async(args=[str(batch.tenant_id), str(child.id), str(start.id)], queue='loonflow'), robust=True)
    return str(child.id)


def schedule(tenant, ticket_id):
    if not (Node.objects.filter(tenant_id=tenant, ticket_id=ticket_id, is_active=True, assignee_type='childticket').exists()
            or ChildTicketBatch.objects.filter(tenant_id=tenant, parent_id=ticket_id, active=True).exists()
            or ChildTicketTask.objects.filter(tenant_id=tenant, child_id=ticket_id, batch__active=True).exists()):
        return
    from tasks import child_ticket_task
    # Persist the waiting batch before commit, so existing action hooks can
    # immediately register their children regardless of worker queue ordering.
    reconcile(tenant, ticket_id, create_only=True)
    transaction.on_commit(lambda: child_ticket_task.apply_async(args=[str(tenant), str(ticket_id)], queue='loonflow'), robust=True)


def mapped_fields(task, values, permitted):
    result = {}
    for mapping in task.get('field_mappings', []):
        source = mapping.get('source_type')
        if source == 'parent_field':
            if mapping.get('source_key') not in permitted:
                raise CustomCommonException('父字段已删除或不可复制')
            value = values.get(mapping['source_key'])
        elif source == 'constant':
            value = mapping.get('value', '')
        elif source == 'template':
            def substitute(match):
                key = match.group(1)
                if key not in permitted:
                    raise CustomCommonException('标题模板引用了无效或敏感字段')
                return str(values.get(key, ''))
            value = re.sub(r'\{([^{}]+)\}', substitute, mapping.get('value', ''))
        else:
            raise CustomCommonException('字段来源无效')
        transform = mapping.get('transform', 'none')
        if value not in (None, '', []):
            try:
                if transform == 'number':
                    factor = mapping.get('factor', '1')
                    value = Decimal(str(value)) * Decimal(str('1' if factor in (None, '') else factor)) + Decimal(str(mapping.get('offset') or '0'))
                    if not value.is_finite():
                        raise ValueError('number')
                elif transform == 'date':
                    formats = {'date': '%Y-%m-%d', 'datetime': '%Y-%m-%dT%H:%M:%S', 'compact': '%Y%m%d'}
                    value = datetime.fromisoformat(str(value).replace('Z', '+00:00')).strftime(formats[mapping.get('date_format', 'date')])
                elif transform == 'option_map':
                    options = {row['from']: row['to'] for row in mapping.get('option_map', []) if row.get('to')}
                    def convert(option):
                        if str(option) not in options:
                            raise ValueError('option')
                        return options[str(option)]
                    if isinstance(value, str) and value not in options and ',' in value:
                        value = value.split(',')
                    value = [convert(option) for option in value] if isinstance(value, list) else convert(value)
                elif transform != 'none':
                    raise ValueError('transform')
            except (ValueError, TypeError, InvalidOperation, KeyError):
                raise CustomCommonException('字段转换失败，请检查数字、日期格式或选项对应关系')
        result[mapping['target_key']] = value
    return result


@transaction.atomic
def reconcile(tenant, ticket_id, create_only=False):
    parent = Record.objects.select_for_update().filter(tenant_id=tenant, id=ticket_id).first()
    if not parent:
        return
    active_nodes = list(Node.objects.filter(tenant_id=tenant, ticket=parent, is_active=True).select_related('node'))
    active_ids = {entry.node_id for entry in active_nodes if entry.assignee_type == 'childticket'} if parent.act_state not in TERMINAL else set()
    ChildTicketBatch.objects.filter(tenant_id=tenant, parent=parent, active=True).exclude(node_id__in=active_ids).update(active=False, state='superseded')
    if parent.act_state not in TERMINAL:
        for entry in active_nodes:
            if entry.assignee_type != 'childticket':
                continue
            if parent.parent_ticket_id:
                raise CustomCommonException('暂不支持多层子工单派生')
            batch = ChildTicketBatch.objects.filter(tenant_id=tenant, parent=parent, node=entry.node, active=True).first()
            if not batch:
                from service.ticket.ticket_field_service import ticket_field_service_ins
                values = ticket_field_service_ins.get_ticket_all_field_value(tenant, parent.id)
                context = applicant_context(tenant, parent.creator_id)
                permitted = set(Component.objects.filter(tenant_id=tenant, workflow_id=parent.workflow_id, version_id=parent.workflow_version_id).exclude(type__in=['sensitive', 'externaldata', 'file', 'image']).values_list('component_key', flat=True)) | {'title'}
                config = json.loads(json.dumps(entry.node.props or {}, cls=DjangoJSONEncoder))
                batch = ChildTicketBatch.objects.create(tenant_id=tenant, parent=parent, node=entry.node, config=config, creator_id=parent.creator_id)
                for task in config.get('child_tasks', []):
                    if task.get('conditions') and not evaluate_groups(task['conditions'], values, context)[0]:
                        continue
                    try:
                        fields = mapped_fields(task, values, permitted)
                        version = resolve_version(tenant, task)
                        if not version:
                            raise CustomCommonException('子流程版本不存在')
                        task = {**task, 'version_name': version.name, 'version_id': str(version.id), 'definition_signature': definition_signature(version)}
                        state, error = 'pending', ''
                    except CustomCommonException as exc:
                        fields, state, error = {}, 'failed', str(exc)
                    ChildTicketTask.objects.create(tenant_id=tenant, batch=batch, task_key=task['key'], name=task.get('name') or '子工单',
                        payload=json.loads(json.dumps({**task, 'fields': fields}, cls=DjangoJSONEncoder)), state=state, error=error, creator_id=parent.creator_id)
                FlowHistory.objects.create(tenant_id=tenant, ticket=parent, node=entry.node, creator_id=None, processor_type='system', processor='system', action_type='other', comment='系统：进入子工单等待批次 %s' % batch.id, ticket_data={})
            if not create_only:
                run_batch(batch)
    if create_only:
        return
    # A child status change schedules its parent after this transaction commits.
    for parent_id in ChildTicketTask.objects.filter(tenant_id=tenant, child_id=ticket_id, batch__active=True).values_list('batch__parent_id', flat=True).distinct():
        schedule(tenant, parent_id)


def run_batch(batch):
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    from service.ticket.ticket_field_service import ticket_field_service_ins
    if not batch.active or batch.state == 'completed':
        return
    tasks = list(batch.tasks.select_related('child').order_by('created_at', 'id'))
    for task in tasks:
        if task.state in ('finished', 'closed', 'deleted'):
            continue
        if task.child_id:
            if task.child:
                task.state = ('finished' if task.child.act_state == 'finished' else 'closed') if task.child.act_state in TERMINAL else ('draft' if task.child.act_state == 'in_draft' else 'waiting')
                task.save(update_fields=['state', 'updated_at'])
            continue
        if task.state != 'pending' or batch.config.get('child_generation', 'visual') == 'hook':
            continue
        try:
            with transaction.atomic():
                payload = task.payload
                WorkflowRecord.objects.select_for_update().get(tenant_id=batch.tenant_id, id=payload['workflow_id'])
                version = Version.objects.get(tenant_id=batch.tenant_id, workflow_id=payload['workflow_id'], name=payload['version_name'])
                if payload.get('definition_signature') != definition_signature(version):
                    raise CustomCommonException('子流程定义已变化，请重新进入等待节点建立新批次')
                if version.type == 'archived':
                    raise CustomCommonException('子工作流版本已归档')
                if WorkflowNode.objects.filter(version=version, props__assignee_type='childticket').exists():
                    raise CustomCommonException('子流程不能再次派生子工单')
                starts = WorkflowNode.objects.filter(tenant_id=batch.tenant_id, version=version, type='start')
                actions = Edge.objects.filter(tenant_id=batch.tenant_id, version=version, source_node__in=starts).exclude(type='reject')
                if actions.count() != 1:
                    raise CustomCommonException('子工作流开始节点必须只有一条提交出线')
                defaults = {field.component_key: field.props.get('value', field.props.get('default_value'))
                    for field in Component.objects.filter(tenant_id=batch.tenant_id, version=version)
                    if field.type not in ('sensitive', 'externaldata', 'file', 'image') and field.props.get('value', field.props.get('default_value')) is not None}
                fields = {**defaults, **payload.get('fields', {})}
                fields.setdefault('title', '%s－%s' % (batch.parent.title, task.name))
                if payload.get('creation_mode') == 'draft':
                    child_id = create_draft(batch, task, version, fields)
                else:
                    child_id = tickets.new_ticket(str(batch.tenant_id), 'loonflow', str(batch.parent.creator_id), {
                        'workflow_id': str(version.workflow_id), 'workflow_version': version.name, 'action_id': str(actions.first().id),
                        'fields': fields, 'parent_ticket_id': str(batch.parent_id), 'parent_ticket_node_id': str(batch.node_id), 'child_task_key': task.task_key, 'child_batch_id': str(batch.id)}, _child_task=str(task.id))
                task.child_id = child_id
                task.child_id_snapshot = child_id
                task.state = 'draft' if payload.get('creation_mode') == 'draft' else 'waiting'
                task.error = ''
                task.save()
        except Exception:
            # Never put submitted field values, hooks, or credentials into task errors.
            log.exception('Child ticket creation failed: task=%s batch=%s', task.id, batch.id)
            task.state, task.error = 'failed', '创建失败，请检查工作流启用状态、版本、字段映射和必填项后重试'
            task.save(update_fields=['state', 'error', 'updated_at'])
    tasks = list(batch.tasks.all())
    if not tasks:
        batch.error = '当前条件未生成任何子任务，请管理员检查配置'
        batch.save(update_fields=['error', 'updated_at'])
        return
    if not all(task.state in ('finished', 'closed', 'deleted') for task in tasks):
        return
    parent = batch.parent
    if not Node.objects.filter(ticket=parent, node_id=batch.node_id, is_active=True, assignee_type='childticket').exists() or parent.act_state in TERMINAL:
        return
    actions = Edge.objects.filter(tenant_id=batch.tenant_id, workflow_id=parent.workflow_id, version_id=parent.workflow_version_id, source_node_id=batch.node_id).exclude(type='reject')
    if actions.count() != 1:
        batch.error = '等待节点的完成出线配置无效'
        batch.save(update_fields=['error', 'updated_at'])
        return
    action = actions.first()
    fields = ticket_field_service_ins.get_ticket_all_field_value(batch.tenant_id, parent.id)
    tickets.handle_ticket_edge_action(str(batch.tenant_id), str(parent.id), str(parent.creator_id), {'action_id': str(action.id), 'action_props': {'node_id': str(batch.node_id), 'comment': '系统：本批子任务已全部终结，自动推进父工单'}, 'fields': fields})
    history = FlowHistory.objects.filter(ticket=parent, action_id=action.id).latest('created_at')
    FlowHistory.objects.filter(id=history.id).update(creator_id=None, processor_type='system', processor='system')
    batch.active, batch.state, batch.error = False, 'completed', ''
    batch.save(update_fields=['active', 'state', 'error', 'updated_at'])
    schedule(batch.tenant_id, parent.id)


def prepare_parent_link(tenant, operator, data, internal_task=None):
    if not data.get('parent_ticket_id'):
        return None
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    parent = Record.objects.select_for_update().filter(tenant_id=tenant, id=data['parent_ticket_id']).first()
    if not parent:
        raise CustomCommonException('父工单不存在或不属于本组织')
    if data.get('parent_ticket_node_id') and not WorkflowNode.objects.filter(tenant_id=tenant, workflow_id=parent.workflow_id,
            version_id=parent.workflow_version_id, id=data['parent_ticket_node_id']).exists():
        raise CustomCommonException('父工单来源节点无效')
    if not tickets.ticket_view_permission_check(tenant, parent.id, operator):
        raise CustomCommonException('没有父工单查看权限')
    batches = ChildTicketBatch.objects.filter(tenant_id=tenant, parent=parent, active=True)
    if data.get('child_batch_id'):
        batches = batches.filter(id=data['child_batch_id'])
    if data.get('parent_ticket_node_id'):
        batches = batches.filter(node_id=data['parent_ticket_node_id'])
    if not batches.exists():
        if ChildTicketBatch.objects.filter(parent=parent).exists():
            raise CustomCommonException('父工单已离开子工单等待节点')
        return None  # Backward-compatible legacy parent links.
    if batches.count() != 1:
        raise CustomCommonException('请明确指定 parent_ticket_node_id')
    batch = batches.get()
    if batch.config.get('child_generation') == 'hook' and not data.get('child_batch_id'):
        raise CustomCommonException('钩子创建子工单必须传 child_batch_id，避免关联到错误批次')
    if not Node.objects.filter(ticket=parent, node_id=batch.node_id, is_active=True).exists() or parent.act_state in TERMINAL:
        raise CustomCommonException('父工单等待批次已失效')
    tasks = batch.tasks.select_for_update().filter(payload__workflow_id=data.get('workflow_id'))
    if data.get('child_task_key'):
        tasks = tasks.filter(task_key=data['child_task_key'])
    if tasks.count() != 1:
        raise CustomCommonException('请指定匹配的 child_task_key，不能向批次附加未配置的任务')
    task = tasks.get()
    if batch.config.get('child_generation', 'visual') != 'hook' and str(task.id) != internal_task:
        raise CustomCommonException('可视化子任务只能由系统根据字段映射创建')
    if data.get('workflow_version') and data['workflow_version'] != task.payload.get('version_name'):
        raise CustomCommonException('子工单版本必须与批次任务配置一致')
    data['workflow_version'] = task.payload.get('version_name')
    WorkflowRecord.objects.select_for_update().get(tenant_id=tenant, id=data.get('workflow_id'))
    version = Version.objects.filter(tenant_id=tenant, workflow_id=data.get('workflow_id'), name=data['workflow_version']).first()
    if not version or task.payload.get('definition_signature') != definition_signature(version):
        raise CustomCommonException('子工作流定义与批次快照不一致')
    if version.type == 'archived':
        raise CustomCommonException('子工作流版本已归档')
    data['parent_ticket_node_id'] = str(batch.node_id)
    return task
