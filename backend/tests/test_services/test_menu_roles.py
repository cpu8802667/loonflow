import importlib
import json
from unittest.mock import patch
from django.apps import apps
from django.test import TestCase, RequestFactory
from apps.account.models import Tenant, User, Role, UserRole
from apps.workflow.models import Record as Workflow, Version, BasicInfo, Permission, Node
from apps.ticket.models import Record as Ticket, User as TicketUser
from apps.account.views import RoleView, RoleDetailView, UserView, MyMenuPermissionsView, SimpleRolesView
from apps.account.self_service_views import RegistrationPolicyView, SMTPSettingsView
from service.account.account_role_service import account_role_service_ins as roles
from service.permission.menu_permission import permissions, CATALOG
from service.ticket.ticket_base_service import ticket_base_service_ins as tickets
from service.ticket.superadmin_edit import require_superadmin
from service.workflow.workflow_node_service import workflow_node_service_ins
from service.workflow.workflow_permission_service import workflow_permission_service_ins
from service.exception.custom_common_exception import CustomCommonException


class MenuRoleTests(TestCase):
    def setUp(self):
        self.tenant = Tenant.objects.create(name='Menu roles')
        self.admin = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='admin@roles.test', type='admin')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='User', email='user@roles.test', type='normal')
        self.worker = User.objects.create(tenant_id=self.tenant.id, name='Worker', email='worker@roles.test', type='normal')
        self.ticket_role = Role.objects.create(tenant_id=self.tenant.id, name='Approvers')
        self.workflow = Workflow.objects.create(tenant_id=self.tenant.id)
        self.version = Version.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, name='v1', type='default')
        BasicInfo.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version, name='Test', description='')
        self.ticket = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.worker.id,
            workflow=self.workflow, workflow_version=self.version, title='test', act_state='on_going')
        self.factory = RequestFactory()

    def grant_menu(self, *keys, user=None):
        role = Role.objects.create(tenant_id=self.tenant.id, name='Menu', kind='menu', menu_permissions=list(keys))
        UserRole.objects.create(tenant_id=self.tenant.id, user=user or self.user, role=role)
        return role

    def request(self, view, method='get', data=None, user=None, path='/', **kwargs):
        actor = user or self.user
        metadata = {'HTTP_TENANTID': str(self.tenant.id), 'HTTP_USERID': str(actor.id), 'HTTP_APPNAME': 'loonflow', 'HTTP_EMAIL': actor.email}
        request = self.factory.get(path, data or {}, **metadata) if method == 'get' else getattr(self.factory, method)(path,
            json.dumps(data or {}), content_type='application/json', **metadata)
        return json.loads(view.as_view()(request, **kwargs).content)

    def test_default_user_keeps_own_related_and_duty_without_menu_roles(self):
        self.assertEqual(permissions(self.tenant.id, self.user.id), set())
        TicketUser.objects.create(tenant_id=self.tenant.id, ticket=self.ticket, user=self.user, as_assignee=True)
        for category in ['duty', 'relation']:
            result = tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id), category=category, app_name='loonflow')
            self.assertEqual(result['paginator_info']['total'], 1)
        self.assertTrue(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))
        for category in ['view', 'intervene', 'all']:
            with self.assertRaises(CustomCommonException): tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id), category=category, app_name='loonflow')
        self.assertEqual(self.request(MyMenuPermissionsView)['data']['permissions'], [])

    def test_menu_capability_and_workflow_scope_are_both_required(self):
        self.grant_menu('ticket_view')
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))
        self.assertEqual(tickets.get_ticket_list(tenant_id=self.tenant.id, user_id=str(self.user.id), category='view', app_name='loonflow')['paginator_info']['total'], 0)
        Permission.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            permission='view', target_type='user', target=str(self.user.id))
        self.assertTrue(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))
        UserRole.objects.filter(tenant_id=self.tenant.id, user=self.user).delete()
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))

    def test_roles_are_separate_and_menu_role_cannot_be_approval_role(self):
        menu = self.grant_menu('role_manage')
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=self.ticket_role)
        self.assertEqual(roles.get_role_user_id_list(self.tenant.id, self.ticket_role.id), [str(self.user.id)])
        self.assertEqual(roles.get_role_user_id_list(self.tenant.id, menu.id), [])
        with self.assertRaises(CustomCommonException): workflow_node_service_ins.validate_ticket_roles(self.tenant.id,
            [{'props': {'assignee_type': 'roles', 'assignee': str(menu.id)}}])
        with self.assertRaises(CustomCommonException): workflow_permission_service_ins.update_workflow_permission(
            self.tenant.id, self.workflow.id, self.version.id, self.admin.id, {'viewer_role_id_list': [str(menu.id)]})
        result = self.request(SimpleRolesView)
        self.assertEqual([item['id'] for item in result['data']['role_info_list']], [str(self.ticket_role.id)])

    def test_delegated_role_management_validates_catalog_kind_and_tenant(self):
        self.grant_menu('role_manage')
        result = self.request(RoleView, 'post', {'name': 'View menu', 'kind': 'menu', 'menu_permissions': ['ticket_view']})
        self.assertEqual(result['code'], 0)
        role_id = result['data']['role_id']
        self.assertEqual(Role.objects.get(id=role_id).kind, 'menu')
        self.assertEqual(self.request(RoleView, 'post', {'name': 'Bad', 'kind': 'ticket', 'menu_permissions': ['ticket_view']})['code'], -1)
        self.assertEqual(self.request(RoleView, 'post', {'name': 'Bad', 'kind': 'menu', 'menu_permissions': ['superadmin']})['code'], -1)
        self.assertEqual(self.request(RoleDetailView, 'patch', {'name': 'Change', 'kind': 'ticket'}, role_id=role_id)['code'], -1)
        foreign = Tenant.objects.create(name='Other')
        foreign_role = Role.objects.create(tenant_id=foreign.id, name='Foreign')
        self.assertEqual(self.request(RoleDetailView, role_id=str(foreign_role.id))['code'], -1)

    def test_menu_roles_never_grant_superadmin_or_allow_promoting_user(self):
        self.grant_menu(*CATALOG)
        self.assertEqual(permissions(self.tenant.id, self.user.id), set(CATALOG))
        with self.assertRaises(CustomCommonException): require_superadmin(self.tenant.id, self.user.id)
        before = User.objects.count()
        self.assertEqual(self.request(UserView, 'post', {'name': 'forged', 'email': 'forged@test.com', 'type': 'admin', 'is_active': True})['code'], -1)
        self.assertEqual(User.objects.count(), before)
        self.user.refresh_from_db(); self.assertEqual(self.user.type, 'normal')

    def test_smtp_and_registration_are_separate_permissions(self):
        self.grant_menu('setting_mail')
        self.assertEqual(self.request(SMTPSettingsView)['code'], 0)
        self.assertEqual(self.request(RegistrationPolicyView, 'patch', {'allow_registration': True})['code'], -1)
        UserRole.objects.filter(user=self.user).delete()
        self.grant_menu('user_manage')
        self.assertEqual(self.request(SMTPSettingsView)['code'], -1)
        self.assertEqual(self.request(RegistrationPolicyView, 'patch', {'allow_registration': True})['code'], 0)
        self.assertEqual(self.request(RegistrationPolicyView, 'patch', {'allow_registration': True, 'smtp': {}})['code'], -1)

    def test_workflow_menu_can_manage_config_without_implicit_ticket_view(self):
        self.grant_menu('workflow_manage')
        from apps.workflow.views import WorkflowView
        result = self.request(WorkflowView, data={'include_drafts': '1'})
        self.assertEqual(result['code'], 0)
        self.assertEqual(result['data']['total'], 1)
        self.assertFalse(tickets.ticket_view_permission_check(self.tenant.id, self.ticket.id, self.user.id))

    def test_user_token_cannot_spoof_service_application_to_bypass_menu_permission(self):
        from service.permission.app_permission import AppPermissionCheck
        request = self.factory.get('/api/v1.0/accounts/roles', HTTP_AUTHORIZATION='Bearer test', HTTP_APPNAME='forged-admin-app')
        with patch.object(AppPermissionCheck, 'resolve_user_from_authorization_header', return_value=self.user):
            AppPermissionCheck(lambda req: None).process_request(request)
        self.assertEqual(request.META['HTTP_APPNAME'], 'loonflow')
        self.assertEqual(json.loads(RoleView.as_view()(request).content)['code'], -1)

    def test_application_manager_cannot_read_admin_application_token(self):
        from apps.account.models import Application
        from apps.account.views import ApplicationView, ApplicationDetailView
        self.grant_menu('setting_application')
        app = Application.objects.create(tenant_id=self.tenant.id, name='Admin app', type='admin', token='admin-app-secret')
        response = self.request(ApplicationView)
        self.assertEqual(response['code'], 0)
        self.assertNotIn('admin-app-secret', json.dumps(response))
        self.assertEqual(response['data']['total'], 0)
        self.assertEqual(self.request(ApplicationDetailView, application_id=str(app.id))['code'], -1)

    def test_legacy_migration_preserves_ticket_roles_and_provisions_menu_access(self):
        legacy = User.objects.create(tenant_id=self.tenant.id, name='Legacy', email='legacy@test.com', type='workflow_admin')
        UserRole.objects.create(tenant_id=self.tenant.id, user=self.user, role=self.ticket_role)
        Permission.objects.create(tenant_id=self.tenant.id, workflow=self.workflow, version=self.version,
            permission='view', target_type='role', target=str(self.ticket_role.id))
        importlib.import_module('apps.account.migrations.0007_migrate_legacy_menu_access').migrate_access(apps, None)
        self.ticket_role.refresh_from_db(); self.assertEqual(self.ticket_role.kind, 'ticket')
        self.assertIn('ticket_view', permissions(self.tenant.id, self.user.id))
        self.assertIn('workflow_manage', permissions(self.tenant.id, legacy.id))

    def test_export_grant_is_independent_and_scoped(self):
        from apps.ticket.export_view import TicketExportView
        self.assertNotEqual(self.request(TicketExportView)['code'], 0)
        self.grant_menu('ticket_export')
        self.assertEqual(self.request(TicketExportView,'post',{'preview':True})['data']['count'],0)
        TicketUser.objects.create(tenant_id=self.tenant.id,ticket=self.ticket,user=self.user,as_creator=True)
        self.assertEqual(self.request(TicketExportView,'post',{'preview':True})['data']['count'],1)

    def test_export_columns_csv_and_sensitive_exclusion(self):
        import csv, io
        from apps.ticket.export_view import TicketExportView
        from apps.workflow.models import Component
        from apps.ticket.models import CustomField
        for kind in ['select','sensitive']:
            Component.objects.create(tenant_id=self.tenant.id,workflow=self.workflow,version=self.version,
                parent_component=None,component_key=kind,component_name=kind,type=kind,order_id=1,props={'options':[{'key':'a','label':'A label'}]},layout={})
            CustomField.objects.create(tenant_id=self.tenant.id,ticket=self.ticket,field_key=kind,field_type=kind,common_value='a')
        Ticket.objects.filter(id=self.ticket.id).update(title='=1+1')
        result=self.request(TicketExportView,'post',{'preview':True},user=self.admin)['data']
        self.assertEqual(len(result['fields']),1)
        key=result['fields'][0]['id']
        self.assertNotEqual(self.request(TicketExportView,'post',{'custom':[key.replace('select','sensitive')]},user=self.admin)['code'],0)
        req=self.factory.post('/',json.dumps({'basic':['title'],'custom':[key]}),content_type='application/json',
            HTTP_TENANTID=str(self.tenant.id),HTTP_USERID=str(self.admin.id),HTTP_APPNAME='loonflow')
        response=TicketExportView.as_view()(req)
        rows=list(csv.reader(io.StringIO(response.content.decode('utf-8-sig'))))
        self.assertEqual(rows[1],["'=1+1",'A label'])

    def test_import_never_replaces_an_existing_version(self):
        from service.workflow.workflow_base_service import WorkflowBaseService
        with self.assertRaisesRegex(CustomCommonException,'导入新版不能覆盖'):
            WorkflowBaseService.update_workflow(self.admin.id,self.tenant.id,self.workflow.id,
                {'import_as_new_version':True,'advanced_schema':{'permission_info':{'admin_id_list':[str(self.admin.id)]}},'basic_info':{'name':'Imported','version':'v1'}})
        self.assertEqual(BasicInfo.objects.get(workflow=self.workflow).name,'Test')

    def test_import_admin_role_is_dynamic_and_does_not_grant_menu(self):
        info = {'admin_role_id_list':[str(self.ticket_role.id)]}
        membership = UserRole.objects.create(tenant_id=self.tenant.id,user=self.user,role=self.ticket_role)
        service = workflow_permission_service_ins
        service.validate_import_admins(self.tenant.id, info)
        service.add_workflow_permission(self.tenant.id,self.workflow.id,self.version.id,self.admin.id,info)
        self.assertEqual(service.get_workflow_fd_permission(self.tenant.id,self.workflow.id,self.version.id)['admin_role_id_list'],info['admin_role_id_list'])
        self.assertNotIn('workflow_manage',permissions(self.tenant.id,self.user.id))
        self.assertTrue(service.permission_grants(self.tenant.id,self.user.id,'admin').exists())
        membership.delete()
        self.assertFalse(service.permission_grants(self.tenant.id,self.user.id,'admin').exists())
        with self.assertRaises(CustomCommonException):
            service.validate_import_admins(self.tenant.id,info)
