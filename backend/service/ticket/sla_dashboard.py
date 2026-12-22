"""Read-only SLA workbench; never calculates metrics in a request."""
from datetime import timedelta, datetime, time
from zoneinfo import ZoneInfo
from django.db.models import Count, Q, Min, Max
from django.utils import timezone
from apps.account.models import User, Dept, UserDept
from apps.ticket.models import Record, User as TicketUser
from apps.workflow.models import BasicInfo
from service.ticket.sla_catalog import services
from apps.ticket.sla_models import TicketSLA, TicketSLAMetric, TicketHold
from apps.ticket.timing_models import TicketAssignmentSpan
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException

TERMINAL = ['finished', 'closed', 'force_closed']


def dashboard(tenant, user, app_name, params):
    from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
    days = int(params.get('days', 30))
    if days not in (7, 30, 90):
        raise CustomCommonException('统计范围支持近7、30或90天')
    scope = params.get('scope', 'personal')
    if scope not in ('personal', 'department'):
        raise CustomCommonException('看板范围无效')
    actor = User.objects.get(tenant_id=tenant, id=user)
    from service.workflow.workflow_permission_service import workflow_permission_service_ins as workflow_permissions
    managed = workflow_permissions.permission_grants(tenant, user, 'admin') | workflow_permissions.permission_grants(tenant, user, 'dispatcher')
    global_diagnostics = actor.type == 'admin' or has_permission(tenant, user, 'sla_diagnostics') or has_permission(tenant, user, 'setting_sla')
    diagnostics_available = global_diagnostics or managed.exists()
    kind = params.get('kind', 'overdue')
    if kind in ('missing', 'abnormal') and not diagnostics_available:
        raise CustomCommonException('没有SLA管理检查权限')
    departments = list(Dept.objects.filter(tenant_id=tenant, leader_id=user).values('id', 'name'))
    can_department = bool(departments) or actor.type == 'admin'
    department_available = can_department and (actor.type == 'admin' or has_permission(tenant, user, 'ticket_all') or has_permission(tenant, user, 'ticket_view'))
    if scope == 'department' and not department_available:
        raise CustomCommonException('需要部门负责人身份及工单查看权限')
    now = timezone.now()
    today = datetime.combine(now.astimezone(ZoneInfo('Asia/Shanghai')).date(), time(), ZoneInfo('Asia/Shanghai'))
    since = today-timedelta(days=days-1)
    if scope == 'personal':
        visible = tickets.get_ticket_list(tenant_id=tenant, user_id=user, app_name=app_name, category='relation', return_queryset=True)
        pending_ids = TicketUser.objects.filter(tenant_id=tenant, user_id=user, as_assignee=True).values('ticket_id')
        handled_ids = TicketAssignmentSpan.objects.filter(tenant_id=tenant, user_id=user).values('visit__ticket_id')
    else:
        category = 'all' if actor.type == 'admin' or has_permission(tenant, user, 'ticket_all') else 'view'
        visible = tickets.get_ticket_list(tenant_id=tenant, user_id=user, app_name=app_name, category=category, return_queryset=True)
        dept_id = params.get('department')
        allowed = Dept.objects.filter(tenant_id=tenant)
        if actor.type != 'admin':
            allowed = allowed.filter(leader_id=user)
        if dept_id:
            allowed = allowed.filter(id=dept_id)
            if not allowed.exists():
                raise CustomCommonException('无权查看该部门')
        members = UserDept.objects.filter(tenant_id=tenant, dept_id__in=allowed.values('id')).values('user_id')
        pending_ids = TicketUser.objects.filter(tenant_id=tenant, user_id__in=members, as_assignee=True).values('ticket_id')
        handled_ids = TicketAssignmentSpan.objects.filter(tenant_id=tenant, user_id__in=members).values('visit__ticket_id')
        if actor.type == 'admin':
            departments = list(Dept.objects.filter(tenant_id=tenant).values('id', 'name'))
    pending = visible.filter(id__in=pending_ids).exclude(act_state__in=TERMINAL)
    active = pending.exclude(act_state='in_draft')
    slas = TicketSLA.objects.filter(tenant_id=tenant, ticket_id__in=active.values('id'))
    metrics = TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=slas.values('ticket_id'))
    overdue_ids = metrics.filter(state='overdue').values('sla_id')
    risk_ids = metrics.filter(state='risk').values('sla_id')
    held_ids = TicketHold.objects.filter(tenant_id=tenant, ended_at__isnull=True).values('ticket_id')
    app_flows = workflow_permissions.get_workflow_id_list_by_permission('api', 'app', app_name)
    managed_versions = None if global_diagnostics else managed.values('version_id')
    diagnostic_tickets = Record.objects.filter(tenant_id=tenant, workflow_id__in=app_flows).exclude(act_state__in=TERMINAL+['in_draft'])
    definitions = BasicInfo.objects.filter(tenant_id=tenant, workflow_id__in=app_flows, version__type='default')
    if managed_versions is not None:
        diagnostic_tickets = diagnostic_tickets.filter(workflow_version_id__in=managed_versions)
        definitions = definitions.filter(version_id__in=managed_versions)
    configured_flows = [row.workflow_id for row in services(tenant, at=now) if row.enabled]
    missing_workflows = definitions.exclude(workflow_id__in=configured_flows).order_by('name', 'workflow_id')
    diagnostic_slas = TicketSLA.objects.filter(tenant_id=tenant, ticket_id__in=diagnostic_tickets.values('id'))
    abnormal = diagnostic_tickets.filter(id__in=diagnostic_slas.filter(Q(error__gt='') | ~Q(binding='bound')).values('ticket_id')) | diagnostic_tickets.filter(id__in=TicketSLAMetric.objects.filter(tenant_id=tenant).exclude(state__in=['met','on_track','risk','overdue','held']).values('sla_id'))
    closed = TicketSLA.objects.filter(tenant_id=tenant, ticket_id__in=visible.filter(id__in=handled_ids).values('id'), closed_at__gte=since, closed_at__lte=now)
    completed = closed.filter(outcome='finished')
    overall = TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=completed.values('ticket_id'), scope='overall')
    met = overall.filter(state='met').count()
    evaluated = overall.filter(state__in=['met','overdue']).count()
    stages = list(TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=completed.values('ticket_id'), scope='stage')
        .values('category', 'name').annotate(total=Count('id'), met=Count('id', filter=Q(state='met')), overdue=Count('id', filter=Q(state='overdue'))).order_by('category'))
    counts = {'pending':pending.count(), 'today_pending':pending.filter(created_at__gte=today).count(),
        'risk':active.filter(id__in=risk_ids).exclude(id__in=overdue_ids).count(), 'overdue':active.filter(id__in=overdue_ids).count(),
        'held':active.filter(id__in=held_ids).count(), **({'missing':missing_workflows.count(), 'abnormal':abnormal.distinct().count()} if diagnostics_available else {}),
        'completed':completed.count(), 'evaluated':evaluated, 'unassessed':completed.count()-evaluated, 'met':met, 'excluded':closed.exclude(outcome='finished').count(),
        'rate':round(met/evaluated*100, 1) if evaluated else None}
    kind = params.get('kind', 'overdue')
    choices = {'pending':pending, 'risk':active.filter(id__in=risk_ids).exclude(id__in=overdue_ids),
        'overdue':active.filter(id__in=overdue_ids), 'held':active.filter(id__in=held_ids), 'missing':pending.none(), 'abnormal':abnormal, 'stage':visible.filter(id__in=TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=completed.values('ticket_id'), scope='stage', category=params.get('category', '')).values('sla_id'))}
    if kind not in choices:
        raise CustomCommonException('明细指标无效')
    page = max(1, int(params.get('page', 1)))
    chosen = choices[kind].distinct().order_by('created_at', 'id')
    items = list(chosen.values('id','sn','title','created_at','act_state')[(page-1)*20:page*20])
    ids = [item['id'] for item in items]
    detail_metrics = TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=ids)
    detail_metrics = detail_metrics.filter(scope='stage', category=params.get('category', '')) if kind == 'stage' else detail_metrics.filter(scope='overall')
    clocks = {}
    weights = {'overdue': 5, 'risk': 4, 'data_incomplete': 3, 'calendar_unavailable': 3, 'held': 2, 'on_track': 1, 'met': 0}
    if kind in ('risk', 'overdue'):
        detail_metrics = TicketSLAMetric.objects.filter(tenant_id=tenant, sla_id__in=ids, state=kind)
    for row in detail_metrics.values('sla_id','name','state','due_at','remaining_seconds'):
        previous = clocks.get(row['sla_id'])
        if previous is None or weights.get(row['state'], 3) > weights.get(previous['state'], 3):
            clocks[row['sla_id']] = row
    for item in items:
        item['sla'] = clocks.get(item['id'])
    freshness = slas.aggregate(oldest=Min('calculated_at'), newest=Max('calculated_at'))
    total = chosen.count()
    if kind == 'missing':
        total = missing_workflows.count()
        items = list(missing_workflows.values('workflow_id', 'name', 'version_id')[(page-1)*20:page*20])
    return {'analysis_available':has_permission(tenant,user,'sla_analysis'), 'diagnostics_available':diagnostics_available, 'can_configure_sla':has_permission(tenant, user, 'setting_sla'), 'item_type':'workflow' if kind == 'missing' else 'ticket', 'counts':counts, 'stages':stages, 'items':items, 'total':total, 'page':page,
        'scope':scope, 'days':days, 'since':since, 'as_of':now, 'freshness':freshness,
        'department_available':department_available, 'departments':departments}
