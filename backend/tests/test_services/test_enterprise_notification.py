import json
import uuid
from unittest.mock import patch, Mock
from django.test import TestCase, RequestFactory, override_settings
from django.core.cache import cache
from apps.manage.models import Notification
from apps.account.models import User, Tenant
from apps.ticket.models import Record as Ticket, Node as TicketNode
from apps.workflow.models import Record as Workflow, Version, Node, Component, Notification as WorkflowNotice
from apps.ticket.models import CustomField
from decimal import Decimal
from datetime import datetime, timezone
from service.manage.ticket_notification_template import display_value, field_value, markdown_value
from types import SimpleNamespace
from service.manage.enterprise_notification import AppSender, validate_config, public_extra
from service.manage.notification_service import notification_service_ins
from service.manage.ticket_notification_delivery import deliver_ticket_notification
from service.exception.custom_common_exception import CustomCommonException
from apps.manage.views import NotificationTestView

KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY='
@override_settings(ENCRYPTION_KEY=KEY, NOTIFICATION_LIVE_TEST_ENABLED=False)
class EnterpriseNotificationTests(TestCase):
    def setUp(self):
        cache.clear()
        self.tenant = Tenant.objects.create(name='Testing')
        self.user = User.objects.create(tenant_id=self.tenant.id, name='Admin', email='test@example.com', type='admin')
    def channel(self, kind='wecom', **extra):
        values = {'wc_corp_id': 'corp', 'wc_agent_id': '10001', 'wc_corp_secret': 'SECRET',
                  'fs_app_id': 'app', 'fs_app_secret': 'SECRET', 'dt_app_key': 'appkey', 'dt_agent_id': '20001', 'dt_app_secret': 'SECRET'}
        return Notification.objects.create(tenant_id=self.tenant.id, name=kind, type=kind,
            extra=validate_config(kind, {**values, **extra}))
    def response(self, value):
        return Mock(status_code=200, json=Mock(return_value=value))
    def request(self, channel, data):
        req = RequestFactory().post('/', data=json.dumps(data), content_type='application/json')
        req.META.update(HTTP_TENANTID=str(self.tenant.id), HTTP_USERID=str(self.user.id), HTTP_EMAIL=self.user.email, HTTP_APPNAME='loonflow')
        return json.loads(NotificationTestView.as_view()(req, notification_id=str(channel.id)).content)
    def test_all_providers_use_correct_payloads(self):
        cases = [('wecom', {'access_token': 'token', 'expires_in': 7200}, {'errcode': 0, 'msgid': 'm'}),
                 ('feishu', {'code': 0, 'tenant_access_token': 'token', 'expire': 7200}, {'code': 0, 'data': {'message_id': 'm'}}),
                 ('dingtalk', {'access_token': 'token', 'expires_in': 7200}, {'errcode': 0, 'task_id': 1})]
        for kind, token, success in cases:
            with self.subTest(kind=kind), patch('service.manage.enterprise_notification.requests.request', side_effect=[self.response(token), self.response(success)]) as call:
                AppSender(self.channel(kind)).send('recipient', 'Test')
                payload = call.call_args.kwargs['json']
                if kind == 'wecom':
                    self.assertEqual(payload['touser'], 'recipient'); self.assertEqual(payload['agentid'], 10001)
                elif kind == 'feishu':
                    self.assertEqual(json.loads(payload['content']), {'text': 'Test'})
                    self.assertEqual(call.call_args.kwargs['headers']['Authorization'], 'Bearer token')
                else:
                    self.assertFalse(payload['to_all_user']); self.assertEqual(payload['userid_list'], 'recipient')
                self.assertEqual(call.call_args.kwargs['timeout'], (5, 20))
    def test_secrets_hidden_and_blank_edit_preserves_secret(self):
        c = self.channel()
        self.assertEqual(public_extra(c.type, c.extra)['wc_corp_secret'], '')
        encrypted = c.extra['wc_corp_secret']
        updated = validate_config(c.type, {**c.extra, 'wc_corp_secret': ''}, c.extra)
        self.assertEqual(updated['wc_corp_secret'], encrypted)
        listed = notification_service_ins.get_notification_list(self.tenant.id, '', 1, 10)
        self.assertEqual(listed['notification_list'][0]['extra']['wc_corp_secret'], '')
    def test_validation_mapping_and_default_disabled(self):
        c = self.channel()
        self.assertFalse(c.extra['enabled'])
        with self.assertRaises(CustomCommonException): AppSender(c).recipient(self.user)
        c.extra['recipient_mapping'] = 'test@example.com=platform-user'
        self.assertEqual(AppSender(c).recipient(self.user), 'platform-user')
        with self.assertRaises(CustomCommonException): validate_config('wecom', {'wc_corp_id': 'corp', 'wc_corp_secret': 's'})
    def test_preview_does_not_call_network_and_live_gate_denies(self):
        c = self.channel()
        with patch('service.manage.enterprise_notification.requests.request') as call:
            preview = self.request(c, {'receiver': 'my-id'})
            self.assertEqual(preview['code'], 0)
            self.assertFalse(preview['data']['live_test_enabled'])
            denied = self.request(c, {'mode': 'send', 'receiver': 'my-id', 'confirmed': True, 'confirmation_token': preview['data']['confirmation_token']})
            self.assertEqual(denied['code'], -1)
            call.assert_not_called()
    @override_settings(NOTIFICATION_LIVE_TEST_ENABLED=True)
    def test_live_confirmation_single_use_mismatched_recipient_and_tenant(self):
        c = self.channel()
        token = self.request(c, {'receiver': 'my-id'})['data']['confirmation_token']
        with patch('service.manage.enterprise_notification.AppSender.send', return_value='id') as send:
            self.assertEqual(self.request(c, {'mode': 'send', 'receiver': 'other', 'confirmed': True, 'confirmation_token': token})['code'], -1)
            data = {'mode': 'send', 'receiver': 'my-id', 'confirmed': True, 'confirmation_token': token}
            self.assertEqual(self.request(c, data)['code'], 0)
            self.assertEqual(self.request(c, data)['code'], -1)
            send.assert_called_once()
    def test_forbidden_broadcast_and_provider_failure(self):
        c = self.channel()
        with patch('service.manage.enterprise_notification.requests.request') as call:
            for receiver in ['@all', 'a|b', 'a,b', '']:
                with self.assertRaises(CustomCommonException): AppSender(c).send(receiver, 'Test')
            call.assert_not_called()
        with patch('service.manage.enterprise_notification.requests.request', return_value=self.response({'errcode': 40013, 'errmsg': 'invalid corp'})):
            with self.assertRaises(CustomCommonException): AppSender(c).send('user', 'Test')
    def test_task_node_id_resolution_multiple_channels_and_disabled_skip(self):
        w = Workflow.objects.create(tenant_id=self.tenant.id)
        v = Version.objects.create(tenant_id=self.tenant.id, workflow=w, name='v1')
        n = Node.objects.create(tenant_id=self.tenant.id, workflow=w, version=v, name='Review', type='normal', layout={}, props={})
        t = Ticket.objects.create(tenant_id=self.tenant.id, creator_id=self.user.id, workflow=w, workflow_version=v, title='Test', act_state='on-going')
        tn = TicketNode.objects.create(tenant_id=self.tenant.id, ticket=t, node=n, assignee_type='users', assignee=str(self.user.id), all_assignee_result={})
        first = self.channel(enabled=True, recipient_mapping='test@example.com=my-id')
        second = self.channel('feishu', enabled=True)
        disabled = self.channel()
        Component.objects.create(tenant_id=self.tenant.id, workflow=w, version=v, parent_component=None, order_id=0, component_key='quantity', component_name='申请数量', type='number', props={}, layout={})
        Component.objects.create(tenant_id=self.tenant.id, workflow=w, version=v, parent_component=None, order_id=1, component_key='secret', component_name='保密字段', type='text', props={}, layout={})
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=t, field_key='quantity', field_type='number', number_value=Decimal('66.0000000000'))
        CustomField.objects.create(tenant_id=self.tenant.id, ticket=t, field_key='secret', field_type='text', common_value='PRIVATE')
        n.props = {'field_permissions': {'secret': 'hidden'}}
        n.save()
        WorkflowNotice.objects.create(tenant_id=self.tenant.id, workflow=w, version=v, title_template='{title}', content_template='Pending {unknown}', channels=','.join(str(c.id) for c in [first, second, disabled]))
        with patch('service.manage.enterprise_notification.AppSender.send', return_value='id') as send, patch('service.manage.ticket_notification_delivery.ticket_field_service_ins.get_ticket_all_field_value', return_value={}):
            self.assertEqual(deliver_ticket_notification(self.tenant.id, t.id, str(tn.id))['sent'], 2)
            self.assertEqual(send.call_count, 2)
            # Query ordering is not part of the delivery contract.
            wecom_text = next(call.args[1] for call in send.call_args_list if '申请摘要' in call.args[1])
            self.assertIn('申请数量：</font>66\n', wecom_text)
            self.assertIn('当前节点：</font><font color="warning">Review</font>', wecom_text)
            self.assertTrue(next(call for call in send.call_args_list if '申请摘要' in call.args[1]).kwargs['markdown'])
            self.assertNotIn('PRIVATE', wecom_text)
            self.assertNotIn('{unknown}', wecom_text)
            self.assertNotIn(str(self.user.id), wecom_text)
            self.assertEqual(deliver_ticket_notification(self.tenant.id, t.id, str(n.id))['sent'], 2)

    def test_test_endpoint_is_admin_only_and_tenant_scoped(self):
        c = self.channel()
        other = Tenant.objects.create(name='Other')
        foreign = Notification.objects.create(tenant_id=other.id, name='Foreign', type='wecom', extra=c.extra)
        with patch('service.manage.enterprise_notification.requests.request') as call:
            self.assertEqual(self.request(foreign, {'receiver': 'user'})['code'], -1)
            self.user.type = 'normal'
            self.user.save()
            self.assertEqual(self.request(c, {'receiver': 'user'})['code'], -1)
            call.assert_not_called()

    def test_partial_invalid_recipient_is_reported(self):
        c = self.channel()
        with patch('service.manage.enterprise_notification.requests.request', side_effect=[
            self.response({'errcode': 0, 'access_token': 'token'}),
            self.response({'errcode': 0, 'invaliduser': 'someone'})]):
            with self.assertRaises(CustomCommonException):
                AppSender(c).send('someone', 'Test')

    def test_builtin_template_value_formats(self):
        self.assertEqual(display_value(Decimal('66.0000000000')), '66')
        self.assertEqual(display_value(Decimal('0.0000000000')), '0')
        self.assertEqual(display_value(datetime(2026, 12, 10, 2, 24, tzinfo=timezone.utc)), '2026-12-10 10:24')
        component = SimpleNamespace(type='select', props={'options_with_keys': [{'key': 'internal-id', 'label': '虚拟机'}]})
        self.assertEqual(field_value(SimpleNamespace(common_value='internal-id'), component, self.tenant.id), '虚拟机')
        self.assertEqual(field_value(SimpleNamespace(common_value='missing-id'), component, self.tenant.id), '未填写')
        self.assertEqual(markdown_value('**[link](url)<font>'), '＊＊［link］(url)＜font＞')

    def test_wecom_markdown_payload(self):
        channel = self.channel()
        with patch('service.manage.enterprise_notification.requests.request', side_effect=[
                self.response({'access_token': 'token'}), self.response({'errcode': 0, 'msgid': 'm'})]) as call:
            AppSender(channel).send('recipient', '### 工单\n<font color="warning">待审批</font>', markdown=True)
            payload = call.call_args.kwargs['json']
            self.assertEqual(payload['msgtype'], 'markdown')
            self.assertIn('待审批', payload['markdown']['content'])
            self.assertNotIn('text', payload)
