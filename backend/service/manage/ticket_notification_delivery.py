import logging
import requests
from apps.ticket.models import Record, Node as TicketNode
from apps.account.models import User
from apps.workflow.models import Notification as WorkflowNotification
from apps.manage.models import Notification
from service.ticket.ticket_field_service import ticket_field_service_ins
from service.common.common_service import common_service_ins
from service.util.encrypt_service import encrypt_service_ins
from service.manage.enterprise_notification import AppSender
from service.manage.ticket_notification_template import build_wecom_ticket_text, markdown_value, short_text
from service.exception.custom_common_exception import CustomCommonException

logger = logging.getLogger('django')
class Fields(dict):
    def __missing__(self, key):
        return '{' + key + '}'


def deliver_ticket_notification(tenant_id, ticket_id, target_node_id):
    def skipped(reason):
        logger.warning('Ticket notification skipped: ticket=%s target_node=%s reason=%s', ticket_id, target_node_id, reason)
        return {'sent': 0, 'skipped_reason': reason}

    ticket = Record.objects.get(tenant_id=tenant_id, id=ticket_id)
    config = WorkflowNotification.objects.filter(tenant_id=tenant_id, workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id).first()
    if not config or not config.channels:
        return skipped('no_notification_channels_for_ticket_version')
    # Existing callers pass the ticket-node record ID; also accept workflow-node ID.
    active = TicketNode.objects.filter(tenant_id=tenant_id, ticket_id=ticket_id, is_active=True)
    node = next((node for node in active if str(node.id) == str(target_node_id) or str(node.node_id) == str(target_node_id)), None)
    if not node:
        return skipped('target_node_not_active_or_not_found')
    if node.assignee_type not in ('users', 'user'):
        return skipped('target_node_has_no_user_assignees')
    ids = [value for value in (node.assignee or '').split(',') if value]
    users = list(User.objects.filter(tenant_id=tenant_id, id__in=ids, is_active=True))
    origins = (node.label or {}).get('leave_origins', {})
    original_names = {str(person.id): person.alias or person.name for person in User.objects.filter(tenant_id=tenant_id, id__in=list(origins))}
    if not users:
        return skipped('no_active_assignee_users')
    channels = list(Notification.objects.filter(tenant_id=tenant_id, id__in=[value for value in config.channels.split(',') if value]))
    # WeCom uses a built-in layout; old free-form templates must not leak raw fields.
    fields = Fields(ticket_field_service_ins.get_ticket_all_field_value(tenant_id, ticket_id)) if any(c.type != 'wecom' for c in channels) else Fields()
    fields.setdefault('title', ticket.title)
    title = (config.title_template or '{title}').format_map(fields) if any(c.type != 'wecom' for c in channels) else ticket.title
    content = (config.content_template or '您有一条待处理工单').format_map(fields) if any(c.type != 'wecom' for c in channels) else ''
    # Keep within the smallest platform's text size limit without splitting UTF-8.
    text = (title + '\n' + content).encode('utf-8')[:1900].decode('utf-8', errors='ignore')
    errors, sent = [], 0
    for channel in channels:
        if channel.type != 'hook' and not channel.extra.get('enabled', False):
            continue
        try:
            if channel.type == 'hook':
                signature, timestamp = common_service_ins.gen_signature_by_token(encrypt_service_ins.decrypt(channel.extra['hook_token']))
                response = requests.post(channel.extra['hook_url'], headers={'signature': signature, 'timestamp': str(timestamp)},
                    json={'type': 'flow_notification', 'title': title, 'content': content, 'to_list': [dict(user_id=str(u.id), user_name=u.name, user_email=u.email, user_phone=u.phone) for u in users]}, timeout=(5, 20), allow_redirects=False)
                if response.status_code >= 300:
                    raise CustomCommonException('钩子通知HTTP请求失败')
                sent += 1
            else:
                sender = AppSender(channel)
                channel_text = build_wecom_ticket_text(ticket, node) if channel.type == 'wecom' else text
                for user in users:
                    try:
                        names = [original_names[source] for source, target in origins.items() if str(target) == str(user.id) and source in original_names]
                        prefix = '休假接管：请代' + short_text('、'.join(names), 100) + '处理此工单。' if names else ''
                        recipient_text = ((markdown_value(prefix) if channel.type == 'wecom' else prefix) + '\n' + channel_text) if prefix else channel_text
                        if channel.type == 'wecom':
                            sender.send(sender.recipient(user), recipient_text, markdown=True)
                        else:
                            sender.send(sender.recipient(user), recipient_text)
                        sent += 1
                    except CustomCommonException as exc:
                        errors.append(f'{channel.name}: {exc}')
        except Exception as exc:
            errors.append(f'{channel.name}: ' + (str(exc) if isinstance(exc, CustomCommonException) else '通知请求失败'))
    if errors:
        # Do not retry successful deliveries or log credentials/provider request URLs.
        logger.error('Ticket notification partial failure: ticket=%s sent=%s failed=%s', ticket_id, sent, len(errors))
        raise CustomCommonException('；'.join(errors))
    if not sent:
        return skipped('no_matching_enabled_channels')
    return {'sent': sent}
