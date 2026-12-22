import json
from django.core.exceptions import ValidationError, ObjectDoesNotExist
from apps.loon_base_view import BaseView
from service.format_response import api_response
from service.exception.custom_common_exception import CustomCommonException
from service.ticket import analytics, analysis_reports


def execute(request, action):
    try:
        tenant,user,app=request.META['HTTP_TENANTID'],request.META['HTTP_USERID'],request.META.get('HTTP_APPNAME','')
        return api_response(0,'',action(tenant,user,app))
    except (CustomCommonException,ValidationError,ObjectDoesNotExist,ValueError,TypeError,KeyError,AttributeError) as exc:
        return api_response(-1,str(exc),{})


class AnalysisView(BaseView):
    def get(self,request):
        return execute(request,lambda t,u,a:analytics.metadata(t,u,a))
    def post(self,request):
        def action(t,u,a):
            data=json.loads(request.body)
            if data.get('operation')=='details': return analytics.details(t,u,a,data.get('config',{}),data.get('page',1))
            if data.get('operation')=='timeline': return analytics.timeline(t,u,a,data.get('ticket_id'))
            return analytics.run(t,u,a,data.get('config',{}))
        return execute(request,action)


class AnalysisReportsView(BaseView):
    def get(self,request):
        return execute(request,lambda t,u,a:{'items':[analysis_reports.report_dict(row) for row in analysis_reports.reports(t,u)[:200]]})
    def post(self,request):
        return execute(request,lambda t,u,a:analysis_reports.report_dict(analysis_reports.save_report(t,u,json.loads(request.body))))


class ImprovementsView(BaseView):
    def get(self,request):
        return execute(request,lambda t,u,a:{'items':[analysis_reports.improvement_dict(row) for row in analysis_reports.improvements(t,u)[:200]]})
    def post(self,request):
        def action(t,u,a):
            data=json.loads(request.body)
            row=analysis_reports.update_improvement(t,u,a,data) if data.get('id') else analysis_reports.create_improvement(t,u,a,data)
            return analysis_reports.improvement_dict(row)
        return execute(request,action)
