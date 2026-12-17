import json
import logging
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from apps.loon_base_view import BaseView
from apps.account.models import Tenant
from service.account import self_service as service
from service.format_response import api_response
from service.exception.custom_common_exception import CustomCommonException
from service.permission.user_permission import user_permission_check

logger = logging.getLogger('django')

class PublicAccountView(BaseView):
    def get(self, request):
        try:
            tenant = service.tenant_for_domain(request.GET.get('domain', request.get_host().split(':')[0]))
            return api_response(0, '', dict(allow_registration=service.registration_enabled(tenant), email_ready=service.mail_ready(tenant)))
        except Exception:
            return api_response(-1, '无法加载账号服务配置', {})

    def post(self, request, operation):
        try:
            data = json.loads(request.body)
            tenant = service.tenant_for_domain(data.get('domain', request.get_host().split(':')[0]))
            if operation == 'code':
                service.request_code(tenant, data.get('email'), data.get('purpose'), request.META.get('REMOTE_ADDR', ''))
                return api_response(0, '如果邮箱可用，验证码将发送至该邮箱，请查收', {})
            if operation not in ('register', 'reset'):
                raise CustomCommonException('操作无效')
            service.complete(tenant, data, operation)
            return api_response(0, '注册成功，请登录' if operation == 'register' else '密码已重置，请重新登录', {})
        except (CustomCommonException, ValidationError) as exc:
            return api_response(-1, '；'.join(exc.messages) if isinstance(exc, ValidationError) else str(exc), {})
        except (ValueError, TypeError, IntegrityError):
            return api_response(-1, '输入无效或账号已存在', {})
        except Exception:
            logger.error('Account self-service operation failed', exc_info=True)
            return api_response(-1, '操作失败，请检查邮件服务或稍后重试', {})

class SMTPSettingsView(BaseView):
    @user_permission_check('admin')
    def get(self, request):
        tenant = Tenant.objects.get(id=request.META['HTTP_TENANTID'])
        return api_response(0, '', {'smtp': service.smtp_public(tenant), 'email_ready': service.mail_ready(tenant)})

    @user_permission_check('admin')
    def patch(self, request):
        data = json.loads(request.body)
        try:
            with transaction.atomic():
                tenant = Tenant.objects.select_for_update().get(id=request.META['HTTP_TENANTID'])
                service.update_smtp(tenant, data['smtp'])
                tenant.save(update_fields=['label', 'updated_at'])
            return api_response(0, '邮件配置已保存', {})
        except (ValidationError, ValueError, TypeError, KeyError):
            return api_response(-1, '邮件配置无效', {})


class RegistrationPolicyView(BaseView):
    @user_permission_check('admin')
    def get(self, request):
        tenant = Tenant.objects.get(id=request.META['HTTP_TENANTID'])
        return api_response(0, '', dict(allow_registration=service.registration_enabled(tenant), email_ready=service.mail_ready(tenant), smtp=service.smtp_public(tenant)))

    @user_permission_check('admin')
    def patch(self, request):
        data = json.loads(request.body)
        if type(data.get('allow_registration')) is not bool:
            return api_response(-1, '注册开关必须为布尔值', {})
        with transaction.atomic():
            tenant = Tenant.objects.select_for_update().get(id=request.META['HTTP_TENANTID'])
            if 'smtp' in data:
                try:
                    service.update_smtp(tenant, data['smtp'])
                except (ValidationError, ValueError, TypeError) as exc:
                    return api_response(-1, '；'.join(exc.messages) if isinstance(exc, ValidationError) else '邮件配置无效', {})
            tenant.label = {**(tenant.label or {}), 'allow_registration': data['allow_registration']}
            tenant.save(update_fields=['label', 'updated_at'])
        return api_response(0, '注册设置已保存', dict(allow_registration=data['allow_registration']))
