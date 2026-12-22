from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('ticket', '0012_backfill_ticket_sn')]
    operations = [migrations.AlterField(model_name='record', name='sn', field=models.CharField(max_length=32, unique=True, editable=False))]
