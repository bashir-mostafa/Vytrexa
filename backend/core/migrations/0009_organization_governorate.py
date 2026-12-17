from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('core', '0008_organization_hierarchy_types')]
    operations = [migrations.AddField(model_name='organization', name='governorate', field=models.CharField(blank=True, default='', max_length=100))]
