import json
from uuid import UUID
from apps.loon_base_view import BaseView
from service.format_response import api_response
from service.permission.user_permission import user_permission_check
from service.workflow.branch_conditions import applicant_context, select_branch, validate_groups, prop
from service.exception.custom_common_exception import CustomCommonException


class WorkflowBranchPreviewView(BaseView):
    @user_permission_check('workflow_admin')
    def post(self, request, *args, **kwargs):
        """Simulate supplied draft rules, never read or mutate ticket contents."""
        try:
            if len(request.body) > 200000:
                raise CustomCommonException('测试数据过大')
            data = json.loads(request.body)
            if not isinstance(data, dict):
                raise CustomCommonException('测试参数无效')
            branches, fields = data.get('branches', []), data.get('fields', {})
            if not isinstance(branches, list) or not 1 <= len(branches) <= 50 or not isinstance(fields, dict):
                raise CustomCommonException('测试参数无效')
            for branch in branches:
                if not isinstance(branch, dict) or not isinstance(branch.get('props', {}), dict) or not branch.get('id'):
                    raise CustomCommonException('分支参数无效')
                if not prop(branch.get('props', {}), 'is_default', False):
                    validate_groups(prop(branch.get('props', {}), 'condition_groups', []))
            creator_id = data.get('creator_id')
            requires_creator = any(prop(rule, 'field_type') in ('creator', 'creator_department', 'creator_role')
                for branch in branches for group in prop(branch.get('props', {}), 'condition_groups', [])
                for rule in group.get('conditions', []))
            if requires_creator and not creator_id:
                raise CustomCommonException('请选择模拟申请人，以判断部门和角色条件')
            if creator_id:
                UUID(str(creator_id))
            context = applicant_context(request.META['HTTP_TENANTID'], creator_id)
            return api_response(0, '', select_branch(branches, fields, context, strict=False))
        except (CustomCommonException, ValueError, TypeError) as exc:
            return api_response(-1, str(exc), {})
