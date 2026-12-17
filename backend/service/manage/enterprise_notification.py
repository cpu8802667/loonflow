"""Enterprise app text notifications. Credentials stay on the server."""
import hashlib
import json
import requests
from django.core.cache import cache
from service.exception.custom_common_exception import CustomCommonException
from service.util.encrypt_service import encrypt_service_ins

SECRET_FIELDS = {'hook': 'hook_token', 'wecom': 'wc_corp_secret', 'feishu': 'fs_app_secret', 'dingtalk': 'dt_app_secret'}
REQUIRED_FIELDS = {'hook': ['hook_url'], 'wecom': ['wc_corp_id', 'wc_agent_id'], 'feishu': ['fs_app_id'], 'dingtalk': ['dt_app_key', 'dt_agent_id']}


def validate_config(kind, extra, old=None):
    if kind not in SECRET_FIELDS or not isinstance(extra, dict):
        raise CustomCommonException('通知类型或配置无效')
    result = dict(extra)
    if kind != 'hook':
        if type(result.get('enabled', False)) is not bool:
            raise CustomCommonException('自动通知开关必须为布尔值')
        result['enabled'] = result.get('enabled', False)
    for field in REQUIRED_FIELDS[kind]:
        if not str(result.get(field, '')).strip():
            raise CustomCommonException(f'请填写 {field}')
    if kind in ('wecom', 'dingtalk'):
        field = 'wc_agent_id' if kind == 'wecom' else 'dt_agent_id'
        if not str(result[field]).isdigit() or int(result[field]) <= 0:
            raise CustomCommonException('AgentId必须为正整数')
    if kind == 'feishu' and result.get('fs_receive_id_type', 'email') not in ('email', 'user_id', 'open_id'):
        raise CustomCommonException('飞书接收人标识类型无效')
    if kind == 'hook' and not str(result.get('hook_url', '')).startswith(('https://', 'http://')):
        raise CustomCommonException('钩子地址需为HTTP或HTTPS地址')
    secret = SECRET_FIELDS[kind]
    raw = result.get(secret)
    if raw:
        result[secret] = encrypt_service_ins.encrypt(str(raw))
    elif old and old.get(secret):
        result[secret] = old[secret]
    else:
        raise CustomCommonException('请填写应用Secret或钩子Token')
    allowed = set(REQUIRED_FIELDS[kind]) | {secret, 'enabled', 'recipient_mapping'}
    if kind == 'feishu':
        allowed.add('fs_receive_id_type')
    result = {key: value for key, value in result.items() if key in allowed}
    mapping(result)
    return result


def public_extra(kind, extra):
    secret = SECRET_FIELDS.get(kind)
    result = dict(extra)
    if secret:
        result['secret_configured'] = bool(result.get(secret))
        result[secret] = ''
    return result


def mapping(extra):
    result = {}
    for line in str(extra.get('recipient_mapping', '')).splitlines():
        if not line.strip():
            continue
        if '=' not in line:
            raise CustomCommonException('用户映射格式应为：系统邮箱=平台用户ID，每行一条')
        email, receiver = (value.strip() for value in line.split('=', 1))
        validate_receiver(receiver)
        if email.lower() in result:
            raise CustomCommonException('用户映射包含重复邮箱')
        result[email.lower()] = receiver
    return result


def validate_receiver(receiver):
    if not receiver or len(receiver) > 255 or any(value in receiver for value in ['@all', '|', ',', ';', '\n', '\r', ' ']):
        raise CustomCommonException('请填写单个接收人ID，不支持全员或批量测试')


class AppSender:
    def __init__(self, channel):
        self.channel = channel
        self.extra = channel.extra
        self.kind = channel.type
        key = SECRET_FIELDS.get(self.kind)
        self.secret = encrypt_service_ins.decrypt(self.extra[key]) if key else ''

    def request(self, method, url, **kwargs):
        try:
            response = requests.request(method, url, timeout=(5, 20), allow_redirects=False, **kwargs)
            if response.status_code >= 300:
                raise CustomCommonException(f'{self.kind}平台HTTP错误：{response.status_code}')
            data = response.json()
        except (requests.RequestException, ValueError):
            raise CustomCommonException('平台请求超时或响应无效，发送结果可能未知，请先检查接收端再决定是否重试')
        code = data.get('code', data.get('errcode', 0))
        if code not in (0, None):
            message = str(data.get('msg') or data.get('errmsg') or '请求失败').replace(self.secret, '***')[:200]
            raise CustomCommonException(f'{self.kind}平台错误 {code}：{message}')
        return data

    def token(self):
        digest = hashlib.sha256(json.dumps(self.extra, sort_keys=True).encode()).hexdigest()
        key = f'notification:token:{self.channel.tenant_id}:{self.channel.id}:{digest}'
        token = cache.get(key)
        if token:
            return token
        if self.kind == 'wecom':
            data = self.request('GET', 'https://qyapi.weixin.qq.com/cgi-bin/gettoken', params={'corpid': self.extra['wc_corp_id'], 'corpsecret': self.secret})
            token, expiry = data.get('access_token'), data.get('expires_in', 7200)
        elif self.kind == 'feishu':
            data = self.request('POST', 'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal', json={'app_id': self.extra['fs_app_id'], 'app_secret': self.secret})
            token, expiry = data.get('tenant_access_token'), data.get('expire', 7200)
        elif self.kind == 'dingtalk':
            data = self.request('GET', 'https://oapi.dingtalk.com/gettoken', params={'appkey': self.extra['dt_app_key'], 'appsecret': self.secret})
            token, expiry = data.get('access_token'), data.get('expires_in', 7200)
        else:
            raise CustomCommonException('此类型不支持企业应用通知')
        if not token:
            raise CustomCommonException('获取应用访问凭证失败，请检查应用配置')
        cache.set(key, token, max(1, int(expiry) - 120))
        return token

    def send(self, receiver, text, *, markdown=False):
        validate_receiver(receiver)
        token = self.token()
        if self.kind == 'wecom':
            message_type = 'markdown' if markdown else 'text'
            result = self.request('POST', 'https://qyapi.weixin.qq.com/cgi-bin/message/send', params={'access_token': token}, json={
                'touser': receiver, 'msgtype': message_type, 'agentid': int(self.extra['wc_agent_id']), message_type: {'content': text},
                'enable_duplicate_check': 1, 'duplicate_check_interval': 600})
            if result.get('invaliduser') or result.get('unlicenseduser'):
                raise CustomCommonException('企业微信接收人无效、无许可或不在应用可见范围内')
            return result.get('msgid', '')
        if self.kind == 'feishu':
            result = self.request('POST', 'https://open.feishu.cn/open-apis/im/v1/messages',
                params={'receive_id_type': self.extra.get('fs_receive_id_type', 'email')}, headers={'Authorization': f'Bearer {token}'},
                json={'receive_id': receiver, 'msg_type': 'text', 'content': json.dumps({'text': text}, ensure_ascii=False)})
            return result.get('data', {}).get('message_id', '')
        result = self.request('POST', 'https://oapi.dingtalk.com/topapi/message/corpconversation/asyncsend_v2', params={'access_token': token},
            json={'agent_id': int(self.extra['dt_agent_id']), 'userid_list': receiver, 'to_all_user': False, 'msg': {'msgtype': 'text', 'text': {'content': text}}})
        return result.get('task_id', '')

    def recipient(self, user):
        receiver = mapping(self.extra).get(user.email.lower())
        if not receiver and self.kind == 'feishu' and self.extra.get('fs_receive_id_type', 'email') == 'email':
            receiver = user.email
        if not receiver:
            raise CustomCommonException(f'接收人 {user.email} 未配置平台用户ID映射')
        return receiver
