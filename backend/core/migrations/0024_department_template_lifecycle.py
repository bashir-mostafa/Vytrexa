from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('core', '0023_facility_soft_delete_permission')]
    operations = [
        migrations.AddField(model_name='departmenttemplate', name='is_active', field=models.BooleanField(default=True)),
        migrations.AddField(model_name='departmenttemplate', name='deleted_at', field=models.DateTimeField(blank=True, null=True)),
    ]
