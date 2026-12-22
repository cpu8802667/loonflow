import json
from datetime import date, timedelta
from uuid import UUID
from django.core.exceptions import ValidationError, ObjectDoesNotExist
from django.db import transaction
from django.utils import timezone
from apps.loon_base_view import BaseView
from apps.ticket.models import Record
from apps.ticket.timing_models import TimingJob, TicketNodeVisit, TicketDailyMetric, TicketFillSession, TicketTimingEvent
from apps.workflow.models import Version
from service.format_response import api_response
from service.exception.custom_common_exception import CustomCommonException
from service.permission.menu_permission import has_permission
from service.ticket.timing_rules import catalog, save_rule


def require(request, key):
    if not has_permission(request.META['HTTP_TENANTID'], request.META['HTTP_USERID'], key):
        raise CustomCommonException('没有此计时管理或报表权限')


class TimingSettingsView(BaseView):
    def get(self, request):
        try:
            tenant = request.META['HTTP_TENANTID']
            runtime_only = request.GET.get('runtime_only') in ('1', 'true')
            if runtime_only:
                require(request, 'setting_statistics')
            rules = [] if runtime_only else catalog(tenant)
            for rule in rules:
                if rule['kind'] == 'policy':
                    rule['data'] = {**rule['data'], 'exceptions': [{'date': day, 'slots': slots}
                        for day, slots in rule['data'].get('exceptions', {}).items()]}
            result = {'rules': rules}
            if has_permission(tenant, request.META['HTTP_USERID'], 'setting_statistics'):
                job, _ = TimingJob.objects.get_or_create(tenant_id=tenant)
                result['job'] = {field: getattr(job, field) for field in ['enabled', 'interval_minutes', 'use_latest_rules', 'state', 'task_id', 'next_run_at', 'started_at', 'finished_at', 'error', 'result']}
            return api_response(0, '', result)
        except (CustomCommonException, ValidationError, ValueError) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request):
        try:
            require(request, 'setting_statistics')
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            data = json.loads(request.body)
            operation = data.get('operation', 'rule')
            if operation == 'rule':
                if data.get('kind') == 'policy':
                    payload = data.get('data', {})
                    exceptions = payload.get('exceptions', [])
                    if isinstance(exceptions, list):
                        if len(exceptions) > 2000 or any(not isinstance(row, dict) or not isinstance(row.get('date'), str) for row in exceptions):
                            raise CustomCommonException('日期例外格式无效')
                        if len({row['date'] for row in exceptions}) != len(exceptions):
                            raise CustomCommonException('日期例外不能重复')
                        data['data'] = {**payload, 'exceptions': {row['date']: row.get('slots', []) for row in exceptions}}
                save_rule(tenant, user, data)
            elif operation == 'run':
                from service.ticket.timing_summary import enqueue
                if not enqueue(tenant, manual=True):
                    raise CustomCommonException('汇总任务已在排队或运行中，请勿重复提交')
            elif operation == 'toggle_job':
                if type(data.get('enabled')) is not bool:
                    raise CustomCommonException('任务启用状态无效')
                with transaction.atomic():
                    TimingJob.objects.get_or_create(tenant_id=tenant)
                    job = TimingJob.objects.select_for_update().get(tenant_id=tenant)
                    job.enabled = data['enabled']
                    if job.enabled:
                        job.next_run_at = timezone.now()
                    job.save(update_fields=['enabled', 'next_run_at'])
            elif operation == 'job':
                interval = data.get('interval_minutes', 60)
                if type(interval) is not int or not 5 <= interval <= 1440:
                    raise CustomCommonException('汇总周期须为5～1440分钟')
                if type(data.get('enabled')) is not bool or type(data.get('use_latest_rules', False)) is not bool:
                    raise CustomCommonException('任务配置无效')
                with transaction.atomic():
                    TimingJob.objects.get_or_create(tenant_id=tenant)
                    job = TimingJob.objects.select_for_update().get(tenant_id=tenant)
                    if job.state in ('queued', 'running'):
                        raise CustomCommonException('请等待当前汇总结束后调整任务')
                    changed = job.use_latest_rules != data.get('use_latest_rules', False)
                    job.enabled, job.interval_minutes = data['enabled'], interval
                    job.use_latest_rules = data.get('use_latest_rules', False)
                    job.next_run_at = timezone.now()
                    job.save()
                    if changed or data.get('recalculate') is True:
                        TicketNodeVisit.objects.filter(tenant_id=tenant).update(dirty=True)
            else:
                raise CustomCommonException('操作无效')
            return api_response(0, '已保存', {})
        except (CustomCommonException, ValidationError, ValueError, TypeError, AttributeError) as exc:
            return api_response(-1, str(exc), {})


class TicketTimingView(BaseView):
    def get(self, request, ticket_id):
        from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
        try:
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            if not tickets.ticket_view_permission_check(tenant, ticket_id, user):
                raise CustomCommonException('没有此工单查看权限')
            visits = TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket_id).order_by('entered_at').values()
            events = TicketTimingEvent.objects.filter(tenant_id=tenant, ticket_id=ticket_id).order_by('occurred_at').values()
            return api_response(0, '', {'visits': list(visits), 'events': list(events)})
        except (CustomCommonException, ValidationError, ValueError, ObjectDoesNotExist) as exc:
            return api_response(-1, str(exc), {})


class TimingReportView(BaseView):
    def get(self, request):
        try:
            require(request, 'ticket_statistics')
            tenant = request.META['HTTP_TENANTID']
            queryset = TicketDailyMetric.objects.filter(tenant_id=tenant)
            start = request.GET.get('start') or (timezone.localdate()-timedelta(days=30)).isoformat()
            end = request.GET.get('end') or timezone.localdate().isoformat()
            if date.fromisoformat(start) > date.fromisoformat(end):
                raise CustomCommonException('开始日期不能晚于结束日期')
            queryset = queryset.filter(day__gte=start, day__lte=end)
            if request.GET.get('workflow_id'):
                queryset = queryset.filter(dimensions__workflow_id=str(UUID(request.GET['workflow_id'])))
            if request.GET.get('category'):
                queryset = queryset.filter(dimensions__category=request.GET['category'])
            from django.core.paginator import Paginator
            queryset = queryset.order_by('-day', 'bucket')
            can_export = has_permission(tenant, request.META['HTTP_USERID'], 'ticket_export')
            if request.GET.get('format') == 'csv':
                if not can_export:
                    raise CustomCommonException('需要工单报表导出权限')
                from apps.ticket.timing_csv import daily_csv
                return daily_csv(queryset)
            paginator = Paginator(queryset, 100)
            selected = paginator.get_page(request.GET.get('page', 1))
            return api_response(0, '', {'items': list(selected.object_list.values()), 'total': paginator.count, 'can_export': can_export, 'start': start, 'end': end,
                'page': selected.number, 'timezone': 'Asia/Shanghai', 'note': '节点时长可并行重叠，不能相加作为整单耗时；申请填写时间单独统计'})
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})


class TicketFillView(BaseView):
    @transaction.atomic
    def post(self, request):
        try:
            data = json.loads(request.body)
            tenant, user = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
            now = timezone.now()
            if not data.get('session_id'):
                version = Version.objects.get(tenant_id=tenant, id=UUID(data['version_id']), workflow_id=UUID(data['workflow_id']))
                from service.workflow.workflow_permission_service import workflow_permission_service_ins
                workflow_permission_service_ins.app_workflow_permission_check(tenant, version.workflow_id, version.id, request.META['HTTP_APPNAME'])
                ticket_id = None
                visit = None
                if data.get('ticket_id'):
                    from service.ticket.timing import can_record_fill
                    ticket = Record.objects.get(tenant_id=tenant, id=UUID(data['ticket_id']), workflow_id=version.workflow_id, workflow_version_id=version.id)
                    if not can_record_fill(ticket, user):
                        raise CustomCommonException('不能记录此申请节点的填写会话')
                    ticket_id = ticket.id
                    visit = TicketNodeVisit.objects.filter(tenant_id=tenant, ticket_id=ticket.id, node_type='start', left_at__isnull=True).first()
                # Resume a recent session for the same saved draft. The client gets a new sequence.
                session = TicketFillSession.objects.select_for_update().filter(tenant_id=tenant, user_id=user, ticket_id=ticket_id,
                    workflow_id=version.workflow_id, version_id=version.id, visit=visit, submitted_at__isnull=True).order_by('-last_seen_at').first() if ticket_id else None
                if not session:
                    session = TicketFillSession.objects.create(tenant_id=tenant, user_id=user, workflow_id=version.workflow_id,
                        version_id=version.id, ticket_id=ticket_id, visit=visit, opened_at=now, last_seen_at=now)
                else:
                    session.last_seen_at = now
                    session.save(update_fields=['last_seen_at'])
            else:
                from apps.account.models import User
                User.objects.select_for_update().get(tenant_id=tenant, id=user)
                session = TicketFillSession.objects.select_for_update().get(id=UUID(data['session_id']), tenant_id=tenant, user_id=user)
                sequence = data.get('sequence')
                if type(sequence) is not int or sequence < 1:
                    raise CustomCommonException('填写心跳序号无效')
                if not session.submitted_at and sequence > session.sequence:
                    gap = max(0, (now-session.last_seen_at).total_seconds())
                    # A delayed heartbeat is incomplete data, never hours of assumed activity.
                    if data.get('active') is True and gap <= 45:
                        from django.db.models import Max
                        other = TicketFillSession.objects.filter(tenant_id=tenant, user_id=user).exclude(pk=session.pk).aggregate(value=Max('last_credited_at'))['value']
                        lower = max(session.last_seen_at, other) if other else session.last_seen_at
                        session.active_seconds += min(30, max(0, (now-lower).total_seconds()))
                        session.last_credited_at = now
                    elif gap > 45:
                        session.quality = 'incomplete'
                    session.sequence, session.last_seen_at = sequence, now
                    session.save()
            return api_response(0, '', {'session_id': str(session.id), 'sequence': session.sequence})
        except (CustomCommonException, ValidationError, ObjectDoesNotExist, ValueError, TypeError, KeyError) as exc:
            return api_response(-1, str(exc), {})
