from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('patients', '0009_facility_identity_requests'), ('core', '0014_enable_organization_department_rls')]
    operations = [
        migrations.AddField(
            model_name='masterpatient', name='registration_governorate',
            field=models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.PROTECT,
                                    related_name='+', to='core.governorate'),
        ),
    ]
