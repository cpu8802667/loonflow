from django.db import migrations


def seed_jobs(apps, schema_editor):
    Tenant = apps.get_model('account', 'Tenant')
    Job = apps.get_model('ticket', 'TimingJob')
    for tenant in Tenant.objects.using(schema_editor.connection.alias).values_list('id', flat=True).iterator():
        Job.objects.using(schema_editor.connection.alias).get_or_create(tenant_id=tenant)


class Migration(migrations.Migration):
    dependencies = [('ticket', '0017_timing_fill_credit'), ('account', '0001_initial')]
    operations = [migrations.RunPython(seed_jobs, migrations.RunPython.noop)]
