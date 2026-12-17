from apps.workflow.models import Record
from service.exception.custom_common_exception import CustomCommonException

def require_enabled(tenant_id, workflow_id):
    if not Record.objects.filter(tenant_id=tenant_id, id=workflow_id, is_active=True).exists():
        raise CustomCommonException('该工作流已禁用，暂不可申请')
