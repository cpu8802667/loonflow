import json
from datetime import datetime, timedelta, timezone as dt_timezone
from unittest.mock import patch
from zoneinfo import ZoneInfo
from django.test import TestCase, SimpleTestCase, RequestFactory
from django.utils import timezone
from django.db import transaction
from apps.account.models import Tenant, User
from apps.ticket.models import Record, Node, FlowHistory
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Node as WorkflowNode
from apps.ticket.timing_models import TicketNodeVisit, TicketAssignmentSpan, TicketTimingEvent, TimingJob, TicketDailyMetric, TicketFillSession
from service.ticket.timing import sync, bind_fill
from service.ticket.timing_rules import business_seconds, DEFAULTS, catalog, save_rule
from service.ticket.timing_summary import run_summary, enqueue
from service.exception.custom_common_exception import CustomCommonException


class BusinessTimeTests(SimpleTestCase):
    def test_lunch_weekend_holiday_and_makeup_day(self):
        policy = {**DEFAULTS[-1][3], 'exceptions': {'2026-12-21': [], '2026-12-20': [['09:00', '12:00']]}}
        zone = ZoneInfo('Asia/Shanghai')
        start, end = datetime(2026, 12, 18, 11, tzinfo=zone), datetime(2026, 12, 22, 10, tzinfo=zone)
        self.assertEqual(business_seconds(start, end, policy), 10*3600)  # Fri 6h + Sun 3h + Tue 1h

    def test_24x7_and_dst_are_real_elapsed_time(self):
        zone = ZoneInfo('America/New_York')
        start, end = datetime(2026, 3, 8, tzinfo=zone), datetime(2026, 3, 9, tzinfo=zone)
        policy = {**DEFAULTS[-2][3], 'timezone': 'America/New_York'}
        self.assertEqual(business_seconds(start, end, policy), 23*3600)


class TicketTimingTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Timing')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='A', email='timing@example.com')
        self.other = User.objects.create(tenant_id=self.tenant.id, name='B', email='timing2@example.com')
        self.flow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.flow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name='资源申请')
        self.start = self.node('开始', 'start', {'timing_policy': '8x5'})
        self.approve = self.node('审批', 'normal', {'timing_category': 'approval'})
        self.deliver = self.node('交付', 'normal', {'timing_category': 'implementation'})
        self.end = self.node('结束', 'end')
        self.ticket = Record.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=self.flow, workflow_version=self.version, title='时长测试', act_state='on_going')
        self.at = timezone.now()-timedelta(hours=3)

    def node(self, name, kind, props=None):
        return WorkflowNode.objects.create(tenant_id=self.tenant.id, workflow=self.flow, version=self.version, name=name, type=kind, props=props or {}, layout={})

    def active(self, nodes, at, reenter=()):
        Node.objects.filter(ticket=self.ticket).delete()
        Node.objects.bulk_create([Node(tenant_id=self.tenant.id, ticket=self.ticket, node=node, is_active=True,
            assignee_type='users', assignee=str(self.user.id), all_assignee_result={}) for node in nodes])
        sync(self.tenant.id, self.ticket.id, at=at, reenter=reenter)

    def test_parallel_reentry_end_and_policy_snapshot(self):
        self.active([self.approve, self.deliver], self.at)
        self.assertEqual(TicketNodeVisit.objects.filter(left_at__isnull=True).count(), 2)
        self.active([self.deliver], self.at+timedelta(hours=1))
        first = TicketNodeVisit.objects.get(node_id=self.approve.id)
        self.assertEqual(first.raw_seconds, 3600)
        self.assertEqual(first.policy['code'], '8x5')
        self.active([self.approve, self.deliver], self.at+timedelta(hours=2))
        self.assertEqual(list(TicketNodeVisit.objects.filter(node_id=self.approve.id).order_by('ordinal').values_list('ordinal', flat=True)), [1, 2])
        self.active([self.end], self.at+timedelta(hours=3))
        self.assertFalse(TicketNodeVisit.objects.filter(left_at__isnull=True).exists())
        self.assertFalse(TicketNodeVisit.objects.filter(node_id=self.end.id).exists())

    def test_same_node_reentry_and_assignment_change_do_not_conflict(self):
        self.active([self.approve], self.at)
        entry = Node.objects.get(ticket=self.ticket)
        entry.assignee = str(self.other.id)
        entry.save()
        self.assertEqual(TicketNodeVisit.objects.count(), 1)
        self.assertEqual(TicketAssignmentSpan.objects.filter(ended_at__isnull=True).get().user_id, self.other.id)
        self.active([self.approve], self.at+timedelta(hours=1), reenter=[self.approve.id])
        self.assertEqual(TicketNodeVisit.objects.count(), 2)

    def test_event_dedup_and_force_close_retains_raw_history(self):
        self.active([self.approve], self.at)
        history = FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.approve,
            action_type='comment', processor_type='user', processor=str(self.user.id))
        history.comment = '修订显示'
        history.save()
        self.assertEqual(TicketTimingEvent.objects.count(), 1)
        self.assertFalse(TicketNodeVisit.objects.get().left_at)
        FlowHistory.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, node=self.approve,
            action_type='force_close', processor_type='user', processor=str(self.user.id))
        self.assertEqual(TicketNodeVisit.objects.get().exit_reason, 'force_closed')

    def test_rule_revision_is_immutable_and_invalid_slots_rejected(self):
        catalog(self.tenant.id)
        from service.ticket.timing_rules import latest
        previous = latest(self.tenant.id, 'policy', '8x5')
        save_rule(self.tenant.id, self.user.id, {'kind': 'policy', 'code': '8x5', 'name': '新日历', 'revision': 1,
            'data': {**previous.data, 'exceptions': {'2026-12-21': []}}})
        previous.refresh_from_db()
        self.assertEqual(previous.revision, 1)
        self.assertEqual(previous.data['exceptions'], {})
        with self.assertRaises(CustomCommonException):
            save_rule(self.tenant.id, self.user.id, {'kind': 'policy', 'code': 'bad', 'name': '错误',
                'data': {**previous.data, 'slots': [['09:00', '12:00'], ['11:00', '18:00']]}})

    def test_summary_retry_is_idempotent_and_does_not_add_parallel_elapsed(self):
        self.active([self.approve, self.deliver], self.at)
        self.active([self.end], self.at+timedelta(hours=2))
        job, _ = TimingJob.objects.update_or_create(tenant_id=self.tenant.id, defaults={'state': 'queued', 'task_id': 'run1'})
        result = run_summary(self.tenant.id, 'run1')
        self.assertEqual(result['visits'], 2)
        before = list(TicketDailyMetric.objects.order_by('bucket').values_list('bucket', 'raw_seconds'))
        self.assertEqual(sum(row[1] for row in before), 4*3600)  # node time, explicitly not ticket elapsed
        self.assertEqual(run_summary(self.tenant.id, 'run1'), {'skipped': True})
        self.assertEqual(before, list(TicketDailyMetric.objects.order_by('bucket').values_list('bucket', 'raw_seconds')))
        job.refresh_from_db(); self.assertEqual(job.state, 'success')

    def test_failed_summary_keeps_dirty_visits_for_retry(self):
        self.active([self.approve], self.at)
        self.active([self.end], self.at+timedelta(hours=1))
        TimingJob.objects.update_or_create(tenant_id=self.tenant.id, defaults={'state': 'queued', 'task_id': 'fail'})
        with patch('service.ticket.timing_summary.summarize_day', side_effect=RuntimeError('failed')):
            with self.assertRaises(RuntimeError):
                run_summary(self.tenant.id, 'fail')
        self.assertTrue(TicketNodeVisit.objects.get().dirty)
        self.assertEqual(TimingJob.objects.get().state, 'failed')

    def test_enqueue_deduplicates_and_uses_separate_queue(self):
        with patch('tasks.ticket_timing_summary.apply_async') as send:
            with self.captureOnCommitCallbacks(execute=True):
                self.assertTrue(enqueue(self.tenant.id, manual=True))
                self.assertFalse(enqueue(self.tenant.id, manual=True))
            self.assertEqual(send.call_count, 1)
            self.assertEqual(send.call_args.kwargs['queue'], 'loonflow_statistics')

    def test_page_fill_heartbeats_are_bounded_and_duplicate_safe(self):
        from apps.ticket.timing_views import TicketFillView
        session = TicketFillSession.objects.create(tenant_id=self.tenant.id, user_id=self.user.id, workflow_id=self.flow.id,
            version_id=self.version.id, opened_at=self.at, last_seen_at=self.at)
        request = RequestFactory().post('/api/v1.0/tickets/fill_session', data=json.dumps({'session_id': str(session.id), 'sequence': 1, 'active': True}), content_type='application/json', HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        with patch('apps.ticket.timing_views.timezone.now', return_value=self.at+timedelta(seconds=30)):
            self.assertEqual(json.loads(TicketFillView().post(request).content)['code'], 0)
            TicketFillView().post(request)
        session.refresh_from_db(); self.assertEqual(session.active_seconds, 30)
        bind_fill(self.tenant.id, self.user.id, self.ticket.id, session.id, submitted=True)
        session.refresh_from_db(); self.assertEqual(session.ticket_id, self.ticket.id)
        self.assertTrue(session.submitted_at)
        self.assertEqual(TicketNodeVisit.objects.get().context['active_seconds'], 30)

    def test_cross_midnight_summary_slices_actual_time(self):
        self.approve.props = {'timing_policy': '24x7'}; self.approve.save()
        zone = ZoneInfo('Asia/Shanghai')
        start = datetime(2026, 12, 17, 23, tzinfo=zone)
        self.active([self.approve], start)
        self.active([self.end], start+timedelta(hours=2))
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='midnight')
        run_summary(self.tenant.id, 'midnight')
        rows = list(TicketDailyMetric.objects.filter(raw_seconds__gt=0).order_by('day').values_list('raw_seconds', 'service_seconds'))
        self.assertEqual(rows, [(3600, 3600), (3600, 3600)])

    def test_latest_calendar_recalculates_metrics_without_rewriting_raw_snapshot(self):
        catalog(self.tenant.id)
        zone = ZoneInfo('Asia/Shanghai')
        start = datetime(2026, 12, 18, 9, tzinfo=zone)
        self.active([self.approve], start)
        self.active([self.end], start+timedelta(hours=2))
        from service.ticket.timing_rules import latest
        previous = latest(self.tenant.id, 'policy', '8x5')
        save_rule(self.tenant.id, self.user.id, {'kind': 'policy', 'code': '8x5', 'revision': 1, 'name': '公司休假',
            'data': {**previous.data, 'exceptions': {'2026-12-18': []}}})
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='latest', use_latest_rules=True)
        run_summary(self.tenant.id, 'latest')
        visit = TicketNodeVisit.objects.get()
        self.assertEqual(visit.policy['revision'], 1)
        self.assertEqual(visit.raw_seconds, 7200)
        self.assertEqual(visit.ticketvisitmetric.policy['revision'], 2)
        self.assertEqual(visit.ticketvisitmetric.service_seconds, 0)

    def test_multiple_tabs_share_credits_but_background_tabs_do_not_steal_them(self):
        from apps.ticket.timing_views import TicketFillView
        sessions = [TicketFillSession.objects.create(tenant_id=self.tenant.id, user_id=self.user.id,
            workflow_id=self.flow.id, version_id=self.version.id, opened_at=self.at, last_seen_at=self.at) for _ in range(2)]
        def pulse(session, sequence, seconds, active):
            request = RequestFactory().post('/api/v1.0/tickets/fill_session', data=json.dumps({
                'session_id': str(session.id), 'sequence': sequence, 'active': active}), content_type='application/json',
                HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
            with patch('apps.ticket.timing_views.timezone.now', return_value=self.at+timedelta(seconds=seconds)):
                return TicketFillView().post(request)
        pulse(sessions[0], 1, 30, True); pulse(sessions[1], 1, 30, True)
        pulse(sessions[1], 2, 60, False); pulse(sessions[0], 2, 60, True)
        for session in sessions:
            session.refresh_from_db()
        self.assertEqual(sum(session.active_seconds for session in sessions), 60)

    def test_approval_writes_roll_back_and_never_calculate_calendars(self):
        with patch('service.ticket.timing_rules.business_seconds', side_effect=AssertionError('approval cannot calculate reports')):
            with self.assertRaises(RuntimeError):
                with transaction.atomic():
                    self.active([self.approve], self.at)
                    raise RuntimeError('approval failed')
        self.assertFalse(TicketNodeVisit.objects.exists())

    def test_normal_user_cannot_manage_jobs_or_read_tenant_wide_reports(self):
        from apps.ticket.timing_views import TimingSettingsView, TimingReportView
        headers = dict(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        request = RequestFactory().post('/api/v1.0/manage/timing', data=json.dumps({'operation': 'run'}), content_type='application/json', **headers)
        self.assertEqual(json.loads(TimingSettingsView().post(request).content)['code'], -1)
        request = RequestFactory().get('/api/v1.0/manage/timing/report', **headers)
        self.assertEqual(json.loads(TimingReportView().get(request).content)['code'], -1)

    def test_calendar_api_uses_date_values_so_key_conversion_cannot_damage_dates(self):
        from apps.ticket.timing_views import TimingSettingsView
        self.user.type = 'admin'; self.user.save()
        headers = dict(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        payload = {'kind': 'policy', 'code': 'company', 'name': '公司日历', 'data': {
            **DEFAULTS[-1][3], 'exceptions': [{'date': '2026-12-21', 'slots': []}]}}
        request = RequestFactory().post('/api/v1.0/manage/timing', data=json.dumps(payload), content_type='application/json', **headers)
        self.assertEqual(json.loads(TimingSettingsView().post(request).content)['code'], 0)
        request = RequestFactory().get('/api/v1.0/manage/timing', **headers)
        data = json.loads(TimingSettingsView().get(request).content)['data']
        row = next(row for row in data['rules'] if row['code'] == 'company')
        self.assertEqual(row['data']['exceptions'], [{'date': '2026-12-21', 'slots': []}])

    def test_fill_totals_include_all_people_in_the_same_application_visit(self):
        self.active([self.start], self.at)
        visit = TicketNodeVisit.objects.get()
        sessions = [TicketFillSession.objects.create(tenant_id=self.tenant.id, user_id=user.id,
            workflow_id=self.flow.id, version_id=self.version.id, ticket_id=self.ticket.id, visit=visit,
            opened_at=self.at, last_seen_at=self.at, active_seconds=seconds)
            for user, seconds in [(self.user, 30), (self.other, 40)]]
        bind_fill(self.tenant.id, self.user.id, self.ticket.id, sessions[0].id)
        visit.refresh_from_db()
        self.assertEqual(visit.context['active_seconds'], 70)
        self.active([self.approve], self.at+timedelta(hours=1))
        bind_fill(self.tenant.id, self.user.id, self.ticket.id, sessions[0].id, submitted=True)
        self.assertFalse(TicketFillSession.objects.filter(visit=visit, submitted_at__isnull=True).exists())

    def test_rejected_application_opens_a_new_fill_phase_without_reusing_previous_visit(self):
        from apps.ticket.timing_views import TicketFillView
        from service.ticket.timing import can_record_fill
        self.active([self.start], self.at)
        first = TicketNodeVisit.objects.get()
        old_session = TicketFillSession.objects.create(tenant_id=self.tenant.id, user_id=self.user.id,
            workflow_id=self.flow.id, version_id=self.version.id, ticket_id=self.ticket.id, visit=first,
            opened_at=self.at, last_seen_at=self.at, active_seconds=30)
        self.active([self.approve], self.at+timedelta(hours=1))
        bind_fill(self.tenant.id, self.user.id, self.ticket.id, old_session.id, submitted=True)
        self.active([self.start], self.at+timedelta(hours=2))
        self.ticket.act_state = 'rejected'; self.ticket.save()
        self.assertTrue(can_record_fill(self.ticket, self.user.id))
        self.assertFalse(can_record_fill(self.ticket, self.other.id))
        request = RequestFactory().post('/api/v1.0/tickets/fill_session', data=json.dumps({
            'workflow_id': str(self.flow.id), 'version_id': str(self.version.id), 'ticket_id': str(self.ticket.id)}),
            content_type='application/json', HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.app_workflow_permission_check'):
            response = json.loads(TicketFillView().post(request).content)
        self.assertEqual(response['code'], 0)
        self.assertNotEqual(response['data']['session_id'], str(old_session.id))
        current = TicketFillSession.objects.get(id=response['data']['session_id'])
        self.assertNotEqual(current.visit_id, first.id)
        self.assertEqual(current.active_seconds, 0)

    def test_pausing_schedule_while_running_preserves_current_task_and_configuration(self):
        from apps.ticket.timing_views import TimingSettingsView
        self.user.type = 'admin'; self.user.save()
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='running', task_id='current', interval_minutes=120, use_latest_rules=True)
        headers = dict(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_APPNAME='loonflow')
        request = RequestFactory().post('/api/v1.0/manage/timing', data=json.dumps({'operation': 'toggle_job', 'enabled': False}), content_type='application/json', **headers)
        self.assertEqual(json.loads(TimingSettingsView().post(request).content)['code'], 0)
        job = TimingJob.objects.get(tenant_id=self.tenant.id)
        self.assertFalse(job.enabled)
        self.assertEqual((job.state, job.task_id, job.interval_minutes, job.use_latest_rules), ('running', 'current', 120, True))
        request = RequestFactory().post('/api/v1.0/manage/timing', data=json.dumps({'operation': 'toggle_job', 'enabled': 'false'}), content_type='application/json', **headers)
        self.assertEqual(json.loads(TimingSettingsView().post(request).content)['code'], -1)

    def test_run_report_records_successful_counts_and_timestamped_logs(self):
        self.active([self.approve], self.at)
        self.active([self.end], self.at+timedelta(hours=1))
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='report')
        report = run_summary(self.tenant.id, 'report')
        self.assertEqual((report['collected'], report['succeeded'], report['failed'], report['pending']), (1, 1, 0, 0))
        self.assertEqual(report['task_id'], 'report')
        self.assertEqual(report['state'], 'success')
        self.assertTrue(report['started_at'] and report['finished_at'])
        self.assertTrue(all(row['at'] and row['level'] and row['message'] for row in report['logs']))
        self.assertEqual(report['logs'][-1]['level'], 'SUCCESS')

    def test_run_report_records_failed_visit_and_pending_counts(self):
        self.active([self.approve, self.deliver], self.at)
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='bad-visit')
        with patch('service.ticket.timing_summary.calculate_visit', side_effect=RuntimeError('private diagnostic')):
            with self.assertRaises(RuntimeError):
                run_summary(self.tenant.id, 'bad-visit')
        report = TimingJob.objects.get(tenant_id=self.tenant.id).result
        self.assertEqual((report['collected'], report['succeeded'], report['failed'], report['pending']), (1, 0, 1, 1))
        self.assertEqual(report['failure_stage'], 'visit')
        self.assertEqual(report['logs'][-1]['level'], 'ERROR')
        self.assertNotIn('private diagnostic', json.dumps(report))

    def test_daily_failure_does_not_report_a_node_failure(self):
        self.active([self.approve], self.at)
        self.active([self.end], self.at+timedelta(hours=1))
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='bad-day')
        with patch('service.ticket.timing_summary.summarize_day', side_effect=RuntimeError('private diagnostic')):
            with self.assertRaises(RuntimeError):
                run_summary(self.tenant.id, 'bad-day')
        report = TimingJob.objects.get(tenant_id=self.tenant.id).result
        self.assertEqual((report['succeeded'], report['failed'], report['days_failed']), (1, 0, 1))
        self.assertEqual(report['failure_stage'], 'daily')

    def test_empty_run_is_success_and_new_queue_clears_previous_counts(self):
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='empty')
        report = run_summary(self.tenant.id, 'empty')
        self.assertEqual((report['state'], report['collected'], report['failed']), ('success', 0, 0))
        self.assertIn('当前没有待统计', report['logs'][-1]['message'])
        with patch('tasks.ticket_timing_summary.apply_async'):
            with self.captureOnCommitCallbacks(execute=True):
                enqueue(self.tenant.id, manual=True)
        job = TimingJob.objects.get(tenant_id=self.tenant.id)
        self.assertEqual(job.result['task_id'], job.task_id)
        self.assertEqual(job.result['state'], 'queued')
        self.assertIsNone(job.result['finished_at'])
        self.assertEqual(len(job.result['logs']), 1)

    def test_dispatch_failure_is_recorded_without_leaking_broker_details(self):
        with patch('tasks.ticket_timing_summary.apply_async', side_effect=RuntimeError('private broker detail')):
            with self.assertRaises(RuntimeError):
                with self.captureOnCommitCallbacks(execute=True):
                    enqueue(self.tenant.id, manual=True)
        job = TimingJob.objects.get(tenant_id=self.tenant.id)
        self.assertEqual(job.state, 'failed')
        self.assertEqual(job.result['failure_stage'], 'dispatch')
        self.assertTrue(job.finished_at)
        self.assertNotIn('private broker detail', json.dumps(job.result))

    def test_expired_task_gets_a_timestamped_failure_report(self):
        from service.ticket.timing_summary import expire_stale_jobs
        TimingJob.objects.filter(tenant_id=self.tenant.id).update(state='queued', task_id='expired', started_at=timezone.now()-timedelta(minutes=41))
        expire_stale_jobs()
        job = TimingJob.objects.get(tenant_id=self.tenant.id)
        self.assertEqual(job.state, 'failed')
        self.assertEqual(job.result['failure_stage'], 'timeout')
        self.assertTrue(job.result['finished_at'])
        self.assertEqual(job.result['logs'][-1]['level'], 'ERROR')


class TimingExportTests(TestCase):
    def test_export_all_pages_and_permissions(self):
        import csv, io, uuid
        from apps.ticket.timing_views import TimingReportView
        tenant=uuid.uuid4()
        headers={'HTTP_TENANTID':str(tenant),'HTTP_USERID':str(uuid.uuid4())}
        req=RequestFactory().get('/',dict(start='2026-12-21',end='2026-12-21',format='csv',page=2),**headers)
        TicketDailyMetric.objects.bulk_create([TicketDailyMetric(tenant_id=tenant if i<101 else uuid.uuid4(),
            day='2026-12-21', bucket=str(i), dimensions={'workflow_name':'=test','exit_reason':'accept'},
            calculated_at=timezone.now(),departed=2,completed_service_seconds=7200) for i in range(102)])
        with patch('apps.ticket.timing_views.has_permission',side_effect=lambda t,u,k:k=='ticket_statistics'):
            self.assertEqual(json.loads(TimingReportView().get(req).content)['code'],-1)
        with patch('apps.ticket.timing_views.has_permission',return_value=True):
            res=TimingReportView().get(req)
            rows=list(csv.reader(io.StringIO(b''.join(res.streaming_content).decode('utf-8-sig'))))
        self.assertEqual(len(rows),102)
        self.assertEqual(rows[1][1],"'=test")
        self.assertEqual(rows[1][14],'1.0')
        self.assertEqual(rows[1][16],'同意')
