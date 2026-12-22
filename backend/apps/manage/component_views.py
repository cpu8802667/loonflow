import json
from django.db import transaction
from apps.loon_base_view import BaseView
from apps.manage.models import ComponentPolicy
from apps.account.models import Tenant
from service.manage.component_policy import rules, normalize
from service.permission.menu_permission import has_permission
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response


class ComponentPolicyView(BaseView):
    def get(self, request):
        tenant = request.META['HTTP_TENANTID']
        return api_response(0, '', {'rules': rules(tenant), 'can_manage': has_permission(tenant, request.META['HTTP_USERID'], 'setting_components')})

    def patch(self, request):
        tenant, actor = request.META['HTTP_TENANTID'], request.META['HTTP_USERID']
        try:
            if not has_permission(tenant, actor, 'setting_components'):
                raise CustomCommonException('没有组件参数设置权限')
            data = normalize(json.loads(request.body).get('rules'))
            with transaction.atomic():
                Tenant.objects.select_for_update().get(id=tenant)
                ComponentPolicy.objects.update_or_create(tenant_id=tenant, defaults={'rules': data, 'creator_id': actor})
            return api_response(0, '', {'rules': data})
        except (CustomCommonException, ValueError, TypeError, AttributeError) as exc:
            return api_response(-1, str(exc), {})
