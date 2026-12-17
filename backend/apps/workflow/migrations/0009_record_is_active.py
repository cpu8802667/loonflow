from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('workflow', '0008_alter_component_type')]
    operations = [migrations.AddField(model_name='record', name='is_active', field=models.BooleanField(default=True))]
