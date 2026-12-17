import json
from django.db import transaction
from apps.loon_base_view import BaseView
from apps.workflow.models import Record, Version
from service.format_response import api_response
from service.permission.user_permission import user_permission_check

class WorkflowLifecycleView(BaseView):
    @user_permission_check('workflow_admin', workflow_id_source='url')
    def patch(self, request, workflow_id):
        data = json.loads(request.body or '{}')
        if type(data.get('is_active')) is not bool:
            return api_response(-1, '请选择启用或禁用状态', {})
        with transaction.atomic():
            row = Record.objects.select_for_update().filter(tenant_id=request.META['HTTP_TENANTID'], id=workflow_id).first()
            if not row or not Version.objects.filter(workflow=row, type='default').exists():
                return api_response(-1, '已发布工作流不存在', {})
            row.is_active = data['is_active']
            row.save(update_fields=['is_active', 'updated_at'])
        return api_response(0, '', {'is_active': row.is_active})
