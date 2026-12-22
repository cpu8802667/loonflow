import json
from apps.account.models import User, Role, UserRole
from service.exception.custom_common_exception import CustomCommonException

CATALOG = {
    'ticket_export': '工单管理 / 工单报表（导出）',
    'sla_analysis': '服务目录 / 服务分析',
    'sla_improvement': '服务目录 / 持续改进',
    'sla_diagnostics': '工作台 / SLA管理检查',
    'setting_sla': '服务目录 / 服务标准',
    'setting_statistics': '服务目录 / 统计任务',
    'ticket_statistics': '服务目录 / 计时日报（全租户）',
    'ticket_view': '工单管理 / 工单查看', 'ticket_intervene': '工单管理 / 工单干预', 'ticket_all': '工单管理 / 所有工单',
    'workflow_manage': '工作流管理', 'user_manage': '组织架构 / 用户及部门管理', 'role_manage': '组织架构 / 角色管理',
    'setting_tenant': '系统设置 / 租户设置', 'setting_application': '系统设置 / 应用管理',
    'setting_notification': '系统设置 / 通知配置', 'setting_mail': '系统设置 / 邮件服务',
    'setting_authentication': '系统设置 / 登录认证',
    'setting_components': '系统设置 / 组件参数',
}


def permissions(tenant, user_id):
    user = User.objects.filter(tenant_id=tenant, id=user_id, is_active=True).first()
    if user is None:
        return set()
    if user.type == 'admin':
        return set(CATALOG)
    role_ids = UserRole.objects.filter(tenant_id=tenant, user_id=user_id).values_list('role_id', flat=True)
    result = set()
    for values in Role.objects.filter(tenant_id=tenant, id__in=role_ids, kind='menu').values_list('menu_permissions', flat=True):
        result.update(key for key in values if key in CATALOG)
    return result


def has_permission(tenant, user_id, key):
    return key in permissions(tenant, user_id)


VIEW_PERMISSIONS = {
    'TicketExportView': 'ticket_export',
    **dict.fromkeys(['RoleView', 'RoleDetailView', 'RoleUserView'], 'role_manage'),
    **dict.fromkeys(['UserView', 'UserDetailView', 'UserResetPasswordView', 'UserRoleView', 'DeptView', 'DeptDetailView',
        'DeptParentDeptView', 'RegistrationPolicyView'], 'user_manage'),
    **dict.fromkeys(['ApplicationView', 'ApplicationDetailView', 'ApplicationWorkflowPermissionListView'], 'setting_application'),
    'TenantDetailView': 'setting_tenant',
    **dict.fromkeys(['NotificationView', 'NotificationDetailView', 'NotificationTestView'], 'setting_notification'),
    **dict.fromkeys(['AuthConfigView', 'AuthConfigDetailView'], 'setting_authentication'),
    **dict.fromkeys(['MailSettingsView', 'SmtpSettingsView', 'SMTPSettingsView', 'MailConfigView'], 'setting_mail'),
    **dict.fromkeys(['WorkflowView', 'WorkflowVersionsView', 'WorkflowVersionDetailView', 'WorkflowDetailView',
        'WorkflowDraftsView', 'WorkflowDraftDetailView', 'WorkflowBranchPreviewView', 'WorkflowLifecycleView', 'WorkflowChildMappingPreviewView'], 'workflow_manage'),
}


def permission_for_request(request, view_name=''):
    path = request.path.rstrip('/')
    # Lookups used while applying/approving tickets remain available to ordinary users.
    if view_name == 'SimpleNotificationView':
        return 'workflow_manage'
    if view_name == 'SimpleRolesView' and request.GET.get('kind') == 'menu':
        return 'role_manage'
    if view_name in VIEW_PERMISSIONS:
        return VIEW_PERMISSIONS[view_name]
    if path.endswith('/tickets') and request.method == 'GET':
        return {'view': 'ticket_view', 'intervene': 'ticket_intervene', 'all': 'ticket_all'}.get(request.GET.get('category'))
    if '/manage/mail' in path or '/manage/smtp' in path:
        return 'setting_mail'
    return None


def check_request(request, view_name):
    # Service applications retain their existing app-scoped authorization.
    if request.META.get('HTTP_APPNAME') != 'loonflow':
        return
    key = permission_for_request(request, view_name)
    if key and not has_permission(request.META.get('HTTP_TENANTID'), request.META.get('HTTP_USERID'), key):
        raise CustomCommonException('没有此菜单及操作权限：' + CATALOG[key])
    if view_name == 'RegistrationPolicyView' and request.method == 'PATCH' and 'smtp' in json.loads(request.body or '{}'):
        if not has_permission(request.META.get('HTTP_TENANTID'), request.META.get('HTTP_USERID'), 'setting_mail'):
            raise CustomCommonException('修改邮件服务需要邮件服务权限')


def protect_tenant_targets(request, view_name, kwargs):
    if request.META.get('HTTP_APPNAME') != 'loonflow' or view_name not in VIEW_PERMISSIONS:
        return
    from apps.account.models import Dept, Application
    from apps.workflow.models import Record as Workflow, Version
    tenant = request.META.get('HTTP_TENANTID')
    for key, model in [('user_id', User), ('role_id', Role), ('dept_id', Dept), ('application_id', Application), ('workflow_id', Workflow), ('version_id', Version)]:
        if kwargs.get(key) and not model.objects.filter(tenant_id=tenant, id=kwargs[key]).exists():
            raise CustomCommonException('操作对象不存在或不属于当前组织')
    if view_name == 'TenantDetailView' and str(kwargs.get('tenant_id')) != str(tenant):
        raise CustomCommonException('不能管理其他组织的设置')
    if kwargs.get('application_id') and Application.objects.filter(tenant_id=tenant, id=kwargs['application_id'], type='admin').exists():
        if not User.objects.filter(tenant_id=tenant, id=request.META.get('HTTP_USERID'), type='admin', is_active=True).exists():
            raise CustomCommonException('仅超级管理员可以访问管理员应用')
    if request.method in ('POST', 'PATCH', 'DELETE'):
        data = json.loads(request.body or '{}')
        for key, model in [('user_id_list', User), ('role_id_list', Role), ('dept_id_list', Dept), ('application_id_list', Application)]:
            if key in data and model.objects.filter(tenant_id=tenant, id__in=data[key]).count() != len(set(data[key])):
                raise CustomCommonException('选择的人员、角色或部门不属于当前组织')


def protect_account_changes(request, view_name, kwargs):
    if request.META.get('HTTP_APPNAME') != 'loonflow' or request.method in ('GET', 'HEAD', 'OPTIONS'):
        return
    tenant, actor = request.META.get('HTTP_TENANTID'), request.META.get('HTTP_USERID')
    if view_name in ('UserView', 'UserDetailView', 'UserResetPasswordView'):
        body = json.loads(request.body or '{}')
        user_ids = list(body.get('user_id_list') or []) + ([kwargs['user_id']] if kwargs.get('user_id') else [])
        if User.objects.filter(tenant_id=tenant, id__in=user_ids).count() != len(set(user_ids)):
            raise CustomCommonException('用户不存在或不属于当前组织')
    if User.objects.filter(tenant_id=tenant, id=actor, type='admin', is_active=True).exists():
        return
    if view_name not in ('UserView', 'UserDetailView', 'UserResetPasswordView', 'ApplicationView', 'ApplicationDetailView'):
        return
    data = json.loads(request.body or '{}')
    if view_name.startswith('Application'):
        from apps.account.models import Application
        ids = list(data.get('application_id_list') or []) + ([kwargs['application_id']] if kwargs.get('application_id') else [])
        if Application.objects.filter(tenant_id=tenant, id__in=ids).count() != len(set(ids)):
            raise CustomCommonException('应用不存在或不属于当前组织')
        if data.get('type') == 'admin' or Application.objects.filter(tenant_id=tenant, id__in=ids, type='admin').exists():
            raise CustomCommonException('仅超级管理员可以维护管理员应用')
        return
    targets = list(data.get('user_id_list') or []) + ([kwargs['user_id']] if kwargs.get('user_id') else [])
    if data.get('type') == 'admin' or User.objects.filter(tenant_id=tenant, id__in=targets, type='admin').exists():
        raise CustomCommonException('仅超级管理员可以维护超级管理员账号')
    if 'role_id_list' in data and not has_permission(tenant, actor, 'role_manage'):
        requested = set(str(value) for value in data['role_id_list'])
        menu_roles = set(str(value) for value in Role.objects.filter(tenant_id=tenant, kind='menu', id__in=requested).values_list('id', flat=True))
        existing = set(str(value) for value in UserRole.objects.filter(tenant_id=tenant, user_id=kwargs.get('user_id'), role__kind='menu').values_list('role_id', flat=True)) if kwargs.get('user_id') else set()
        if menu_roles != existing:
            raise CustomCommonException('分配或撤销菜单角色需要角色管理权限')
