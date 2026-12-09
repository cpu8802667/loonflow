import uuid
from django.db import migrations, models

class Migration(migrations.Migration):
    dependencies = [('account', '0004_alter_personalaccesstoken_user')]
    operations = [migrations.CreateModel(name='EmailVerification', fields=[
        ('id', models.UUIDField(default=uuid.uuid4, editable=False, primary_key=True, serialize=False)),
        ('label', models.JSONField(blank=True, default=dict, verbose_name='label')),
        ('creator_id', models.UUIDField(default=uuid.uuid4, editable=False, null=True, verbose_name='creator_id')),
        ('created_at', models.DateTimeField(auto_now_add=True, verbose_name='created_at')),
        ('updated_at', models.DateTimeField(auto_now=True, verbose_name='updated_at')),
        ('tenant_id', models.UUIDField(default='00000000-0000-0000-0000-000000000001', verbose_name='tenant_id')),
        ('email', models.EmailField(max_length=255)), ('purpose', models.CharField(max_length=20)),
        ('code_hash', models.CharField(max_length=128)), ('expires_at', models.DateTimeField()),
        ('attempts', models.PositiveSmallIntegerField(default=0)), ('consumed', models.BooleanField(default=False)),
        ('ip_address', models.CharField(default='', max_length=64)),
    ], options={'indexes': [models.Index(fields=['tenant_id', 'email', 'purpose', 'created_at'], name='account_verification_lookup')]})]
