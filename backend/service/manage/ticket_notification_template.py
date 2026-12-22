"""Built-in, permission-filtered Markdown layout for WeCom notifications."""
from datetime import datetime, date
from decimal import Decimal
from zoneinfo import ZoneInfo
import re
from uuid import UUID

from django.utils.html import strip_tags
from apps.account.models import User, Dept
from apps.ticket.models import CustomField
from apps.workflow.models import Component, BasicInfo


def short_text(value, limit=80):
    text = re.sub(r'\s+', ' ', strip_tags(str(value or ''))).strip()
    # Never expose unresolved placeholders from a configured template.
    text = re.sub(r'\{[^{}]*\}', '', text).strip()
    return text[:limit] + ('…' if len(text) > limit else '') or '未填写'


def display_value(value):
    if value is None or value == '':
        return '未填写'
    if isinstance(value, datetime):
        return value.astimezone(ZoneInfo('Asia/Shanghai')).strftime('%Y-%m-%d %H:%M')
    if isinstance(value, date):
        return value.strftime('%Y-%m-%d')
    if isinstance(value, Decimal):
        return format(value, 'f').rstrip('0').rstrip('.') if '.' in format(value, 'f') else str(value)
    return short_text(value)


def markdown_value(value):
    # Neutralize user-supplied Markdown/HTML rather than allowing layout injection.
    return str(value).translate(str.maketrans({'&': '＆', '<': '＜', '>': '＞', '*': '＊',
                                             '`': '｀', '[': '［', ']': '］', '#': '＃',
                                             '!': '！', '_': '＿', '\\': '＼'}))


def detail_line(label, value, color=None):
    rendered = markdown_value(value)
    if color:
        rendered = f'<font color="{color}">{rendered}</font>'
    return f'<font color="comment">{markdown_value(label)}：</font>{rendered}'


def field_value(field, component, tenant_id):
    kind = component.type
    column = {'number': 'number_value', 'date': 'date_value', 'datetime': 'datetime_value',
              'richtext': 'rich_text_value'}.get(kind, 'common_value')
    value = getattr(field, column, None) if field else None
    if kind in ('select', 'radio', 'checkbox') and value:
        values = value if isinstance(value, list) else str(value).split(',')
        options = (component.props or {}).get('options_with_keys') or []
        labels = {str(item['key']): item.get('label', '') for item in options if isinstance(item, dict) and 'key' in item}
        return short_text('、'.join(str(labels[v]) for v in map(str, values) if v in labels))
    if kind in ('user', 'department') and value:
        ids = []
        for item in str(value).split(','):
            try:
                ids.append(UUID(item))
            except ValueError:
                continue
        model = User if kind == 'user' else Dept
        records = model.objects.filter(tenant_id=tenant_id, id__in=ids)
        return short_text('、'.join((getattr(item, 'alias', '') or item.name) for item in records))
    return display_value(value)


def build_wecom_ticket_text(ticket, ticket_node):
    node = ticket_node.node
    permissions = (node.props or {}).get('field_permissions') or {}
    visible = lambda key: permissions.get(key) != 'hidden'
    creator = User.objects.filter(tenant_id=ticket.tenant_id, id=ticket.creator_id).first()
    heading = '【待处理】' if node.type == 'start' else '【待审批】'
    basic = BasicInfo.objects.filter(tenant_id=ticket.tenant_id, workflow_id=ticket.workflow_id, version_id=ticket.workflow_version_id).first()
    lines = ['**' + markdown_value(short_text(basic.name if basic else '工单通知', 30)) + '**',
             f'<font color="warning">{heading}</font>', '']
    if visible('title'):
        lines.append(detail_line('标题', short_text(ticket.title, 50)))
    sn = getattr(ticket, 'sn', None) or (ticket.label or {}).get('sn')
    if sn and visible('sn'):
        lines.append(detail_line('工单编号', short_text(sn, 40)))
    if visible('creator'):
        lines.append(detail_line('申请人', short_text((creator.alias or creator.name) if creator else '')))
    lines.append(detail_line('当前节点', short_text(node.name, 50), 'warning'))
    if visible('created_at'):
        # Keep date and time on separate short rows on narrow mobile screens.
        submitted = display_value(ticket.created_at).split(' ')
        lines.append(detail_line('提交日期', submitted[0], 'comment'))
        if len(submitted) > 1:
            lines.append(detail_line('提交时间', submitted[1], 'comment'))
    fields = {field.field_key: field for field in CustomField.objects.filter(tenant_id=ticket.tenant_id, ticket_id=ticket.id)}
    summary = []
    components = list(Component.objects.filter(tenant_id=ticket.tenant_id, workflow_id=ticket.workflow_id,
                                               version_id=ticket.workflow_version_id))
    by_id = {str(item.id): item for item in components}
    def form_order(item):
        parent = by_id.get(str(item.parent_component_id))
        return (parent.order_id if parent else item.order_id, str(parent.id if parent else item.id), item.order_id, str(item.id))
    for component in sorted(components, key=form_order):
        key = component.component_key
        if key in ('title', 'creator', 'created_at', 'updated_at', 'sn') or not visible(key):
            continue
        if component.type not in ('text', 'number', 'date', 'datetime', 'select', 'radio', 'checkbox', 'user', 'department', 'richtext'):
            continue
        summary.append(detail_line(short_text(component.component_name, 12), short_text(field_value(fields.get(key), component, ticket.tenant_id), 40)))
        if len(summary) == 5:
            break
    if summary:
        lines += ['', '**申请摘要**', *summary]
    lines += ['', '<font color="comment">请登录系统处理</font>']
    # Drop complete summary rows if needed; never truncate inside a font tag.
    while len('\n'.join(lines).encode('utf-8')) > 1900 and summary:
        lines.remove(summary.pop())
    return '\n'.join(lines)
