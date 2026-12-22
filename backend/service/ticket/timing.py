from uuid import UUID
from datetime import timedelta
from django.db import transaction
from django.db.models import Max, Sum
from django.utils import timezone
from apps.ticket.models import Record, Node, FlowHistory
from apps.ticket.timing_models import TicketNodeVisit, TicketTimingEvent, TicketAssignmentSpan, TicketFillSession
from apps.workflow.models import Node as WorkflowNode, BasicInfo
from service.ticket.timing_rules import snapshot

TERMINAL = {'finished', 'closed', 'force_closed', 'deleted'}


def can_record_fill(ticket, user):
    if ticket.act_state in TERMINAL:
        return False
    if not Node.objects.filter(tenant_id=ticket.tenant_id, ticket_id=ticket.id, is_active=True, node__type='start').exists():
        return False
    if ticket.act_state == 'in_draft':
        from service.ticket.child_tickets import can_edit_draft
        return can_edit_draft(ticket, user)
    from service.ticket.ticket_search import own_nodes
    return own_nodes(ticket.tenant_id, user).filter(ticket_id=ticket.id, node__type='start').exists()


def finish(visit, at, reason):
    visit.left_at = max(visit.entered_at, at)
    visit.raw_seconds = (visit.left_at - visit.entered_at).total_seconds()
    visit.exit_reason = reason
    visit.dirty = True
    visit.save(update_fields=['left_at', 'raw_seconds', 'exit_reason', 'dirty', 'updated_at'])
    from apps.ticket.sla_models import TicketHold
    TicketHold.objects.filter(visit=visit, ended_at__isnull=True).update(ended_at=visit.left_at)
    if reason not in ('force_closed', 'closed', 'deleted', 'withdraw', 'force_alter_node'):
        event = TicketTimingEvent.objects.filter(tenant_id=visit.tenant_id, ticket_id=visit.ticket_id,
            source_id=visit.node_id, occurred_at__gte=visit.entered_at).order_by('-occurred_at').first()
        if event and event.action not in ('comment', 'add_comment', 'forward', 'force_forward', 'consult_ticket', 'consult_submit', 'accept'):
            try:
                processor = UUID(event.operator)
            except (ValueError, TypeError):
                processor = None
            if processor:
                visit.assignments.filter(user_id=processor, ended_at__isnull=True).update(completed=True)
    visit.assignments.filter(ended_at__isnull=True).update(ended_at=visit.left_at)


def assignments(visit, node, at):
    ids = set()
    if node.assignee_type in ('user', 'users'):
        for value in (node.assignee or '').split(','):
            try:
                ids.add(UUID(value))
            except (ValueError, TypeError):
                pass
    completed = {str(key) for key, value in (node.all_assignee_result or {}).items() if value}
    spans = list(visit.assignments.filter(ended_at__isnull=True))
    for span in spans:
        if span.user_id not in ids or str(span.user_id) in completed:
            span.ended_at, span.completed = at, str(span.user_id) in completed
            span.save(update_fields=['ended_at', 'completed'])
    existing = {span.user_id for span in spans}
    for user in ids - existing:
        if str(user) not in completed:
            TicketAssignmentSpan.objects.create(tenant_id=visit.tenant_id, visit=visit, user_id=user,
                assigned_at=at, origins=(node.label or {}).get('leave_origins', {}))


@transaction.atomic
def sync(tenant, ticket_id, reason='transition', reenter=(), at=None):
    """Small per-ticket writes only. No calendar calculation or Celery call here."""
    ticket = Record.objects.select_for_update().filter(tenant_id=tenant, id=ticket_id).first()
    if not ticket:
        return
    at = at or timezone.now()
    if reason == 'transition':
        reason = FlowHistory.objects.filter(tenant_id=tenant, ticket_id=ticket_id).order_by('-created_at').values_list('action_type', flat=True).first() or reason
    active = list(Node.objects.filter(tenant_id=tenant, ticket_id=ticket_id, is_active=True).select_related('node'))
    desired = {node.node_id: node for node in active if node.node.type != 'end'}
    if ticket.act_state in TERMINAL or any(node.node.type == 'end' for node in active):
        desired = {}
        reason = ticket.act_state if ticket.act_state in TERMINAL else reason if reason in TERMINAL else 'finished'
    opened = {visit.node_id: visit for visit in TicketNodeVisit.objects.select_for_update().filter(tenant_id=tenant, ticket_id=ticket_id, left_at__isnull=True)}
    for node_id, visit in list(opened.items()):
        if node_id not in desired or str(node_id) in {str(value) for value in reenter}:
            finish(visit, at, reason)
            del opened[node_id]
    start = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id, type='start').first()
    name = None
    for node_id, entry in desired.items():
        visit = opened.get(node_id)
        if not visit:
            if name is None:
                name = BasicInfo.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id).values_list('name', flat=True).first() or ''
            category, category_name, policy = snapshot(tenant, entry.node, start.props if start else {})
            ordinal = (TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket_id, node_id=node_id).aggregate(number=Max('ordinal'))['number'] or 0) + 1
            visit = TicketNodeVisit.objects.create(tenant_id=tenant, ticket_id=ticket_id, sn=ticket.sn,
                workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id, node_id=node_id, node_name=entry.node.name, node_type=entry.node.type,
                workflow_name=name, category=category, category_name=category_name, ordinal=ordinal, entered_at=at, policy=policy,
                quality='observed' if ordinal == 1 and entry.created_at < at-timedelta(seconds=5) else 'recorded',
                context={'parallel_node_id': str(entry.parallel_node_id) if entry.parallel_node_id else None,
                         'child_wait': (entry.node.props or {}).get('assignee_type') == 'childticket',
                         'parent_ticket_id': str(ticket.parent_ticket_id) if ticket.parent_ticket_id else None})
        assignments(visit, entry, at)


@transaction.atomic
def record_event(history):
    ticket = Record.objects.select_for_update().get(tenant_id=history.tenant_id, id=history.ticket_id)
    edge = history.action if history.action_id else None
    TicketTimingEvent.objects.get_or_create(history_id=history.id, defaults={
        'tenant_id': ticket.tenant_id, 'ticket_id': ticket.id, 'sn': ticket.sn, 'workflow_id': ticket.workflow_id,
        'version_id': ticket.workflow_version_id, 'source_id': history.node_id,
        'target_id': edge.target_node_id if edge else None, 'action': history.action_type or 'other',
        'operator': history.processor or '', 'occurred_at': history.created_at})
    # A history row alone is not evidence that a multi-person node has finished.
    # The central node update closes visits only when the actual active set changes.
    if history.action_type == 'force_close':
        for visit in TicketNodeVisit.objects.filter(tenant_id=ticket.tenant_id, ticket_id=ticket.id, left_at__isnull=True):
            finish(visit, history.created_at, 'force_closed')
    if history.action_type == 'other' and history.node_id:
        from apps.ticket.models import ChildTicketBatch
        batch = ChildTicketBatch.objects.filter(tenant_id=ticket.tenant_id, parent_id=ticket.id, node_id=history.node_id, active=True).order_by('-created_at').first()
        if batch:
            for visit in TicketNodeVisit.objects.filter(tenant_id=ticket.tenant_id, ticket_id=ticket.id, node_id=history.node_id, left_at__isnull=True):
                visit.context = {**visit.context, 'child_batch_id': str(batch.id), 'child_wait': True}
                visit.save(update_fields=['context', 'updated_at'])


@transaction.atomic
def bind_fill(tenant, user, ticket_id, session_id, submitted=False):
    if not session_id:
        return
    try:
        session_id = UUID(str(session_id))
    except ValueError:
        return
    ticket = Record.objects.get(tenant_id=tenant, id=ticket_id)
    session = TicketFillSession.objects.select_for_update().filter(id=session_id, tenant_id=tenant, user_id=user,
        workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id).first()
    if not session or (session.ticket_id and session.ticket_id != ticket.id):
        return
    if session.submitted_at:
        return
    session.ticket_id = ticket.id
    application = TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket.id, node_type='start').order_by('-entered_at').first()
    if session.visit_id and (not application or session.visit_id != application.id):
        return
    if submitted:
        session.submitted_at = timezone.now()
        # New applications have no persisted start node before submission.
        if not TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket.id, node_type='start').exists():
            start = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id, type='start').first()
            if start:
                category, category_name, policy = snapshot(tenant, start, start.props)
                application = TicketNodeVisit.objects.create(tenant_id=tenant, ticket_id=ticket.id, sn=ticket.sn, workflow_id=ticket.workflow_id,
                    version_id=ticket.workflow_version_id, node_id=start.id, node_name=start.name, node_type='start',
                    workflow_name=BasicInfo.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id).values_list('name', flat=True).first() or '',
                    category=category, category_name=category_name, entered_at=session.opened_at, left_at=session.submitted_at,
                    raw_seconds=(session.submitted_at - session.opened_at).total_seconds(), exit_reason='submit', quality='estimated',
                    policy=policy, context={'fill_session_id': str(session.id), 'active_seconds': session.active_seconds})
    if application:
        session.visit = application
    session.save()
    if application:
        if not application.context.get('fill_session_id'):
            application.entered_at = min(application.entered_at, session.opened_at)
            if application.left_at:
                application.raw_seconds = max(0, (application.left_at-application.entered_at).total_seconds())
        peers = TicketFillSession.objects.filter(tenant_id=tenant, visit=application)
        active = peers.aggregate(seconds=Sum('active_seconds'))['seconds'] or 0
        application.quality = 'incomplete' if peers.filter(quality='incomplete').exists() else 'estimated'
        application.context = {**application.context, 'fill_session_id': str(session.id), 'active_seconds': active}
        application.dirty = True
        application.save(update_fields=['entered_at', 'raw_seconds', 'quality', 'context', 'dirty', 'updated_at'])
        if submitted:
            peers.filter(submitted_at__isnull=True).update(submitted_at=session.submitted_at)
