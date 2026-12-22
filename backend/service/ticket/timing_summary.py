import hashlib
import json
import uuid
from datetime import datetime, time, timedelta
from zoneinfo import ZoneInfo
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from apps.ticket.timing_models import TicketNodeVisit, TicketVisitMetric, TicketDailyMetric, TimingJob
from service.ticket.timing_rules import business_seconds


def log_line(report, level, message, at=None):
    report.setdefault('logs', []).append({'at': (at or timezone.now()).isoformat(), 'level': level, 'message': message})


def queued_report(token, now):
    report = {'task_id': token, 'state': 'queued', 'queued_at': now.isoformat(), 'started_at': None,
        'finished_at': None, 'collected': 0, 'succeeded': 0, 'failed': 0, 'pending': 0,
        'visits': 0, 'days': 0, 'days_completed': 0, 'days_failed': 0, 'daily_rows': 0,
        'report_timezone': 'Asia/Shanghai', 'logs': []}
    log_line(report, 'INFO', '统计任务已入队，等待后台执行。', now)
    return report


def fail_report(tenant, token, report, message, stage):
    finished = timezone.now()
    report.update(state='failed', finished_at=finished.isoformat(), failure_stage=stage)
    if report.get('started_at'):
        report['duration_seconds'] = max(0, (finished-datetime.fromisoformat(report['started_at'])).total_seconds())
    log_line(report, 'ERROR', message, finished)
    log_line(report, 'ERROR', f"任务失败；采集 {report.get('collected', 0)} 条，明细成功 {report.get('succeeded', 0)} 条，明细失败 {report.get('failed', 0)} 条，待处理 {report.get('pending', 0)} 条；日报失败 {report.get('days_failed', 0)} 天。", finished)
    TimingJob.objects.filter(tenant_id=tenant, task_id=token, state__in=['queued', 'running']).update(state='failed', finished_at=finished, error=message, result=report)


def expire_stale_jobs():
    stale = TimingJob.objects.filter(state__in=['queued', 'running'], started_at__lt=timezone.now()-timedelta(minutes=40))
    for job in stale.iterator():
        report = job.result if job.result.get('task_id') == job.task_id else queued_report(job.task_id, job.started_at)
        fail_report(job.tenant_id, job.task_id, report, '任务超时或进程退出，未能确认本次完成结果；可重新调度。', 'timeout')


def effective_policy(visit, latest_rules):
    if latest_rules:
        from service.ticket.timing_rules import latest
        rule = latest(visit.tenant_id, 'policy', visit.policy.get('code', '24x7'))
        if rule:
            return {'code': rule.code, 'revision': rule.revision, 'name': rule.name, 'data': rule.data}
    return visit.policy


def day_bounds(day):
    zone = ZoneInfo('Asia/Shanghai')
    return datetime.combine(day, time(), zone), datetime.combine(day + timedelta(days=1), time(), zone)


def calculate_visit(visit, now, policy=None):
    end = visit.left_at or now
    raw = max(0, (end - visit.entered_at).total_seconds())
    from service.ticket.service_time import visit_time
    effective, held, service = visit_time(visit, visit.entered_at, end, policy or visit.policy)
    TicketVisitMetric.objects.update_or_create(visit=visit, defaults={'tenant_id': visit.tenant_id,
        'raw_seconds': raw, 'service_seconds': service, 'excluded_seconds': max(0, raw-service),
        'active_fill_seconds': visit.context.get('active_seconds', 0) if visit.category == 'application' else 0,
        'held_seconds': held, 'effective_seconds': effective,
        'calculated_at': now, 'final': visit.left_at is not None, 'policy': policy or visit.policy})


def summarize_day(tenant, day, now, latest_rules=False):
    lower, upper = day_bounds(day)
    visits = TicketNodeVisit.objects.filter(tenant_id=tenant, entered_at__lt=upper).filter(Q(left_at__gte=lower) | Q(left_at__isnull=True))
    buckets = {}
    for visit in visits.iterator(chunk_size=500):
        policy = effective_policy(visit, latest_rules)
        dimensions = {'workflow_id': str(visit.workflow_id), 'version_id': str(visit.version_id), 'workflow_name': visit.workflow_name,
            'node_id': str(visit.node_id), 'node_name': visit.node_name, 'node_type': visit.node_type, 'category': visit.category, 'category_name': visit.category_name,
            'policy_code': policy.get('code'), 'policy_revision': policy.get('revision'),
            'quality': visit.quality, 'exit_reason': visit.exit_reason if visit.left_at and lower <= visit.left_at < upper else 'ongoing'}
        bucket = hashlib.sha256(json.dumps(dimensions, sort_keys=True).encode()).hexdigest()
        row = buckets.setdefault(bucket, dict(dimensions=dimensions, entered=0, departed=0, repeated=0, backlog=0,
            raw_seconds=0, service_seconds=0, completed_raw_seconds=0, completed_service_seconds=0, active_fill_seconds=0, held_seconds=0, effective_seconds=0))
        end = min(visit.left_at or now, upper, now)
        begin = max(lower, visit.entered_at)
        row['raw_seconds'] += max(0, (end-begin).total_seconds())
        from service.ticket.service_time import visit_time
        effective, held, service = visit_time(visit, begin, end, policy)
        row['service_seconds'] += service
        row['held_seconds'] += held
        row['effective_seconds'] += effective
        if lower <= visit.entered_at < upper:
            row['entered'] += 1
            row['repeated'] += visit.ordinal > 1
        if visit.left_at and lower <= visit.left_at < upper:
            row['departed'] += 1
            if visit.category == 'application':
                row['active_fill_seconds'] += visit.context.get('active_seconds', 0)
            row['completed_raw_seconds'] += visit.raw_seconds or 0
            row['completed_service_seconds'] += visit_time(visit, visit.entered_at, visit.left_at, policy)[2]
        elif visit.entered_at < min(upper, now) and (not visit.left_at or visit.left_at >= upper):
            row['backlog'] += 1
    # One tenant job owns summary writes; the swap is atomic for BI readers.
    with transaction.atomic():
        TicketDailyMetric.objects.filter(tenant_id=tenant, day=day).delete()
        TicketDailyMetric.objects.bulk_create([TicketDailyMetric(tenant_id=tenant, day=day, bucket=key,
            calculated_at=now, **values) for key, values in buckets.items()], batch_size=500)
    return len(buckets)


def run_summary(tenant, token):
    job = TimingJob.objects.filter(tenant_id=tenant, task_id=token, state='queued').first()
    if not job:
        return {'skipped': True}
    if not TimingJob.objects.filter(tenant_id=tenant, task_id=token, state='queued').update(state='running', started_at=timezone.now()):
        return {'skipped': True}
    now = timezone.now()
    report = job.result if job.result.get('task_id') == token else queued_report(token, job.started_at or now)
    report.update(state='running', started_at=now.isoformat())
    log_line(report, 'INFO', '开始执行统计，使用' + ('最新服务方案与日历。' if job.use_latest_rules else '原始服务方案与日历快照。'), now)
    today = now.astimezone(ZoneInfo('Asia/Shanghai')).date()
    days = {today, today - timedelta(days=1)}
    count = 0
    completed = []
    stage = 'collection'
    current_day = None
    try:
        candidates = TicketNodeVisit.objects.filter(tenant_id=tenant).filter(Q(dirty=True) | Q(left_at__isnull=True))
        report['pending'] = candidates.count()
        log_line(report, 'INFO', f"发现待统计节点计时明细 {report['pending']} 条。")
        TimingJob.objects.filter(tenant_id=tenant, task_id=token).update(result=report)
        for visit in candidates.iterator(chunk_size=250):
            stage = 'visit'
            report['collected'] += 1
            report['pending'] = max(0, report['pending']-1)
            calculate_visit(visit, now, effective_policy(visit, job.use_latest_rules))
            day = visit.entered_at.astimezone(ZoneInfo('Asia/Shanghai')).date()
            last = (visit.left_at or now).astimezone(ZoneInfo('Asia/Shanghai')).date()
            while day <= last:
                days.add(day)
                day += timedelta(days=1)
            # A concurrent close must remain dirty for the next run.
            completed.append((visit.pk, visit.left_at, visit.updated_at))
            count += 1
            report['succeeded'] += 1
            if count % 250 == 0:
                report['visits'] = count
                TimingJob.objects.filter(tenant_id=tenant, task_id=token).update(result=report)
        report.update(visits=count, days=len(days))
        log_line(report, 'SUCCESS', f"明细计算完成：采集 {report['collected']} 条，成功 {count} 条，失败 0 条。")
        log_line(report, 'INFO', f'开始生成日报，覆盖 {len(days)} 天。')
        TimingJob.objects.filter(tenant_id=tenant, task_id=token).update(result=report)
        total = 0
        for day in sorted(days):
            stage, current_day = 'daily', day
            total += summarize_day(tenant, day, now, job.use_latest_rules)
            report['days_completed'] += 1
            report['daily_rows'] = total
            if report['days_completed'] % 25 == 0:
                TimingJob.objects.filter(tenant_id=tenant, task_id=token).update(result=report)
        stage = 'finalize'
        for pk, left_at, updated_at in completed:
            TicketNodeVisit.objects.filter(pk=pk, left_at=left_at, updated_at=updated_at).update(dirty=False)
        finished = timezone.now()
        report.update(state='success', finished_at=finished.isoformat(), duration_seconds=max(0, (finished-now).total_seconds()))
        log_line(report, 'SUCCESS', f'日报生成完成：成功 {report["days_completed"]} 天，失败 0 天，生成 {total} 条汇总行。', finished)
        log_line(report, 'SUCCESS', f'任务执行成功，耗时 {report["duration_seconds"]:.2f} 秒。' + ('当前没有待统计的节点明细，属于正常结果。' if count == 0 else ''), finished)
        TimingJob.objects.filter(tenant_id=tenant, task_id=token).update(state='success', finished_at=finished, error='', result=report)
        return report
    except Exception:
        report['visits'] = count
        if stage == 'visit':
            report['failed'] += 1
            message = f'节点计时明细计算失败（记录 {visit.id}），请检查服务日历配置及后台任务日志。'
        elif stage == 'daily':
            report['days_failed'] += 1
            message = f'日期 {current_day.isoformat()} 的日报汇总失败，请查看后台任务日志后重试。'
        else:
            message = '统计任务在采集或保存结果时失败，请查看后台任务日志后重试。'
        fail_report(tenant, token, report, message, stage)
        raise


@transaction.atomic
def enqueue(tenant, manual=False):
    from tasks import ticket_timing_summary
    job, _ = TimingJob.objects.get_or_create(tenant_id=tenant)
    job = TimingJob.objects.select_for_update().get(tenant_id=tenant)
    now = timezone.now()
    if job.state in ('queued', 'running'):
        return False
    if not manual and (not job.enabled or (job.next_run_at and job.next_run_at > now)):
        return False
    token = str(uuid.uuid4())
    job.state, job.task_id, job.error = 'queued', token, ''
    job.started_at, job.finished_at = now, None
    job.result = queued_report(token, now)
    job.next_run_at = now + timedelta(minutes=job.interval_minutes)
    job.save()
    def dispatch():
        try:
            ticket_timing_summary.apply_async(args=[str(tenant), token], task_id=token, queue='loonflow_statistics')
        except Exception:
            fail_report(tenant, token, job.result, '任务入队失败，请检查后台统计服务连接。', 'dispatch')
            raise
    transaction.on_commit(dispatch)
    return True
