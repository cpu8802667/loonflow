from collections import Counter, defaultdict
from django.utils import timezone
from apps.ticket.models import Record, Node as TicketNode, FlowHistory
from apps.workflow.models import BasicInfo, Node, Edge, Permission
from apps.account.models import User, UserDept, UserRole
from service.ticket.ticket_progress_service import get_ticket_flow_steps, valid_user_ids


def get_ticket_flow_overview(tenant_id, ticket_id):
    ticket = Record.objects.get(tenant_id=tenant_id, id=ticket_id)
    scope = dict(tenant_id=tenant_id, workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id)
    basic = BasicInfo.objects.filter(**scope).first()
    nodes = list(Node.objects.filter(**scope))
    current_ids = [str(value) for value in TicketNode.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id, is_active=True).values_list('node_id', flat=True)]
    steps = get_ticket_flow_steps(tenant_id, ticket_id)
    histories = list(FlowHistory.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id)
                     .exclude(action_type__in=['add_comment', 'forward', 'consult', 'consult_submit', 'accept'])
                     .select_related('action').order_by('-created_at', '-id'))
    visible_ids = {step['id'] for step in steps}
    visited_ids = {str(history.node_id) for history in histories}
    reached_ends = {str(node.id) for node in nodes if node.type == 'end' and str(node.id) in current_ids}
    completed = len((visited_ids | reached_ends) & visible_ids)
    node_counts = Counter(str(history.node_id) for history in histories)
    repeat_count = sum(max(0, count - 1) for count in node_counts.values())
    by_node, by_edge = defaultdict(list), defaultdict(list)
    people = valid_user_ids([history.processor for history in histories if history.processor_type == 'user'])
    users = {str(user.id): user for user in User.objects.filter(tenant_id=tenant_id, id__in=people)}
    for history in histories:
        by_node[str(history.node_id)].append(history)
        if history.action_id:
            by_edge[str(history.action_id)].append(history)
    step_by_id = {step['id']: step for step in steps}

    def history_line(history):
        user = users.get(str(history.processor))
        name = (user.name + (f' ({user.alias})' if user.alias else '')) if user else ('系统' if history.processor_type != 'user' else '未知用户')
        action = history.action.name if history.action else history.action_type
        return f'{name} · {action} · {timezone.localtime(history.created_at).strftime("%Y-%m-%d %H:%M:%S")}'

    def node_lines(node):
        node_id = str(node.id)
        records = by_node[node_id]
        step = step_by_id.get(node_id, {})
        lines = [f'累计处理：{node_counts[node_id]}次']
        processors = step.get('processors', [])
        if processors:
            label = '当前处理人' if node_id in current_ids else ('最近处理人' if records else '配置处理人')
            lines.append(label + '：' + '、'.join(person['name'] + (f" ({person['alias']})" if person['alias'] else '') for person in processors))
        elif not records:
            lines.append('审批人：系统节点或尚未分配')
        if records:
            lines.append('最近处理记录（最多3条）：')
            lines.extend(history_line(history) for history in records[:3])
        if node_counts[node_id] > 1:
            lines.append(f'重复处理：{node_counts[node_id] - 1}次（包含驳回后再次流转）')
        return lines

    terminal = ticket.act_state in ('finished', 'closed', 'force_closed')
    progress = 100 if ticket.act_state == 'finished' else round(100 * completed / len(steps)) if steps else 0
    if ticket.act_state == 'in_draft':
        progress = 0
    end = FlowHistory.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id).exclude(action_type='add_comment').order_by('-created_at').values_list('created_at', flat=True).first() if terminal else None
    # Do not use updated_at: later comments/metadata changes must not extend elapsed time.
    elapsed = max(0, int(((end or ticket.created_at) if terminal else timezone.now()).timestamp() - ticket.created_at.timestamp()))
    permissions = Permission.objects.filter(**scope, permission='admin')
    ids = valid_user_ids(permissions.filter(target_type='user').values_list('target', flat=True))
    roles = valid_user_ids(permissions.filter(target_type='role').values_list('target', flat=True))
    ids.extend(str(v) for v in UserRole.objects.filter(tenant_id=tenant_id, role__tenant_id=tenant_id,
        role__kind='ticket', role_id__in=roles, user__tenant_id=tenant_id, user__is_active=True).values_list('user_id', flat=True))
    departments = valid_user_ids(permissions.filter(target_type='dept').values_list('target', flat=True))
    ids += [str(value) for value in UserDept.objects.filter(tenant_id=tenant_id, dept_id__in=departments).values_list('user_id', flat=True)]
    admins = [dict(id=str(u.id), name=u.name, alias=u.alias, email=u.email, phone=u.phone)
              for u in User.objects.filter(tenant_id=tenant_id, id__in=ids).order_by('name')]
    return dict(ticket_id=str(ticket.id), title=ticket.title, workflow_name=basic.name if basic else '',
                version_name=ticket.workflow_version.name if ticket.workflow_version else '',
                act_state=ticket.act_state, created_at=ticket.created_at.isoformat(),
                ended_at=end.isoformat() if end else None, elapsed_seconds=elapsed,
                progress=progress, completed_nodes=completed, total_nodes=len(steps), administrators=admins,
                processing_count=len(histories), repeat_count=repeat_count,
                current_node_ids=current_ids, current_node_names=[node.name for node in nodes if str(node.id) in current_ids],
                process_schema=dict(
                    node_info_list=[dict(id=str(node.id), type=node.type, name=node.name, label=node.label, layout=node.layout, props={'overview_lines': node_lines(node)}) for node in nodes],
                    edge_info_list=[dict(id=str(edge.id), name=edge.name, type=edge.type,
                        source_node_id=str(edge.source_node_id), target_node_id=str(edge.target_node_id), layout=edge.layout, props={'overview_lines': [f'累计流转：{len(by_edge[str(edge.id)])}次'] + [history_line(history) for history in by_edge[str(edge.id)][:3]]})
                        for edge in Edge.objects.filter(**scope)]))
