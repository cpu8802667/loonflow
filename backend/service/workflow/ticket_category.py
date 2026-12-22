from django.db import transaction
from django.db.models import Count, Q
from django.core.paginator import Paginator
from apps.account.models import Tenant, User
from apps.workflow.models import TicketCategory, BasicInfo
from service.ticket.ticket_sn import validate_prefix
from service.exception.custom_common_exception import CustomCommonException


@transaction.atomic
def ensure_default_category(tenant):
    Tenant.objects.select_for_update().get(id=tenant)
    row = TicketCategory.objects.filter(tenant_id=tenant, is_default=True).first()
    if not row:
        row = TicketCategory.objects.filter(tenant_id=tenant, prefix='SR-').first() or TicketCategory.objects.filter(tenant_id=tenant, name='服务单').first()
        if row:
            row.is_default = True
            row.save(update_fields=['is_default', 'updated_at'])
        else:
            row = TicketCategory.objects.create(tenant_id=tenant, creator_id=None, name='服务单', prefix='SR-', is_default=True)
    return row


def list_categories(tenant, search='', page=1, per_page=30, ids=''):
    default = ensure_default_category(tenant)
    query = TicketCategory.objects.filter(tenant_id=tenant)
    if search:
        query = query.filter(Q(name__icontains=search) | Q(prefix__icontains=search))
    if ids:
        query = query.filter(id__in=ids.split(','))
    rows = Paginator(query.annotate(workflow_count=Count('workflow_bindings__workflow_id', distinct=True)).order_by('-created_at', '-id'), per_page).get_page(page)
    people = {str(user.id): {'name': user.name, 'alias': user.alias} for user in User.objects.filter(tenant_id=tenant, id__in=[row.creator_id for row in rows if row.creator_id])}
    return {'categories': [{'id': str(row.id), 'name': row.name, 'prefix': row.prefix, 'description': row.description,
        'created_at': row.created_at.isoformat(), 'updated_at': row.updated_at.isoformat(),
        'creator_info': people.get(str(row.creator_id), {}), 'workflow_count': row.workflow_count, 'is_default': row.is_default} for row in rows], 'total': rows.paginator.count,
        'default_category': {'id': str(default.id), 'name': default.name, 'prefix': default.prefix, 'is_default': True}}


@transaction.atomic
def save_category(tenant, actor, data, category_id=None):
    Tenant.objects.select_for_update().get(id=tenant)
    name, description = data.get('name'), data.get('description', '')
    if not isinstance(name, str) or not 1 <= len(name.strip()) <= 50 or not isinstance(description, str) or len(description) > 200:
        raise CustomCommonException('请填写1～50字的类型名称，说明最多200字')
    prefix = validate_prefix(data.get('prefix'))
    conflict = TicketCategory.objects.filter(tenant_id=tenant).exclude(id=category_id) if category_id else TicketCategory.objects.filter(tenant_id=tenant)
    if conflict.filter(Q(name=name.strip()) | Q(prefix=prefix)).exists():
        raise CustomCommonException('工单类型名称或前缀已存在')
    if category_id:
        row = TicketCategory.objects.filter(tenant_id=tenant, id=category_id).first()
        if not row:
            raise CustomCommonException('工单类型不存在或不属于本组织')
        row.name, row.prefix, row.description = name.strip(), prefix, description
        row.save(update_fields=['name', 'prefix', 'description', 'updated_at'])
        # Keep the old prefix field in sync for older integrations during rollout.
        BasicInfo.objects.filter(tenant_id=tenant, ticket_category=row).update(sn_prefix=prefix)
    else:
        row = TicketCategory.objects.create(tenant_id=tenant, creator_id=actor, name=name.strip(), prefix=prefix, description=description)
    return row


@transaction.atomic
def delete_category(tenant, category_id):
    Tenant.objects.select_for_update().get(id=tenant)
    row = TicketCategory.objects.filter(tenant_id=tenant, id=category_id).first()
    if not row:
        raise CustomCommonException('工单类型不存在')
    if row.is_default:
        raise CustomCommonException('默认工单类型不能删除，可修改名称和前缀')
    if row.workflow_bindings.exists():
        raise CustomCommonException('此类型已关联工作流，不能删除，请先调整工作流关联')
    row.delete()


@transaction.atomic
def resolve_category(tenant, actor, basic, workflow=None):
    Tenant.objects.select_for_update().get(id=tenant)
    category_id = basic.get('ticket_category_id')
    if category_id:
        row = TicketCategory.objects.filter(tenant_id=tenant, id=category_id).first()
        if not row:
            raise CustomCommonException('请选择本组织有效的工单类型')
    elif 'ticket_category_id' in basic:
        row = ensure_default_category(tenant)
    else:
        # Older clients/drafts still carry sn_prefix. Map it to a central category.
        prefix = basic.get('sn_prefix')
        if not prefix and workflow:
            current = BasicInfo.objects.filter(tenant_id=tenant, workflow_id=workflow, version__type='default').select_related('ticket_category').first()
            if current and current.ticket_category:
                row = current.ticket_category
                basic.update(ticket_category_id=str(row.id), sn_prefix=row.prefix)
                return row
            prefix = current.sn_prefix if current else None
        if not prefix:
            row = ensure_default_category(tenant)
            basic.update(ticket_category_id=str(row.id), sn_prefix=row.prefix)
            return row
        prefix = validate_prefix(prefix)
        row = TicketCategory.objects.filter(tenant_id=tenant, prefix=prefix).first()
        if not row:
            name = '服务单' if prefix == 'SR-' and not TicketCategory.objects.filter(tenant_id=tenant, name='服务单').exists() else f'工单类型（{prefix}）'
            row = TicketCategory.objects.create(tenant_id=tenant, creator_id=actor, prefix=prefix, name=name)
    basic.update(ticket_category_id=str(row.id), sn_prefix=row.prefix)
    return row
