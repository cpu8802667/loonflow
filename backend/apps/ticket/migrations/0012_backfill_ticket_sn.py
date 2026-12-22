from django.db import migrations
from django.utils import timezone


def backfill(apps, schema_editor):
    Record = apps.get_model('ticket', 'Record')
    Sequence = apps.get_model('ticket', 'SnSequence')
    Basic = apps.get_model('workflow', 'BasicInfo')
    alias = schema_editor.connection.alias
    prefixes = {(row.tenant_id, row.version_id): row.sn_prefix for row in Basic.objects.using(alias).all()}
    counters = {}
    for ticket in Record.objects.using(alias).filter(sn__isnull=True).order_by('created_at', 'id').iterator(chunk_size=1000):
        prefix = prefixes.get((ticket.tenant_id, ticket.workflow_version_id), 'SR-')
        day = timezone.localtime(ticket.created_at).date()
        key = (prefix, day)
        if key not in counters:
            row, _ = Sequence.objects.using(alias).get_or_create(prefix=prefix, day=day)
            counters[key] = Sequence.objects.using(alias).select_for_update().get(pk=row.pk)
        row = counters[key]
        if row.last_value >= 9999:
            raise RuntimeError(f'Cannot backfill ticket SN: {prefix} on {day} exceeds four-digit capacity')
        row.last_value += 1
        Record.objects.using(alias).filter(pk=ticket.pk).update(sn=f'{prefix}{day:%Y%m%d}{row.last_value:04d}')
    for row in counters.values():
        row.save(using=alias, update_fields=['last_value'])


class Migration(migrations.Migration):
    dependencies = [('ticket', '0011_record_sn_snsequence'), ('workflow', '0011_basicinfo_sn_prefix')]
    operations = [migrations.RunPython(backfill, migrations.RunPython.noop)]
