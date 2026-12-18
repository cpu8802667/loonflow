from collections import defaultdict
from uuid import UUID

from apps.account.models import User, UserRole, UserDept
from apps.ticket.models import Record, Node as TicketNode, FlowHistory
from apps.workflow.models import Node, Edge, Component


def ordered_nodes(nodes, edges):
    """Topological display order; start nodes and cycle fallback keep loops finite."""
    by_id = {str(node.id): node for node in nodes}
    outgoing, incoming = defaultdict(set), defaultdict(int)
    starts = {str(node.id) for node in nodes if node.type == 'start'}
    for source, target in edges:
        source, target = str(source), str(target)
        # Edges returning to start do not move the start past the approval steps.
        if source in by_id and target in by_id and target not in starts and target not in outgoing[source]:
            outgoing[source].add(target)
            incoming[target] += 1
    key = lambda node_id: (by_id[node_id].type != 'start', by_id[node_id].type == 'end',
                           by_id[node_id].layout.get('y', 0),
                           by_id[node_id].layout.get('x', 0), node_id)
    remaining, result = set(by_id), []
    while remaining:
        ready = [node_id for node_id in remaining if incoming[node_id] == 0]
        # A cycle has no topological order: retain its nodes once, in canvas order.
        node_id = min(ready or remaining, key=key)
        remaining.remove(node_id)
        result.append(by_id[node_id])
        for target in outgoing[node_id]:
            incoming[target] -= 1
    return result


def has_visible_fields(node, components):
    permissions = node.props.get('field_permissions', {})
    # An unconfigured node (notably the end node) is not explicitly hidden.
    # Only hide when every existing field is explicitly configured as hidden.
    if not components:
        return True
    return any(permissions.get(key) != 'hidden' for key, _kind in components)


def valid_user_ids(values):
    result = []
    for value in values:
        try:
            user_id = str(UUID(str(value)))
        except (ValueError, TypeError, AttributeError):
            continue
        if user_id not in result:
            result.append(user_id)
    return result


def get_ticket_flow_steps(tenant_id, ticket_id):
    ticket = Record.objects.get(tenant_id=tenant_id, id=ticket_id)
    scope = dict(tenant_id=tenant_id, workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id)
    nodes = list(Node.objects.filter(**scope))
    edges = Edge.objects.filter(**scope).exclude(type='reject').values_list('source_node_id', 'target_node_id')
    components = list(Component.objects.filter(**scope).exclude(type__in=['row', 'col'])
                      .values_list('component_key', 'type'))
    current = {str(item.node_id): item for item in
               TicketNode.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id, is_active=True)}
    visited, processors = set(), defaultdict(list)
    for history in FlowHistory.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id).order_by('-created_at', '-id'):
        node_id = str(history.node_id)
        visited.add(node_id)
        if history.processor_type == 'user' and history.processor not in processors[node_id]:
            processors[node_id].append(history.processor)

    steps = []
    all_ids = set()
    for node in ordered_nodes(nodes, edges):
        if not has_visible_fields(node, components):
            continue
        node_id = str(node.id)
        active = current.get(node_id)
        state = 'current' if active else ('visited' if node_id in visited else 'pending')
        assignee_source = 'actual' if active or node_id in visited else 'configured'
        if active:
            ids = (active.assignee or '').split(',') if active.assignee_type in ('users', 'user') else []
            ids += processors[node_id]
        elif node_id in visited:
            ids = processors[node_id]
        else:
            kind, value = node.props.get('assignee_type'), node.props.get('assignee', '')
            values = valid_user_ids(str(value).split(','))
            if kind in ('users', 'user'):
                ids = values
            elif kind == 'roles':
                ids = list(UserRole.objects.filter(tenant_id=tenant_id, role_id__in=values)
                           .order_by('user_id').values_list('user_id', flat=True))
            elif kind == 'depts':
                ids = list(UserDept.objects.filter(tenant_id=tenant_id, dept_id__in=values)
                           .order_by('user_id').values_list('user_id', flat=True))
            elif node.type == 'start' or (kind == 'variables' and value == 'creator'):
                ids = [ticket.creator_id]
            else:
                ids = []  # Do not execute hooks or randomly allocate future assignees on GET.
        ids = valid_user_ids(ids)
        all_ids.update(ids)
        steps.append(dict(id=node_id, name=node.name, node_type=node.type, assignee_type=node.props.get('assignee_type'), status=state,
                          assignee_source=assignee_source, user_ids=ids))

    users = {str(u.id): dict(id=str(u.id), name=u.name, alias=u.alias, phone=u.phone, email=u.email)
             for u in User.objects.filter(tenant_id=tenant_id, id__in=all_ids)}
    for step in steps:
        people = [dict(users[user_id]) for user_id in step.pop('user_ids') if user_id in users]
        active = current.get(step['id'])
        if active:
            origins = (active.label or {}).get('leave_origins', {})
            source_names = {str(person.id): person.alias or person.name for person in User.objects.filter(tenant_id=tenant_id, id__in=list(origins))}
            for person in people:
                person['delegated_for'] = [source_names[source] for source, target in origins.items() if str(target) == person['id'] and source in source_names]
        step.update(processors=people[:3], processor_count=len(people))
    return steps


def get_creation_flow_steps(tenant_id, workflow_id, version_id, operator_id):
    """Preview the published workflow before a ticket exists; never allocate assignees."""
    scope = dict(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id)
    nodes = list(Node.objects.filter(**scope))
    edges = Edge.objects.filter(**scope).exclude(type='reject').values_list('source_node_id', 'target_node_id')
    components = list(Component.objects.filter(**scope).exclude(type__in=['row', 'col']).values_list('component_key', 'type'))
    steps = []
    for node in ordered_nodes(nodes, edges):
        if not has_visible_fields(node, components):
            continue
        kind, value = node.props.get('assignee_type'), node.props.get('assignee', '')
        ids = valid_user_ids(str(value).split(','))
        if node.type == 'start' or (kind == 'variables' and value == 'creator'):
            ids = [operator_id]
        elif kind == 'roles':
            ids = UserRole.objects.filter(tenant_id=tenant_id, role_id__in=ids).values_list('user_id', flat=True)
        elif kind == 'depts':
            ids = UserDept.objects.filter(tenant_id=tenant_id, dept_id__in=ids).values_list('user_id', flat=True)
        elif kind not in ('user', 'users'):
            ids = []
        users = User.objects.filter(tenant_id=tenant_id, id__in=valid_user_ids(ids)).order_by('id')
        steps.append(dict(id=str(node.id), name=node.name, node_type=node.type,
                          status='current' if node.type == 'start' else 'pending', assignee_source='configured',
                          processors=[dict(id=str(u.id), name=u.name, alias=u.alias, phone=u.phone, email=u.email) for u in users[:3]],
                          processor_count=users.count()))
    return steps
