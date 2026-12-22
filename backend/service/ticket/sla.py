import uuid
import logging
from datetime import timedelta
from django.db import transaction
from django.db.models import Q, Max, F
from django.utils import timezone
from apps.ticket.models import Record, FlowHistory, Node
from apps.workflow.models import Node as WorkflowNode, Component
from apps.ticket.timing_models import TicketNodeVisit, TicketTimingEvent
from apps.ticket.sla_models import TicketSLA, TicketSLAMetric, TicketHold, SLARefreshLease
from service.ticket.sla_catalog import services, service_dict, FIELD_TYPES
from service.ticket.service_time import union, subtract, service_seconds, hold_intervals, add_service_seconds
from service.workflow.branch_conditions import evaluate_groups, prop
from service.exception.custom_common_exception import CustomCommonException

TERMINAL = {'finished', 'closed', 'force_closed', 'deleted'}


def accepted_event(tenant, ticket):
    starts = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id, type='start').values('id')
    return TicketTimingEvent.objects.filter(tenant_id=tenant, ticket_id=ticket.id, source_id__in=starts,
        target_id__isnull=False).order_by('occurred_at', 'id').first()


def bind_service(tenant, ticket):
    existing = TicketSLA.objects.filter(tenant_id=tenant, ticket_id=ticket.id).first()
    if existing:
        return existing
    event = accepted_event(tenant, ticket)
    if not event:
        return None
    candidates = [row for row in services(tenant, event.occurred_at, ticket.workflow_id) if row.enabled]
    history = FlowHistory.objects.filter(tenant_id=tenant, id=event.history_id).first()
    submitted = history.ticket_data if history else {}
    start = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id, type='start').first()
    permissions = (start.props or {}).get('field_permissions', {}) if start else {}
    from service.ticket.ticket_search import controlled_keys
    controlled = controlled_keys(tenant, ticket.workflow_version_id)
    definitions = {field.component_key: field for field in Component.objects.filter(
        tenant_id=tenant, version_id=ticket.workflow_version_id, type__in=FIELD_TYPES)
        if permissions.get(field.component_key) in ('required', 'optional') and field.component_key not in controlled}
    fields = {key: submitted.get(key) for key in definitions}
    invalid = False
    for row in candidates:
        for group in row.conditions:
            for rule in group.get('conditions', []):
                field = definitions.get(prop(rule, 'field_name'))
                kind = 'text' if field and field.type == 'title' else 'checkbox' if field and field.type == 'select' and (field.props or {}).get('multiple') else field.type if field else None
                if not field or kind != prop(rule, 'field_type'):
                    invalid = True
    matches = [row for row in candidates if row.conditions and evaluate_groups(row.conditions, fields, {})[0]]
    if not matches:
        matches = [row for row in candidates if not row.conditions]
    selected = matches[0] if len(matches) == 1 and not invalid else None
    state = 'configuration_error' if invalid else 'bound' if selected else 'conflict' if len(matches) > 1 else 'unconfigured'
    snapshot = service_dict(selected) if selected else {}
    # Snapshot values are JSON data; identifiers and timestamps need portable serialization.
    import json
    from django.core.serializers.json import DjangoJSONEncoder
    snapshot = json.loads(json.dumps(snapshot, cls=DjangoJSONEncoder))
    return TicketSLA.objects.create(tenant_id=tenant, ticket_id=ticket.id, workflow_id=ticket.workflow_id,
        accepted_at=event.occurred_at, service_id=selected.id if selected else None, snapshot=snapshot, binding=state,
        error='目录条件字段与此工作流版本不兼容，请管理员检查配置' if invalid else '多个目录条件同时命中，请管理员检查配置' if state == 'conflict' else '提交时没有适用的SLA服务目录，未按达标处理' if state == 'unconfigured' else '')


def valid_response(event):
    try:
        uuid.UUID(event.operator)
    except (TypeError, ValueError, AttributeError):
        return False
    effective = event.action in ('agree', 'reject', 'accept', 'consult_submit') or (event.target_id and event.action not in ('create', 'force_close', 'force_alter_node', 'force_forward', 'withdraw'))
    return bool(effective and event.history_id and FlowHistory.objects.filter(id=event.history_id, tenant_id=event.tenant_id, processor_type='user').exists())


def refresh_ticket(tenant, ticket_id, now=None):
    now = now or timezone.now()
    ticket = Record.objects.filter(tenant_id=tenant, id=ticket_id).first()
    if not ticket:
        return
    sla = bind_service(tenant, ticket)
    if not sla:
        return
    visits = list(TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket.id).order_by('entered_at'))
    terminal = ticket.act_state in TERMINAL
    incomplete = any(visit.quality == 'observed' for visit in visits) or (terminal and any(not visit.left_at for visit in visits))
    if terminal and ticket.act_state == 'finished' and not visits:
        ends = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id, type='end').values('id')
        incomplete = not TicketTimingEvent.objects.filter(tenant_id=tenant, ticket_id=ticket.id, target_id__in=ends).exists()
    closed = max((visit.left_at for visit in visits if visit.left_at), default=None) if terminal else None
    if terminal and not closed:
        closed = TicketTimingEvent.objects.filter(tenant_id=tenant, ticket_id=ticket.id).exclude(
            action__in=['comment', 'add_comment', 'suspend', 'resume']).order_by('-occurred_at').values_list('occurred_at', flat=True).first()
    sla.closed_at, sla.outcome, sla.calculated_at = closed, ticket.act_state if terminal else '', now
    if sla.binding != 'bound':
        sla.save(update_fields=['closed_at', 'outcome', 'calculated_at'])
        return
    policy, end = sla.snapshot['policy'], closed or now
    holds = list(TicketHold.objects.filter(tenant_id=tenant, ticket_id=ticket.id))
    whole = union((hold.started_at, min(hold.ended_at or end, end)) for hold in holds if hold.scope == 'ticket')
    rows = []
    for target in sla.snapshot['targets']:
        scope, category = target['scope'], target.get('category', '')
        name = '整体办结SLA' if scope == 'overall' else '首次有效响应' if scope == 'response' else target.get('name') or category
        key = scope if scope != 'stage' else 'stage:'+category
        ongoing, unanswered = not terminal, False
        if scope in ('overall', 'response'):
            metric_end = end
            if scope == 'response':
                automatic = [node.id for node in WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id)
                    if node.type not in ('normal', 'common') or (node.props or {}).get('assignee_type') in ('childticket', 'hook', 'timer', 'none')]
                events = TicketTimingEvent.objects.filter(tenant_id=tenant, ticket_id=ticket.id, occurred_at__gte=sla.accepted_at).exclude(source_id__in=automatic).order_by('occurred_at')
                response = next((event for event in events if valid_response(event)), None)
                metric_end = response.occurred_at if response else end
                ongoing, unanswered = response is None and not terminal, response is None and terminal
            intervals = subtract([(sla.accepted_at, metric_end)], whole)
            held = ongoing and any(hold.scope == 'ticket' and not hold.ended_at for hold in holds)
        else:
            relevant = [visit for visit in visits if visit.category == category and visit.node_type not in ('start', 'end')]
            if not relevant:
                continue
            intervals = []
            for visit in relevant:
                exclusions = whole + [(hold.started_at, min(hold.ended_at or end, end)) for hold in holds if hold.visit_id == visit.id]
                intervals += subtract([(visit.entered_at, min(visit.left_at or end, end))], exclusions)
            intervals = union(intervals)
            open_visits = [visit for visit in relevant if not visit.left_at]
            ongoing = bool(open_visits) and not terminal
            held = ongoing and all(any(not hold.ended_at and (hold.scope == 'ticket' or hold.visit_id == visit.id) for hold in holds) for visit in open_visits)
        consumed = service_seconds(intervals, policy)
        limit = target['seconds']
        state = 'overdue' if consumed > limit else 'held' if held else 'risk' if ongoing and consumed >= limit*sla.snapshot['warning_percent']/100 else 'on_track' if ongoing else 'unanswered' if unanswered else 'met'
        if terminal and ticket.act_state != 'finished':
            state = 'abnormal'
        elif incomplete:
            state = 'data_incomplete'
        remaining = limit-consumed
        due, budget = None, limit
        for lower, upper in union(intervals):
            used = service_seconds([(lower, upper)], policy)
            if used >= budget:
                due = add_service_seconds(lower, budget, policy)
                break
            budget -= used
        if due is None and ongoing and not held:
            due = add_service_seconds(now, max(0, remaining), policy)
            if due is None:
                state = 'calendar_unavailable'
        rows.append(dict(key=key, name=name, scope=scope, category=category, target_seconds=limit, consumed_seconds=consumed,
            remaining_seconds=remaining, due_at=due, state=state, calculated_at=now))
    with transaction.atomic():
        sla.error = '节点计时明细不完整，暂不能据此确认SLA达标；请检查业务Worker是否已更新并加载计时采集代码。' if incomplete else ''
        sla.save(update_fields=['closed_at', 'outcome', 'calculated_at', 'error'])
        for row in rows:
            TicketSLAMetric.objects.update_or_create(tenant_id=tenant, sla=sla, key=row['key'], defaults=row)


def refresh_tenant(tenant):
    """A bounded independent Celery batch; never runs on the approval request path."""
    now, token = timezone.now(), uuid.uuid4()
    with transaction.atomic():
        SLARefreshLease.objects.get_or_create(tenant_id=tenant)
        lease = SLARefreshLease.objects.select_for_update().get(tenant_id=tenant)
        if lease.expires_at and lease.expires_at > now:
            return {'skipped': True}
        lease.token, lease.expires_at = token, now+timedelta(minutes=5)
        lease.save()
    count, failed = 0, 0
    try:
        events = list(TicketTimingEvent.objects.filter(tenant_id=tenant, sla_processed_at__isnull=True).order_by('occurred_at')[:300])
        tickets = list(dict.fromkeys(event.ticket_id for event in events))[:100]
        tickets += list(TicketSLA.objects.filter(tenant_id=tenant, binding='bound', closed_at__isnull=True).exclude(ticket_id__in=tickets)
            .order_by(F('calculated_at').asc(nulls_first=True)).values_list('ticket_id', flat=True)[:max(0, 100-len(tickets))])
        for ticket_id in tickets:
            try:
                refresh_ticket(tenant, ticket_id, now)
                TicketTimingEvent.objects.filter(id__in=[event.id for event in events if event.ticket_id == ticket_id]).update(sla_processed_at=now)
                count += 1
            except Exception:
                failed += 1
                logging.getLogger('django').exception('SLA refresh failed for ticket %s', ticket_id)
                TicketSLA.objects.filter(tenant_id=tenant, ticket_id=ticket_id).update(error='SLA计算失败，请检查服务日历与后台日志')
        return {'tickets': count, 'failed': failed, 'calculated_at': now.isoformat()}
    finally:
        SLARefreshLease.objects.filter(tenant_id=tenant, token=token).update(expires_at=timezone.now())


def node_hold_permissions(tenant, ticket, node_id):
    from apps.workflow.models import Node as WorkflowNode
    props = WorkflowNode.objects.filter(tenant_id=tenant, version_id=ticket.workflow_version_id,
        id=node_id, type__in=['normal', 'common']).values_list('props', flat=True).first() or {}
    allowed = props.get('allow_hold') is True
    return {'allowed': allowed, 'whole': allowed and props.get('allow_whole_hold') is True}


@transaction.atomic
def change_hold(tenant, user, ticket_id, data):
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    from service.ticket.ticket_search import own_nodes
    ticket = Record.objects.select_for_update().get(tenant_id=tenant, id=ticket_id)
    if ticket.act_state in TERMINAL:
        raise CustomCommonException('已结束工单不能挂起或恢复')
    visit = TicketNodeVisit.objects.select_for_update().filter(tenant_id=tenant, ticket_id=ticket.id, id=data.get('visit_id'), left_at__isnull=True).first()
    if not visit or visit.node_type not in ('normal', 'common'):
        raise CustomCommonException('当前节点已变化或不允许挂起，请刷新')
    if not own_nodes(tenant, user).filter(ticket_id=ticket.id, node_id=visit.node_id).exists() and not tickets.ticket_admin_permission_check(tenant, ticket.id, str(user)):
        raise CustomCommonException('只有当前处理人或有工单干预权限的管理员可以操作挂起')
    sla = TicketSLA.objects.filter(tenant_id=tenant, ticket_id=ticket.id, binding='bound').first()
    if not sla:
        raise CustomCommonException('当前工单尚无有效SLA目录，请等待后台匹配或检查目录配置')
    now = timezone.now()
    if data.get('operation') == 'suspend':
        permissions = node_hold_permissions(tenant, ticket, visit.node_id)
        if not permissions['allowed']:
            raise CustomCommonException('工作流节点未开启挂起权限')
        if TicketHold.objects.filter(visit=visit, ended_at__isnull=True).exists():
            raise CustomCommonException('节点已经挂起，请勿重复操作')
        if data.get('reason') not in sla.snapshot.get('pause_reasons', []):
            raise CustomCommonException('请选择服务标准配置的挂起原因')
        scope = data.get('scope', 'branch')
        if scope not in ('branch', 'ticket') or (scope == 'ticket' and not permissions['whole']):
            raise CustomCommonException('工作流节点不允许整单挂起')
        note = data.get('note', '')
        if not isinstance(note, str) or len(note) > 1000:
            raise CustomCommonException('挂起说明最多1000字')
        from django.utils.dateparse import parse_datetime
        expected = parse_datetime(data['expected_resume_at']) if data.get('expected_resume_at') else None
        if data.get('expected_resume_at') and (not expected or timezone.is_naive(expected) or expected <= now):
            raise CustomCommonException('预计恢复时间须为包含时区的未来时间')
        hold = TicketHold.objects.create(tenant_id=tenant, ticket_id=ticket.id, visit=visit, scope=scope,
            reason=data['reason'], note=note, started_at=now, expected_resume_at=expected, started_by=user)
        comment = f'挂起：{hold.reason}；范围：' + ('整单' if scope == 'ticket' else '当前节点') + (f'；说明：{note}' if note else '')
    elif data.get('operation') == 'resume':
        hold = TicketHold.objects.select_for_update().filter(visit=visit, ended_at__isnull=True).first()
        if not hold:
            raise CustomCommonException('节点没有正在进行的挂起记录')
        hold.ended_at, hold.ended_by = now, user
        hold.save(update_fields=['ended_at', 'ended_by'])
        comment = '恢复处理：结束挂起，继续累计有效时间'
    else:
        raise CustomCommonException('操作无效')
    visit.dirty = True
    visit.save(update_fields=['dirty', 'updated_at'])
    FlowHistory.objects.create(tenant_id=tenant, ticket=ticket, node_id=visit.node_id, creator_id=user,
        processor_type='user', processor=str(user), action_type=data['operation'], comment=comment)
    if data['operation'] == 'resume':
        from service.ticket.child_tickets import schedule
        transaction.on_commit(lambda: schedule(tenant, ticket.id))
    return hold


def require_resumed(tenant, ticket, action, node_id=None):
    if action in ('add_comment', 'force_close', 'force_alter_node', 'force_forward'):
        return
    holds = TicketHold.objects.filter(tenant_id=tenant, ticket_id=ticket, ended_at__isnull=True)
    if node_id:
        holds = holds.filter(Q(visit__node_id=node_id) | Q(scope='ticket'))
    if holds.exists():
        raise CustomCommonException('工单节点正在挂起，请先恢复处理后再流转')
