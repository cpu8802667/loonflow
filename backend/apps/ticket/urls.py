from django.urls import path
from apps.ticket.views import (
    TicketListView,
    TicketBatchCloseView,
    InlineTableResolveView,
    SensitiveFieldRevealView,
    SuperAdminFormEditView,
    SuperAdminHistoryEditView,
    TicketDetailFormView,
    TicketDetailActionsView,
    TicketHandleView,
    TicketFlowHistoryView,
    TicketCurrentNodeInfosView,
    TicketFlowStepsView,
    TicketFlowOverviewView,
    TicketDetailAdminActionsView,
    TicketMockExternalAssigneeView,
    TicketMockExternalDataSourceView,
    TicketDraftFileUploadView,
    TicketDraftFileDownloadView,
    TicketFileUploadView,
    TicketFileDownloadView,
)

from apps.ticket.child_views import TicketChildTasksView
from apps.ticket.search_views import TicketSearchFieldsView
from apps.ticket.autofill_views import TicketAutofillView
from apps.ticket.timing_views import TicketTimingView, TicketFillView
from apps.ticket.sla_views import TicketSLAView, SLADashboardView

from apps.ticket.analysis_views import AnalysisView, AnalysisReportsView, ImprovementsView

from apps.ticket.export_view import TicketExportView

urlpatterns = [
    path('/export', TicketExportView.as_view()),
    path('/analysis', AnalysisView.as_view()),
    path('/analysis/reports', AnalysisReportsView.as_view()),
    path('/analysis/improvements', ImprovementsView.as_view()),
    path('/sla_dashboard', SLADashboardView.as_view()),
    path('/<uuid:ticket_id>/sla', TicketSLAView.as_view()),
    path('/fill_session', TicketFillView.as_view()),
    path('/<uuid:ticket_id>/timing', TicketTimingView.as_view()),
    path('/autofill', TicketAutofillView.as_view()),
    path('/search_fields', TicketSearchFieldsView.as_view()),
    path('/<uuid:ticket_id>/child_tasks', TicketChildTasksView.as_view()),
    path('', TicketListView.as_view()),
    path('/batch_close', TicketBatchCloseView.as_view()),
    path('/inline_table/resolve', InlineTableResolveView.as_view()),
    path('/<str:ticket_id>/sensitive/reveal', SensitiveFieldRevealView.as_view()),
    path('/<str:ticket_id>/force_edit', SuperAdminFormEditView.as_view()),
    path('/<str:ticket_id>/history/<str:history_id>/force_edit', SuperAdminHistoryEditView.as_view()),
    path('/<str:ticket_id>/flow_overview', TicketFlowOverviewView.as_view()),
    path('/draft/files', TicketDraftFileUploadView.as_view()),
    path('/<str:tenant_id>/draft/files/<str:safe_name>', TicketDraftFileDownloadView.as_view()),
    path('/<str:ticket_id>/ticket_detail_form', TicketDetailFormView.as_view()),
    path('/<str:ticket_id>/ticket_detail_actions', TicketDetailActionsView.as_view()),
    path('/<str:ticket_id>/ticket_detail_admin_actions', TicketDetailAdminActionsView.as_view()),
    path('/<str:ticket_id>/handle', TicketHandleView.as_view()),
    path('/<str:ticket_id>/ticket_flow_history', TicketFlowHistoryView.as_view()),
    path('/<str:ticket_id>/flow_steps', TicketFlowStepsView.as_view()),
    path('/<str:ticket_id>/current_node_infos', TicketCurrentNodeInfosView.as_view()),
    path('/<str:ticket_id>/files', TicketFileUploadView.as_view()),
    path('/<str:tenant_id>/<str:ticket_id>/files/<str:safe_name>', TicketFileDownloadView.as_view()),
    path('/mock_external_assignee', TicketMockExternalAssigneeView.as_view()),
    path('/mock_external_data_source', TicketMockExternalDataSourceView.as_view()),
]
