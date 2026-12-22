from django.db import migrations


def seed(apps, schema_editor):
    Category = apps.get_model('workflow', 'TicketCategory')
    Tenant = apps.get_model('account', 'Tenant')
    alias = schema_editor.connection.alias
    for tenant in Tenant.objects.using(alias).all().iterator():
        if Category.objects.using(alias).filter(tenant_id=tenant.id, is_default=True).exists():
            continue
        row = Category.objects.using(alias).filter(tenant_id=tenant.id, prefix='SR-').first() or Category.objects.using(alias).filter(tenant_id=tenant.id, name='服务单').first()
        if row:
            Category.objects.using(alias).filter(pk=row.pk).update(is_default=True)
        else:
            Category.objects.using(alias).create(tenant_id=tenant.id, creator_id=None, name='服务单', prefix='SR-', is_default=True)


class Migration(migrations.Migration):
    dependencies = [('workflow', '0015_ticketcategory_is_default_and_more')]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
