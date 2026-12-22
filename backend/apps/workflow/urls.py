from django.urls import path

from apps.workflow.views import WorkflowView, WorkflowInitNodeView, WorkflowVersionsView, WorkflowDetailView, WorkflowTicketCreationFormView, WorkflowTicketCreationActionsView, WorkflowProcessSingleSchemaView, WorkflowVersionDetailView

from apps.workflow.draft_views import WorkflowDraftsView, WorkflowDraftDetailView

from apps.workflow.branch_views import WorkflowBranchPreviewView

from apps.workflow.lifecycle_views import WorkflowLifecycleView

from apps.workflow.child_views import WorkflowChildMappingPreviewView
from apps.workflow.category_views import TicketCategoryView

urlpatterns = [
    path('/ticket_categories', TicketCategoryView.as_view()),
    path('/ticket_categories/<uuid:category_id>', TicketCategoryView.as_view()),
    path('/child_mapping_preview', WorkflowChildMappingPreviewView.as_view()),
    path('/<uuid:workflow_id>/lifecycle', WorkflowLifecycleView.as_view()),
    path('/branch_preview', WorkflowBranchPreviewView.as_view()),
    path('/drafts', WorkflowDraftsView.as_view()),
    path('/drafts/<uuid:draft_id>', WorkflowDraftDetailView.as_view()),
    path('', WorkflowView.as_view()),
    path('/<str:workflow_id>', WorkflowDetailView.as_view()),
    path('/<str:workflow_id>/init_node', WorkflowInitNodeView.as_view()),
    path('/<str:workflow_id>/versions', WorkflowVersionsView.as_view()),
    path('/<str:workflow_id>/versions/<str:version_id>', WorkflowVersionDetailView.as_view()),
    path('/<str:workflow_id>/ticket_creation_form', WorkflowTicketCreationFormView.as_view()),
    path('/<str:workflow_id>/ticket_creation_actions', WorkflowTicketCreationActionsView.as_view()),
    path('/<str:workflow_id>/process_single_schema', WorkflowProcessSingleSchemaView.as_view()),
]
