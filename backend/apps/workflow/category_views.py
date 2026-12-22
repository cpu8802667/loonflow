import json
from django.core.exceptions import ValidationError
from django.db.models.deletion import ProtectedError
from apps.loon_base_view import BaseView
from service.workflow import ticket_category as service
from service.format_response import api_response
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException


class TicketCategoryView(BaseView):
    def identity(self, request):
        tenant, actor = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
        if not has_permission(tenant, actor, 'workflow_manage'):
            raise CustomCommonException('没有工作流管理权限')
        return tenant, actor

    def get(self, request, category_id=None):
        try:
            tenant, actor = self.identity(request)
            page = max(1, int(request.GET.get('page', 1))); per_page = min(100, max(1, int(request.GET.get('per_page', 30))))
            return api_response(0, '', service.list_categories(tenant, request.GET.get('search', ''), page, per_page, request.GET.get('ids', '')))
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request, category_id=None):
        try:
            tenant, actor = self.identity(request)
            row = service.save_category(tenant, actor, json.loads(request.body), category_id)
            return api_response(0, '', {'id': str(row.id)})
        except (CustomCommonException, ValidationError, ValueError, TypeError, AttributeError) as exc:
            return api_response(-1, str(exc), {})

    def patch(self, request, category_id):
        return self.post(request, category_id)

    def delete(self, request, category_id):
        try:
            tenant, actor = self.identity(request)
            service.delete_category(tenant, category_id)
            return api_response(0, '', {})
        except (CustomCommonException, ValidationError, ProtectedError, ValueError) as exc:
            return api_response(-1, str(exc), {})
