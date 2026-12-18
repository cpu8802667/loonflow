import json
from django.core.exceptions import ValidationError
from apps.loon_base_view import BaseView
from apps.account.models import User, LeaveTakeover
from service.account import leave_takeover as service
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response


class LeaveTakeoverView(BaseView):
    def identity(self, request, user_id=None):
        tenant, actor = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
        user = user_id or actor
        if str(user) != str(actor):
            if not has_permission(tenant, actor, 'user_manage'):
                raise CustomCommonException('没有用户管理权限，不能代设休假接管')
            if User.objects.filter(tenant_id=tenant, id=user, type='admin').exists() and not User.objects.filter(tenant_id=tenant, id=actor, type='admin').exists():
                raise CustomCommonException('仅超级管理员可代设超级管理员的休假接管')
        if not User.objects.filter(tenant_id=tenant, id=user, is_active=True).exists():
            raise CustomCommonException('用户不存在或已停用')
        return tenant, user, actor

    def get(self, request, user_id=None):
        try:
            tenant, user, actor = self.identity(request, user_id)
            return api_response(0, '', {'setting': service.payload(LeaveTakeover.objects.filter(tenant_id=tenant, user_id=user).first()), 'pending_count': service.preview_count(tenant, user)})
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})

    def post(self, request, user_id=None):
        try:
            tenant, user, actor = self.identity(request, user_id)
            row = service.save(tenant, user, actor, json.loads(request.body))
            return api_response(0, '', {'setting': service.payload(row)})
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})

    def delete(self, request, user_id=None):
        try:
            tenant, user, actor = self.identity(request, user_id)
            service.cancel(tenant, user, actor)
            return api_response(0, '', {})
        except (CustomCommonException, ValidationError, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})
