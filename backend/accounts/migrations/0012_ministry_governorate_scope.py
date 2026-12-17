from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [
        ('accounts', '0011_membership_rls_write_policies'),
        ('core', '0012_arabic_facility_type_names'),
    ]
    operations = [
        migrations.CreateModel(
            name='MinistryGovernorateScope',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('permissions', models.JSONField(default=dict)),
                ('is_active', models.BooleanField(default=True)),
                ('user', models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name='governorate_scopes', to=settings.AUTH_USER_MODEL)),
                ('governorate', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to='core.governorate')),
            ],
            options={'db_table': 'ministry_governorate_scope'},
        ),
        migrations.AddConstraint(
            model_name='ministrygovernoratescope',
            constraint=models.UniqueConstraint(fields=('user', 'governorate'), name='unique_ministry_governorate_scope'),
        ),
    ]
