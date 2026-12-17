from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('patients', '0005_patient_consent_portal')]

    operations = [
        migrations.AddField(
            model_name='accessrequest', name='requesting_org_name',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
        migrations.AddField(
            model_name='consent', name='granted_to_org_name',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
    ]
