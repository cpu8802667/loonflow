from datetime import timedelta
from unittest.mock import patch
from django.test import TestCase
from django.utils import timezone
from apps.account.models import Role, UserRole
from apps.ticket.sla_models import TicketSLA, TicketSLAMetric
from apps.ticket.analytics_models import AnalysisReport, ImprovementEvent
from service.ticket import analytics, analysis_reports
from service.exception.custom_common_exception import CustomCommonException
from tests.test_services import test_ticket_sla as fixtures


class AnalysisTests(TestCase):
    setUp=fixtures.TicketSLATests.setUp
    node=fixtures.TicketSLATests.node
    visit=fixtures.TicketSLATests.visit
    service=fixtures.TicketSLATests.service
    def prepare(self):
        self.user.type='admin';self.user.save()
        self.ticket.act_state='finished';self.ticket.save()
        self.sla=TicketSLA.objects.create(tenant_id=self.tenant.id,ticket_id=self.ticket.id,workflow_id=self.flow.id,
            binding='bound',outcome='finished',accepted_at=self.at,closed_at=timezone.now(),calculated_at=timezone.now(),
            snapshot={'code':'VM','name':'虚机','revision':1,'policy':{'code':'24x7','revision':1}})
        self.metric=TicketSLAMetric.objects.create(tenant_id=self.tenant.id,sla=self.sla,key='overall',name='整体',scope='overall',
            state='met',target_seconds=7200,consumed_seconds=3600,calculated_at=timezone.now())
    def query(self,config=None):
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission',return_value=[self.flow.id]):
            return analytics.run(self.tenant.id,self.user.id,'app',config or {})
    def test_exact_quantiles_and_visible_sample_denominator(self):
        self.prepare();result=self.query()
        self.assertEqual(result['summary']['count'],1)
        self.assertEqual(result['summary']['p90'],3600)
        self.assertEqual(result['summary']['rate'],100)
        self.assertAlmostEqual(analytics.quantile([1,2,100],.9),80.4)
    def test_unavailable_metric_is_not_reported_as_zero_or_met(self):
        self.prepare();self.metric.state='data_incomplete';self.metric.save()
        result=self.query()
        self.assertIsNone(result['summary']['p90'])
        self.assertEqual(result['summary']['incomplete'],1)
        self.assertIsNone(result['summary']['rate'])
    def test_inflight_rate_does_not_become_completed_compliance(self):
        self.prepare();self.sla.closed_at=None;self.sla.outcome='';self.sla.save()
        self.metric.state='overdue';self.metric.save()
        result=self.query({'mode':'ongoing','basis':'submitted'})
        self.assertIsNone(result['summary']['rate'])
        self.assertEqual(result['summary']['overdue_rate'],100)
    def test_stage_drilldown_keeps_period_and_service_filters(self):
        self.prepare()
        TicketSLAMetric.objects.create(tenant_id=self.tenant.id,sla=self.sla,key='stage:verification',name='验证',scope='stage',category='verification',
            state='overdue',target_seconds=1000,consumed_seconds=3600,calculated_at=timezone.now())
        result=self.query({'dimension':'stage','service':'VM'})
        self.assertEqual(result['groups'][0]['label'],'验证')
        evidence=result['observations'][0]['evidence_config']
        self.assertEqual(evidence['service'],'VM')
        self.assertEqual(evidence['start'],result['config']['start'])
        self.assertEqual(evidence['status'],'overdue')
    def test_no_permission_cannot_analyze(self):
        with self.assertRaises(CustomCommonException):self.query()
    def test_private_report_cannot_be_read_or_overwritten_by_another_user(self):
        self.prepare()
        row=analysis_reports.save_report(self.tenant.id,self.user.id,{'name':'基线','config':{}})
        self.other.type='normal';self.other.save()
        role=Role.objects.create(tenant_id=self.tenant.id,kind='menu',name='分析',menu_permissions=['sla_analysis'])
        UserRole.objects.create(tenant_id=self.tenant.id,user=self.other,role=role)
        self.assertFalse(analysis_reports.reports(self.tenant.id,self.other.id).filter(pk=row.id).exists())
        with self.assertRaises(CustomCommonException):
            analysis_reports.save_report(self.tenant.id,self.other.id,{'id':str(row.id),'name':'覆盖','revision':1,'config':{}})
    def test_stale_report_update_rejected(self):
        self.prepare()
        row=analysis_reports.save_report(self.tenant.id,self.user.id,{'name':'分析','config':{}})
        analysis_reports.save_report(self.tenant.id,self.user.id,{'id':str(row.id),'name':'分析2','revision':1,'config':{}})
        with self.assertRaises(CustomCommonException):analysis_reports.save_report(self.tenant.id,self.user.id,{'id':str(row.id),'name':'分析3','revision':1,'config':{}})
    def test_pdca_preserves_baseline_and_requires_real_check_sample(self):
        self.prepare()
        baseline_day=(timezone.now()-timedelta(days=3)).date().isoformat()
        TicketSLA.objects.filter(pk=self.sla.pk).update(closed_at=timezone.now()-timedelta(days=3))
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission',return_value=[self.flow.id]):
            row=analysis_reports.create_improvement(self.tenant.id,self.user.id,'app',{'name':'缩短验证等待','problem':'验证耗时长','target':'P90降低20%','deadline':timezone.now().date().isoformat(),'config':{'start':baseline_day,'end':baseline_day}})
            base=row.baseline
            row=analysis_reports.update_improvement(self.tenant.id,self.user.id,'app',{'id':str(row.id),'revision':1,'operation':'do','note':'调整通知与验收安排'})
            with self.assertRaises(CustomCommonException):
                analysis_reports.update_improvement(self.tenant.id,self.user.id,'app',{'id':str(row.id),'revision':2,'operation':'act','note':'没有检查','decision':'adopt','reference':'v2'})
            today=timezone.now().date().isoformat()
            TicketSLA.objects.filter(pk=self.sla.pk).update(closed_at=timezone.now())
            row=analysis_reports.update_improvement(self.tenant.id,self.user.id,'app',{'id':str(row.id),'revision':2,'operation':'check','note':'核对真实交付耗时','start':today,'end':today})
            self.assertEqual(row.baseline,base)
            row=analysis_reports.update_improvement(self.tenant.id,self.user.id,'app',{'id':str(row.id),'revision':3,'operation':'act','note':'固化验证提醒方案','decision':'adopt','reference':'虚机流程v2'})
            self.assertEqual(row.state,'act')
            self.assertEqual(ImprovementEvent.objects.filter(improvement=row).count(),4)

    def test_node_report_uses_node_metric_clock_and_not_daily_averages(self):
        from apps.ticket.timing_models import TicketVisitMetric, TicketNodeVisit
        self.prepare()
        visit=self.visit(end=timezone.now())
        TicketNodeVisit.objects.filter(pk=visit.pk).update(dirty=False)
        clock=timezone.now()-timedelta(minutes=30)
        TicketVisitMetric.objects.create(tenant_id=self.tenant.id,visit=visit,service_seconds=300,calculated_at=clock,policy=self.policy)
        TicketSLAMetric.objects.create(tenant_id=self.tenant.id,sla=self.sla,key='stage:approval',name='审批',scope='stage',category='approval',state='overdue',target_seconds=200,consumed_seconds=500,calculated_at=timezone.now())
        result=self.query({'dimension':'node'})
        self.assertEqual(result['summary']['p90'],300)
        self.assertEqual(result['oldest_calculation'],clock)
        self.assertEqual(result['summary']['overdue'],1)

    def test_hidden_sensitive_field_is_not_available_as_priority(self):
        from apps.workflow.models import Component
        self.prepare()
        field=Component.objects.create(tenant_id=self.tenant.id,workflow=self.flow,version=self.version,parent_component_id=None,type='sensitive',component_key='secret',component_name='保密资料',props={},layout={})
        with self.assertRaises(CustomCommonException):self.query({'priority_field':str(field.id),'dimension':'priority'})

    def test_sample_limit_rejects_instead_of_computing_biased_quantiles(self):
        self.prepare()
        with patch('service.ticket.analytics.LIMIT',0):
            with self.assertRaisesMessage(CustomCommonException,'不会截断'):
                self.query()

    def test_team_share_rechecks_membership_and_does_not_grant_write_access(self):
        from apps.account.models import Dept, UserDept
        self.prepare()
        dept=Dept.objects.create(tenant_id=self.tenant.id,name='交付组',leader=self.user)
        report=analysis_reports.save_report(self.tenant.id,self.user.id,{'name':'团队分析','visibility':'team','team_id':str(dept.id),'config':{}})
        self.other.type='normal';self.other.save()
        role=Role.objects.create(tenant_id=self.tenant.id,kind='menu',name='分析',menu_permissions=['sla_analysis'])
        UserRole.objects.create(tenant_id=self.tenant.id,user=self.other,role=role)
        membership=UserDept.objects.create(tenant_id=self.tenant.id,user=self.other,dept=dept)
        self.assertTrue(analysis_reports.reports(self.tenant.id,self.other.id).filter(pk=report.id).exists())
        membership.delete()
        self.assertFalse(analysis_reports.reports(self.tenant.id,self.other.id).filter(pk=report.id).exists())

    def test_analysis_role_never_expands_ticket_visibility(self):
        from apps.ticket.models import User as TicketUser
        self.prepare();self.user.type='normal';self.user.save()
        role=Role.objects.create(tenant_id=self.tenant.id,kind='menu',name='分析',menu_permissions=['sla_analysis'])
        UserRole.objects.create(tenant_id=self.tenant.id,user=self.user,role=role)
        TicketUser.objects.filter(tenant_id=self.tenant.id,user=self.user).delete()
        self.assertEqual(self.query()['summary']['count'],0)

    def test_processing_group_uses_version_configuration(self):
        from apps.ticket.timing_models import TicketNodeVisit, TicketVisitMetric
        self.prepare()
        role=Role.objects.create(tenant_id=self.tenant.id,kind='ticket',name='虚机实施组')
        self.approve.props={'assignee_type':'roles','assignee':str(role.id)};self.approve.save()
        visit=self.visit(end=timezone.now())
        TicketNodeVisit.objects.filter(pk=visit.pk).update(dirty=False)
        TicketVisitMetric.objects.create(tenant_id=self.tenant.id,visit=visit,service_seconds=300,calculated_at=timezone.now(),policy=self.policy)
        result=self.query({'dimension':'group','group':str(role.id)})
        self.assertEqual(result['groups'][0]['label'],'虚机实施组')
        self.assertEqual(result['summary']['count'],1)
        self.assertEqual(self.query({'dimension':'group','group':'unassigned'})['summary']['count'],0)

    def test_response_measure_is_distinct_from_overall_delivery(self):
        self.prepare()
        TicketSLAMetric.objects.create(tenant_id=self.tenant.id,sla=self.sla,key='response',name='首次响应',scope='response',state='met',target_seconds=600,consumed_seconds=120,calculated_at=timezone.now())
        self.assertEqual(self.query({'measure':'response'})['summary']['p90'],120)
        self.assertEqual(self.query()['summary']['p90'],3600)

    def test_analysis_api_serializes_real_evidence_and_periods(self):
        import json
        from django.test import RequestFactory
        from apps.ticket.analysis_views import AnalysisView
        self.prepare()
        request=RequestFactory().post('/',data=json.dumps({'config':{}}),content_type='application/json')
        request.META.update(HTTP_TENANTID=self.tenant.id,HTTP_USERID=self.user.id,HTTP_APPNAME='app')
        with patch('service.workflow.workflow_permission_service.workflow_permission_service_ins.get_workflow_id_list_by_permission',return_value=[self.flow.id]):
            response=AnalysisView().post(request)
        data=json.loads(response.content)
        self.assertEqual(data['code'],0)
        self.assertEqual(data['data']['summary']['timed_samples'],1)
        self.assertTrue(data['data']['oldest_calculation'])

    def test_empty_result_distinguishes_legacy_without_sla_from_filters(self):
        self.prepare();TicketSLA.objects.filter(pk=self.sla.pk).delete()
        result=self.query()
        self.assertEqual(result['diagnostics']['code'],'not_collected')
        self.assertEqual(result['diagnostics']['counts']['mode_tickets'],1)
        self.assertEqual(result['diagnostics']['counts']['without_sla'],1)
        self.assertEqual(result['diagnostics']['configured_workflows'],0)
        self.assertEqual(result['summary']['count'],0)

    def test_empty_result_explains_wrong_mode_and_date_window(self):
        self.prepare()
        result=self.query({'mode':'ongoing','basis':'submitted'})
        self.assertEqual(result['diagnostics']['code'],'no_ongoing_tickets')
        old=(timezone.now()-timedelta(days=90)).date().isoformat()
        result=self.query({'start':old,'end':old})
        self.assertEqual(result['diagnostics']['code'],'filters_no_match')
        self.assertEqual(result['diagnostics']['counts']['with_sla'],1)

    def test_empty_diagnostics_never_counts_inaccessible_tickets(self):
        from apps.ticket.models import User as TicketUser
        self.prepare();self.user.type='normal';self.user.save()
        role=Role.objects.create(tenant_id=self.tenant.id,kind='menu',name='分析',menu_permissions=['sla_analysis'])
        UserRole.objects.create(tenant_id=self.tenant.id,user=self.user,role=role)
        TicketUser.objects.filter(tenant_id=self.tenant.id,user=self.user).delete()
        result=self.query()
        self.assertEqual(result['diagnostics']['code'],'no_visible_tickets')
        self.assertEqual(result['diagnostics']['counts']['visible_tickets'],0)
