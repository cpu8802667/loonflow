from apps.manage.views import NotificationTestView
from apps.manage.component_views import ComponentPolicyView
from apps.ticket.timing_views import TimingSettingsView, TimingReportView
from apps.ticket.sla_views import SLAServiceView
from django.urls import path
from apps.manage.views import index, CommonConfigView, NotificationView, SimpleNotificationView, NotificationDetailView
from apps.manage.auth_views import (
    AuthConfigView,
    AuthConfigDetailView,
    AuthLoginView,
    AuthWecomAuthView,
    AuthWecomCallbackView,
    AuthMicrosoftOidcAuthView,
    AuthMicrosoftOidcCallbackView,
)

from .identity_views import Sources, ExternalLogin, enterprise_callback

urlpatterns = [
    path("/auth/enterprise", enterprise_callback),
    path("/identity_sources", Sources.as_view()),
    path("/auth/external", ExternalLogin.as_view()),
    path('/sla/services', SLAServiceView.as_view()),
    path('/timing', TimingSettingsView.as_view()),
    path('/timing/report', TimingReportView.as_view()),
    path('/component_policy', ComponentPolicyView.as_view()),
    path("/notifications/<str:notification_id>/test", NotificationTestView.as_view()),
    path("", index),
    path("/common", CommonConfigView.as_view()),
    path("/notifications", NotificationView.as_view()),
    path("/simple_notifications", SimpleNotificationView.as_view()),
    path("/notifications/<str:notification_id>", NotificationDetailView.as_view()),
    # Auth 配置管理
    path("/auth_configs", AuthConfigView.as_view()),
    path("/auth_configs/<str:config_id>", AuthConfigDetailView.as_view()),
    # Auth 登录
    path("/auth/login", AuthLoginView.as_view()),
    path("/auth/wecom/auth", AuthWecomAuthView.as_view()),
    path("/auth/wecom/callback", AuthWecomCallbackView.as_view()),
    path("/auth/microsoft_oidc/auth", AuthMicrosoftOidcAuthView.as_view()),
    path("/auth/microsoft_oidc/callback", AuthMicrosoftOidcCallbackView.as_view()),
]
