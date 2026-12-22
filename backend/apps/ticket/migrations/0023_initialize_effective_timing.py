from django.db import migrations
from django.db.models import F


def initialize_effective(apps, schema_editor):
    for name in ('TicketVisitMetric', 'TicketDailyMetric'):
        model = apps.get_model('ticket', name)
        model.objects.using(schema_editor.connection.alias).filter(held_seconds=0, effective_seconds=0, raw_seconds__gt=0).update(effective_seconds=F('raw_seconds'))


class Migration(migrations.Migration):
    dependencies = [('ticket', '0022_sla_flow_actions')]
    operations = [migrations.RunPython(initialize_effective, migrations.RunPython.noop)]
