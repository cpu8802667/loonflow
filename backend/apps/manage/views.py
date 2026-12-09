import json
import logging
import traceback

from django.http import HttpResponse
from schema import Schema, Optional, And

from apps.loon_base_view import BaseView
from service.exception.custom_common_exception import CustomCommonException
from service.format_response import api_response
from service.manage.common_config_service import common_config_service_ins
from service.manage.notification_service import notification_service_ins
from service.permission.user_permission import user_permission_check

logger = logging.getLogger('django')


def index(request):
    """
    overview
    :param request:
    :return:
    """
    return HttpResponse("This is loonflow's api server, please view frontend page, reference: http://loonflow.readthedocs.io/")


class CommonConfigView(BaseView):
    def get(self, request, *args, **kwargs):
        """
        get common config info
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        operator_id = request.META.get('HTTP_USERID')
        tenant_id = request.META.get('HTTP_TENANTID')
        try:
            result = common_config_service_ins.get_common_config(tenant_id, operator_id)
            return api_response(0, "", dict(common_config=result))
        except CustomCommonException as e:
            return api_response(-1, {}, str(e))
        except Exception as e:
            logger.error(traceback.format_exc())
            return api_response(-1, {}, "Internal Server Error")


class NotificationView(BaseView):
    post_schema = Schema({
        "name": str,
        Optional("description"): str,
        "type": And(str, lambda n: n in ["dingtalk", "wecom", "feishu", "hook"], error="type should be dingtalk, wecom, feishu, hook"),
        "extra": dict
    })
    @user_permission_check("admin")
    def get(self, request, *args, **kwargs):
        """
        get notice list
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        tenant_id = request.META.get('HTTP_TENANTID')
        request_data = request.GET
        page = int(request_data.get('page', 1)) if request_data.get('page', 1) else 1
        per_page = int(request_data.get('per_page', 10)) if request_data.get('per_page', 10) else 10
        search_value = request.GET.get('search_value', '')
        try:
            result = notification_service_ins.get_notification_list(tenant_id, search_value, page, per_page)
        except CustomCommonException as e:
            return api_response(-1, str(e), {})
        except Exception:
            logger.error(traceback.format_exc())
            return api_response(-1, traceback.format_exc(), {})
        return api_response(0, "", result)

    @user_permission_check("admin")
    def post(self, request, *args, **kwargs):
        """
        add notice
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        operator_id = request.META.get('HTTP_USERID')
        tenant_id = request.META.get('HTTP_TENANTID')

        json_str = request.body.decode('utf-8')
        request_data_dict = json.loads(json_str)
        name = request_data_dict.get('name', '')
        description = request_data_dict.get('description', '')
        type = request_data_dict.get('type', '')
        extra = request_data_dict.get('extra', '')
        try:
            result = notification_service_ins.add_notification(tenant_id, operator_id, name, description, type, extra)
        except CustomCommonException as exc:
            return api_response(-1, str(exc), {})
        except Exception as e:
            logger.error(traceback.format_exc())
            return api_response(-1, "Internal Server Error")
        return api_response(0, "", dict(notice_id=result))

class SimpleNotificationView(BaseView):
    @user_permission_check("workflow_admin")
    def get(self, request, *args, **kwargs):
        """
        get simple notice list. only return basic info. can be used for select as notice for workflow
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        tenant_id = request.META.get('HTTP_TENANTID')
        request_data = request.GET
        page = int(request_data.get('page', 1)) if request_data.get('page', 1) else 1
        per_page = int(request_data.get('per_page', 10)) if request_data.get('per_page', 10) else 10
        search_value = request.GET.get('search_value', '')
        try:
            result = notification_service_ins.get_notification_list(tenant_id, search_value, page, per_page, True)
        except CustomCommonException as e:
            return api_response(-1, str(e), {})
        except Exception:
            logger.error(traceback.format_exc())
            return api_response(-1, traceback.format_exc(), {})
        return api_response(0, "", result)

class NotificationDetailView(BaseView):
    patch_schema = Schema({
        "name": str,
        Optional("description"): str,
        "type": And(str, lambda n: n in ["dingtalk", "wecom", "feishu", "hook"],
                    error="type should be dingtalk, wecom, feishu, hook"),
        "extra": dict
    })

    @user_permission_check("admin")
    def get(self, request, *args, **kwargs):
        """
        get notification detail
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        notification_id = kwargs.get('notification_id')
        tenant_id = request.META.get('HTTP_TENANTID')
        try:
            result = notification_service_ins.get_notification_detail(tenant_id, notification_id)
        except CustomCommonException as e:
            return api_response(-1, str(e), {})
        except:
            logger.error(traceback.format_exc())
            return api_response(-1, "Internal Server Error")
        return api_response(0, "", dict(notification_info=result))

    @user_permission_check("admin")
    def patch(self, request, *args, **kwargs):
        """
        update notice record
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        tenant_id = request.META.get('HTTP_TENANTID')
        notification_id = kwargs.get('notification_id')
        json_str = request.body.decode('utf-8')
        request_data_dict = json.loads(json_str)
        name = request_data_dict.get('name', '')
        description = request_data_dict.get('description', '')
        type = request_data_dict.get('type', '')
        extra = request_data_dict.get('extra', '')
        try:
            notification_service_ins.update_notification(tenant_id, notification_id, name, description, type, extra)
        except CustomCommonException as e:
            return api_response(-1, str(e), {})
        except:
            logger.error(traceback.format_exc())
            return api_response(-1, "Internal Server Error")
        return api_response(0, "updated", {})

    @user_permission_check("admin")
    def delete(self, request, *args, **kwargs):
        """
        delete notice
        :param request:
        :param args:
        :param kwargs:
        :return:
        """
        tenant_id = request.META.get('HTTP_TENANTID')
        notification_id = kwargs.get('notification_id')
        operator_id = request.META.get('HTTP_USERID')
        try:
            notification_service_ins.delete_notification(tenant_id, operator_id, notification_id)
        except CustomCommonException as e:
            return api_response(-1, str(e), {})
        except Exception:
            logger.error(traceback.format_exc())
            return api_response(-1, "Internal Server Error")
        return api_response(0, "deleted", {})


class NotificationTestView(BaseView):
    @user_permission_check('admin')
    def post(self, request, notification_id):
        import hashlib
        import uuid
        from django.conf import settings
        from django.core import signing
        from django.db import transaction
        from django.utils import timezone
        from apps.manage.models import Notification
        from service.manage.enterprise_notification import AppSender, validate_receiver
        text = '【Loonflow通知测试】这是一条企业应用通知测试消息，无需处理。'
        tenant_id = request.META['HTTP_TENANTID']
        try:
            data = json.loads(request.body)
            receiver = str(data.get('receiver', '')).strip()
            validate_receiver(receiver)
            channel = Notification.objects.get(id=notification_id, tenant_id=tenant_id)
            if channel.type == 'hook':
                return api_response(-1, '此测试入口仅用于企业应用通知', {})
            digest = hashlib.sha256(json.dumps(channel.extra, sort_keys=True).encode()).hexdigest()
            identity = dict(tenant_id=str(tenant_id), channel_id=str(channel.id), receiver=receiver,
                            operator_id=request.META['HTTP_USERID'], digest=digest, text=text, count=1)
            if data.get('mode', 'preview') == 'preview':
                token = signing.dumps({**identity, 'nonce': uuid.uuid4().hex}, salt='notification-test')
                app_id = channel.extra.get('wc_corp_id') or channel.extra.get('fs_app_id') or channel.extra.get('dt_app_key')
                return api_response(0, '仅预览，尚未发送任何消息', dict(channel_name=channel.name, platform=channel.type,
                    app_id=app_id, agent_id=channel.extra.get('wc_agent_id') or channel.extra.get('dt_agent_id'),
                    receiver=receiver, text=text, count=1, confirmation_token=token,
                    live_test_enabled=getattr(settings, 'NOTIFICATION_LIVE_TEST_ENABLED', False)))
            if data.get('mode') != 'send' or data.get('confirmed') is not True:
                raise CustomCommonException('请先预览并确认测试应用、接收人、内容和发送次数')
            if not getattr(settings, 'NOTIFICATION_LIVE_TEST_ENABLED', False):
                raise CustomCommonException('真实测试发送未启用，当前仅支持预览')
            payload = signing.loads(data.get('confirmation_token', ''), salt='notification-test', max_age=120)
            if any(payload.get(key) != value for key, value in identity.items()):
                raise CustomCommonException('测试配置已变化，请重新预览确认')
            with transaction.atomic():
                locked = Notification.objects.select_for_update().get(id=channel.id, tenant_id=tenant_id)
                # Re-check config after taking the lock; consume before sending to prevent duplicate clicks.
                if hashlib.sha256(json.dumps(locked.extra, sort_keys=True).encode()).hexdigest() != digest:
                    raise CustomCommonException('测试配置已变化，请重新预览确认')
                receipts = list((locked.label or {}).get('test_receipts', []))
                if any(item['nonce'] == payload['nonce'] for item in receipts):
                    raise CustomCommonException('此确认已使用，请勿重复发送')
                from datetime import datetime, timedelta
                if sum(datetime.fromisoformat(item['at']) > timezone.now() - timedelta(minutes=1) for item in receipts) >= 10:
                    raise CustomCommonException('测试发送过于频繁，请稍后再试')
                receipts.append(dict(nonce=payload['nonce'], at=timezone.now().isoformat()))
                locked.label = {**(locked.label or {}), 'test_receipts': receipts[-100:]}
                locked.save(update_fields=['label', 'updated_at'])
            message_id = AppSender(channel).send(receiver, text)
            return api_response(0, '平台已接受1条测试消息，请在客户端确认收到', {'message_id': str(message_id)})
        except (signing.BadSignature, signing.SignatureExpired):
            return api_response(-1, '测试确认已失效，请重新预览', {})
        except CustomCommonException as exc:
            return api_response(-1, str(exc), {})
        except Exception:
            return api_response(-1, '测试失败，请检查应用配置、网络或接收人', {})
