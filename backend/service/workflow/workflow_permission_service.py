
from apps.workflow.models import Permission as WorkflowPermission
from apps.account.models import User, Role, Dept, UserRole
from django.db.models import Q
from django.db import transaction
from uuid import UUID
from service.account.account_user_service import account_user_service_ins
from service.base_service import BaseService
from service.exception.custom_common_exception import CustomCommonException
from service.util.archive_service import archive_service_ins


class WorkflowPermissionService(BaseService):

    @staticmethod
    def validate_import_admins(tenant, info):
        if not isinstance(info, dict):
            raise CustomCommonException('管理员配置格式无效')
        def ids(key):
            raw = info.get(key, [])
            if not isinstance(raw, list):
                raise CustomCommonException('管理员配置必须为列表')
            try:
                return {UUID(str(item)) for item in raw}
            except ValueError:
                raise CustomCommonException('管理员标识无效，请重新选择')
        users, roles = ids('admin_id_list'), ids('admin_role_id_list')
        if not users and not roles:
            raise CustomCommonException('请至少指定一名目标环境管理员或一个管理员角色')
        if User.objects.filter(tenant_id=tenant, id__in=users, is_active=True).count() != len(users):
            raise CustomCommonException('管理员不存在、已停用或不属于当前租户，请重新选择')
        valid_roles = Role.objects.filter(tenant_id=tenant, id__in=roles, kind='ticket')
        if valid_roles.count() != len(roles):
            raise CustomCommonException('请选择当前租户有效的工单角色，不能使用菜单角色')
        members = UserRole.objects.filter(tenant_id=tenant, role_id__in=roles, user__tenant_id=tenant,
                                          user__is_active=True).values_list('role_id', flat=True)
        if roles - set(members):
            raise CustomCommonException('所选管理员角色中存在没有启用成员的角色，请补充成员或重新选择')

    PERMISSION_FIELDS = {
        'admin_id_list': ('admin', 'user'),
        'admin_role_id_list': ('admin', 'role'),
        'dispatcher_id_list': ('dispatcher', 'user'),
        'dispatcher_role_id_list': ('dispatcher', 'role'),
        'viewer_id_list': ('view', 'user'),
        'viewer_role_id_list': ('view', 'role'),
        'viewer_dept_id_list': ('view', 'dept'),
    }

    @classmethod
    @transaction.atomic
    def add_workflow_permission(cls, tenant_id, workflow_id, version_id, operator_id, permission_info):
        return cls.update_workflow_permission(tenant_id, workflow_id, version_id, operator_id, permission_info)

    @classmethod
    def add_workflow_app_permission(cls, tenant_id: str, workflow_id: str, version_id: str, operator_id: str, authorized_app_id_list:list): 
        """
        add workflow app permission
        :param tenant_id:
        :param workflow_id:
        :param operator_id:
        :param authorized_app_id_list:
        :return:
        """
        permission_create_list = []
        for authorized_app_id in authorized_app_id_list:
            permission_create = WorkflowPermission(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id,
                                                   permission="api", target_type="app", target=authorized_app_id,
                                                   creator_id=operator_id)
            permission_create_list.append(permission_create)
        WorkflowPermission.objects.bulk_create(permission_create_list)
        return True
    @classmethod
    def get_workflow_fd_permission(cls, tenant_id, workflow_id, version_id):
        rows = list(WorkflowPermission.objects.filter(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id))
        return {key: list(dict.fromkeys(row.target for row in rows if (('dispatcher' if row.permission == 'intervene' else row.permission), row.target_type) == pair))
                for key, pair in cls.PERMISSION_FIELDS.items()}

    @classmethod
    def get_workflow_fd_authorized_app_id_list(cls, tenant_id: str, workflow_id: str, version_id: str):
        """
        get workflow full definition permission list
        :param tenant_id:
        :param workflow_id:
        :param version_id:
        :return:
        """
        permission_queryset = WorkflowPermission.objects.filter(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id, permission="api").all()
        authorized_app_id_list = [permission.target for permission in permission_queryset]
        return authorized_app_id_list

    @classmethod
    def get_user_permission_workflow_id_list(cls, tenant_id, user_id: str) -> list:
        """
        get user permission workflow id list
        :param user_id:
        :return:
        """
        return cls.permission_grants(tenant_id, user_id, 'admin').filter(
            version__type='default').values_list('workflow_id', flat=True)

    @classmethod
    def app_workflow_permission_check(cls, tenant_id: str, workflow_id: str, version_id: str, app_name: str) -> bool:
        """
        check whether app has permission for workflow
        :param tenant_id:
        :param workflow_id:
        :param app_name:
        :return:
        """
        from service.workflow.workflow_base_service import workflow_base_service_ins

        if app_name == "loonflow" and workflow_base_service_ins.get_workflow_record_by_id(tenant_id, workflow_id):
            return True
        if not version_id:
            permission_queryset = WorkflowPermission.objects.filter(workflow_id=workflow_id, tenant_id=tenant_id, permission="api", type='default', target=app_name).all()
        else:
            permission_queryset = WorkflowPermission.objects.filter(workflow_id=workflow_id, tenant_id=tenant_id, version_id=version_id, permission="api", target=app_name).all()
        if permission_queryset:
            return True
        raise CustomCommonException("app has no permission to this workflow")

    @classmethod
    def permission_grants(cls, tenant_id, user_id, permission):
        # Membership is evaluated on every request, so revocation is immediate.
        if not User.objects.filter(tenant_id=tenant_id, id=user_id, is_active=True).exists():
            return WorkflowPermission.objects.none()
        roles = UserRole.objects.filter(tenant_id=tenant_id, user_id=user_id, role__tenant_id=tenant_id, role__kind='ticket').values_list('role_id', flat=True)
        subject = Q(target_type='user', target=str(user_id)) | Q(target_type='role', target__in=[str(v) for v in roles])
        kinds = ['admin', 'dispatcher', 'intervene'] if permission in ('dispatcher', 'intervene') else [permission]
        if permission == 'view':
            kinds = ['view', 'admin', 'dispatcher', 'intervene']
            departments = account_user_service_ins.get_user_parent_dept_id_list(tenant_id, user_id)
            subject |= Q(permission='view', target_type='dept', target__in=[str(v) for v in departments])
        return WorkflowPermission.objects.filter(tenant_id=tenant_id, permission__in=kinds).filter(subject)

    @classmethod
    def user_workflow_permission_check(cls, tenant_id, workflow_id, version_id, user_id, permission):
        return cls.permission_grants(tenant_id, user_id, permission).filter(workflow_id=workflow_id, version_id=version_id).exists()

    @classmethod
    def get_workflow_id_list_by_permission(cls, permission:str, user_type:str, user:str):
        if user_type not in ['app', 'user', 'department']:
            return False, 'user type is invalid'

        if not user:
            if user_type == 'app':
                raise CustomCommonException('app_name is not provided')
            if user_type == 'user':
                raise CustomCommonException('user is not provided')
            if user_type == 'department':
                raise CustomCommonException('department is not provided')

        if user == 'loonflow':
            from apps.workflow.models import Record as WorkflowRecord
            workflow_query_set = WorkflowRecord.objects.filter().all()
            workflow_id_list = []
            for workflow_obj in workflow_query_set:
                workflow_id_list.append(workflow_obj.id)
            return workflow_id_list
        result_queryset = WorkflowPermission.objects.filter(permission=permission, target_type=user_type,
                                                                target__in=user.split(',')).all()
        workflow_id_list = [result.workflow_id for result in result_queryset]
        workflow_id_list = list(set(workflow_id_list))
        return workflow_id_list

    @classmethod
    @transaction.atomic
    def update_workflow_permission(cls, tenant_id, workflow_id, version_id, operator_id, permission_info):
        desired = set()
        for key, (permission, kind) in cls.PERMISSION_FIELDS.items():
            values = permission_info.get(key, [])
            if not isinstance(values, list):
                raise CustomCommonException('权限配置必须为列表')
            try:
                ids = {str(UUID(str(value))) for value in values}
            except (ValueError, TypeError, AttributeError):
                raise CustomCommonException('权限配置包含无效ID')
            model = {'user': User, 'role': Role, 'dept': Dept}[kind]
            valid = {str(value) for value in model.objects.filter(tenant_id=tenant_id, id__in=ids).values_list('id', flat=True)}
            if kind == 'role':
                valid = {str(value) for value in Role.objects.filter(tenant_id=tenant_id, id__in=ids, kind='ticket').values_list('id', flat=True)}
            if ids != valid:
                raise CustomCommonException('授权人员、角色或部门不存在或不属于当前组织')
            desired.update((permission, kind, value) for value in ids)
        existing = WorkflowPermission.objects.select_for_update().filter(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id).exclude(permission='api')
        retained = set()
        for row in existing:
            item = (row.permission, row.target_type, row.target)
            if item not in desired or item in retained:
                archive_service_ins.archive_record('workflow_permission', row, operator_id)
            else:
                retained.add(item)
        WorkflowPermission.objects.bulk_create([
            WorkflowPermission(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id,
                               creator_id=operator_id, permission=permission, target_type=kind, target=value)
            for permission, kind, value in desired - retained
        ])
        return True

    @classmethod
    def update_workflow_app_permission(cls, tenant_id: str, workflow_id: str, version_id: str, operator_id: str, authorized_app_id_list: list):
        """
        update workflow app permission
        :param tenant_id:
        :param workflow_id:
        :param version_id:
        :param operator_id:
        :param authorized_app_id_list:
        :return:
        """
        # todo: need delete removed permission
        exist_permission_queryset = WorkflowPermission.objects.filter(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id, permission="api").all()
        for permission_obj in exist_permission_queryset:
            if permission_obj.target not in authorized_app_id_list:
                archive_service_ins.archive_record('workflow_permission', permission_obj, operator_id)

        # todo: need add new permission
        permission_create_list = []
        for authorized_app_id in authorized_app_id_list:
            if not WorkflowPermission.objects.filter(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id, permission="api", target_type="app", target=authorized_app_id).exists():
                permission_create = WorkflowPermission(tenant_id=tenant_id, workflow_id=workflow_id, version_id=version_id,
                                                   permission="api", target_type="app", target=authorized_app_id,
                                                   creator_id=operator_id)
                permission_create_list.append(permission_create)
        WorkflowPermission.objects.bulk_create(permission_create_list)
        return True

    @classmethod
    def get_workflow_info_list_by_app_id(cls, tenant_id: str, app_id: str, search_value: str, page: int, per_page: int):
        """
        get workflow id list by app id
        :param tenant_id:
        :param app_name:
        :param search_value:
        :param page:
        :param per_page:
        :return:
        """
        permission_queryset = WorkflowPermission.objects.filter(tenant_id=tenant_id, permission="api", target_type="app", target=app_id).all()
        paginator = Paginator(permission_queryset, per_page)
        try:
            permission_result_paginator = paginator.page(page)
        except PageNotAnInteger:
            permission_result_paginator = paginator.page(1)
        except EmptyPage:
            permission_result_paginator = paginator.page(paginator.num_pages)
        permission_result_list = permission_result_paginator.object_list
        workflow_info_list = []
        for permission_result in permission_result_list:
            workflow_info_list.append(permission_result.workflow.get_dict())
        return dict(workflow_info_list=workflow_info_list, per_page=per_page, page=page, total=paginator.count)


workflow_permission_service_ins = WorkflowPermissionService()
