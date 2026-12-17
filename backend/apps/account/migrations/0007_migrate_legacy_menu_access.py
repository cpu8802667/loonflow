from django.db import migrations
from uuid import UUID


def migrate_access(apps, schema_editor):
    User = apps.get_model('account', 'User')
    Role = apps.get_model('account', 'Role')
    UserRole = apps.get_model('account', 'UserRole')
    Permission = apps.get_model('workflow', 'Permission')
    Dept = apps.get_model('account', 'Dept')
    UserDept = apps.get_model('account', 'UserDept')
    for tenant in User.objects.values_list('tenant_id', flat=True).distinct():
        grants = {'workflow_manage': set(User.objects.filter(tenant_id=tenant, type='workflow_admin').values_list('id', flat=True)),
                  'ticket_view': set(), 'ticket_intervene': set()}
        parents = {str(key): str(parent) for key, parent in Dept.objects.filter(tenant_id=tenant).values_list('id', 'parent_dept_id')}
        for item in Permission.objects.filter(tenant_id=tenant, permission__in=['view', 'admin', 'dispatcher', 'intervene']):
            try:
                UUID(str(item.target))
            except (ValueError, TypeError):
                continue
            members = set()
            if item.target_type == 'user':
                members.update(User.objects.filter(tenant_id=tenant, id=item.target).values_list('id', flat=True))
            elif item.target_type == 'role':
                members.update(UserRole.objects.filter(tenant_id=tenant, role_id=item.target).values_list('user_id', flat=True))
            elif item.target_type == 'dept':
                departments = {str(item.target)}
                while True:
                    expanded = departments | {key for key, parent in parents.items() if parent in departments}
                    if expanded == departments:
                        break
                    departments = expanded
                members.update(UserDept.objects.filter(tenant_id=tenant, dept_id__in=departments).values_list('user_id', flat=True))
            grants['ticket_view'].update(members)
            if item.permission in ('admin', 'dispatcher', 'intervene'):
                grants['ticket_intervene'].update(members)
        names = {'workflow_manage': '流程管理（兼容原权限）', 'ticket_view': '工单查看（兼容原权限）', 'ticket_intervene': '工单干预（兼容原权限）'}
        for key, ids in grants.items():
            if not ids:
                continue
            role = Role.objects.create(tenant_id=tenant, name=names[key], kind='menu', menu_permissions=[key], description='由历史权限迁移创建；数据范围仍由工作流授权决定')
            UserRole.objects.bulk_create([UserRole(tenant_id=tenant, role_id=role.id, user_id=user) for user in ids])


class Migration(migrations.Migration):
    dependencies = [('account', '0006_role_kinds'), ('workflow', '0006_alter_permission_permission_and_more')]
    operations = [migrations.RunPython(migrate_access, migrations.RunPython.noop)]
