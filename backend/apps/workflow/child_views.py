import json
from apps.loon_base_view import BaseView
from service.permission.user_permission import user_permission_check
from service.format_response import api_response
from service.ticket.child_tickets import mapped_fields
from service.exception.custom_common_exception import CustomCommonException

class WorkflowChildMappingPreviewView(BaseView):
    @user_permission_check('workflow_admin')
    def post(self, request):
        try:
            if len(request.body) > 200000:
                raise CustomCommonException('模拟数据过大')
            data = json.loads(request.body)
            task, values = data.get('task', {}), data.get('values', {})
            if not isinstance(task, dict) or not isinstance(values, dict) or len(task.get('field_mappings', [])) > 100:
                raise CustomCommonException('模拟数据格式无效')
            result = mapped_fields(task, values, set(values))
            return api_response(0, '', {'mappings': [{'field_key': key, 'value': value} for key, value in result.items()]})
        except (CustomCommonException, ValueError, TypeError, AttributeError) as exc:
            return api_response(-1, str(exc), {})
