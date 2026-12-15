from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('core', '0007_organization_department_write')]

    operations = [
        migrations.AlterField(
            model_name='organization',
            name='org_type',
            field=models.CharField(
                choices=[('hq', 'HQ'), ('directorate', 'Health Directorate'), ('district', 'Health District'), ('hospital', 'Hospital'), ('clinic', 'Clinic'), ('lab', 'Lab'), ('pharmacy', 'Pharmacy')],
                max_length=20,
            ),
        ),
    ]
