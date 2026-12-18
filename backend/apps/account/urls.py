from apps.account.self_service_views import PublicAccountView, RegistrationPolicyView
from apps.account.self_service_views import SMTPSettingsView
from apps.account.views import MyMenuPermissionsView
from apps.account.leave_views import LeaveTakeoverView
from django.urls import path
from apps.account.views import UserView, UserDetailView, RoleView, DeptView, UserRoleView, RoleUserView, \
    UserResetPasswordView, RoleDetailView, \
    DeptDetailView, SimpleUsersView, UserChangePasswordView, DeptPathsView,DeptPathView,\
    DeptTreeView, UserProfileView, SimpleRolesView, ApplicationView, SimpleApplicationView, \
    ApplicationDetailView, TenantDetailView, TenantDomainView, DeptParentDeptView, ApplicationWorkflowPermissionListView, \
    PersonalAccessTokenListView, PersonalAccessTokenDetailView
 
urlpatterns = [
    path('/leave_takeover', LeaveTakeoverView.as_view()),
    path('/users/<str:user_id>/leave_takeover', LeaveTakeoverView.as_view()),
    path('/my_menu_permissions', MyMenuPermissionsView.as_view()),
    path('/smtp_settings', SMTPSettingsView.as_view()),
    path('/public/options', PublicAccountView.as_view()),
    path('/public/<str:operation>', PublicAccountView.as_view()),
    path('/registration_policy', RegistrationPolicyView.as_view()),
    path('/users', UserView.as_view()),
    path('/personal_access_tokens', PersonalAccessTokenListView.as_view()),
    path('/personal_access_tokens/<str:token_id>', PersonalAccessTokenDetailView.as_view()),
    path('/my_profile', UserProfileView.as_view()),
    path('/simple_users', SimpleUsersView.as_view()),
    path('/users/change_password', UserChangePasswordView.as_view()),
    path('/users/<str:user_id>', UserDetailView.as_view()),
    path('/users/<str:user_id>/roles', UserRoleView.as_view()),
    path('/users/<str:user_id>/reset_password', UserResetPasswordView.as_view()),
    path('/roles', RoleView.as_view()),
    path('/roles/<str:role_id>', RoleDetailView.as_view()),
    path('/simple_roles', SimpleRolesView.as_view()),
    path('/roles/<str:role_id>/users', RoleUserView.as_view()),
    path('/depts_tree', DeptTreeView.as_view()),
    path('/dept_paths', DeptPathsView.as_view()),
    path('/dept_paths/<str:dept_id>', DeptPathView.as_view()),
    path('/depts', DeptView.as_view()),
    path('/depts/<str:dept_id>', DeptDetailView.as_view()),
    path('/depts/<str:dept_id>/parent_dept', DeptParentDeptView.as_view()),
    path('/applications', ApplicationView.as_view()),
    path('/applications/<str:application_id>', ApplicationDetailView.as_view()),
    path('/applications/<str:application_id>/workflows', ApplicationWorkflowPermissionListView.as_view()),
    path('/simple_applications', SimpleApplicationView.as_view()),
    path('/tenants/by_domain', TenantDomainView.as_view()),
    path('/tenants/<str:tenant_id>', TenantDetailView.as_view())
]
