from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('accounts', '0014_emergency_card_permission')]
    operations = [
        migrations.AddField(model_name='permissiongroup', name='is_active', field=models.BooleanField(default=True)),
        migrations.AddField(model_name='permissiongroup', name='disabled_permissions', field=models.JSONField(default=dict, editable=False)),
    ]
