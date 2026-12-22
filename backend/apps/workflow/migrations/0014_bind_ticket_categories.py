from django.db import migrations


def bind_categories(apps, schema_editor):
    Category = apps.get_model('workflow', 'TicketCategory')
    Basic = apps.get_model('workflow', 'BasicInfo')
    Tenant = apps.get_model('account', 'Tenant')
    User = apps.get_model('account', 'User')
    alias = schema_editor.connection.alias
    for tenant in Tenant.objects.using(alias).all().iterator():
        actor = User.objects.using(alias).filter(tenant_id=tenant.id, type='admin').order_by('created_at').first()
        Category.objects.using(alias).get_or_create(tenant_id=tenant.id, prefix='SR-', defaults={'name': '服务单', 'creator_id': actor.id if actor else None})
    for basic in Basic.objects.using(alias).filter(ticket_category__isnull=True).iterator(chunk_size=1000):
        prefix = basic.sn_prefix or 'SR-'
        row, _ = Category.objects.using(alias).get_or_create(tenant_id=basic.tenant_id, prefix=prefix,
            defaults={'name': '服务单' if prefix == 'SR-' else f'工单大类（{prefix}）', 'creator_id': basic.creator_id})
        Basic.objects.using(alias).filter(id=basic.id).update(ticket_category_id=row.id)


class Migration(migrations.Migration):
    dependencies = [('workflow', '0013_ticketcategory_basicinfo_ticket_category'), ('account', '0008_alter_user_lang_leavetakeoveraudit_leavetakeover')]
    operations = [migrations.RunPython(bind_categories, migrations.RunPython.noop)]
