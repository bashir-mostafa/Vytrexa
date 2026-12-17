from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [('patients', '0002_masterpatient_birth_place_and_more'), migrations.swappable_dependency(settings.AUTH_USER_MODEL)]
    operations = [migrations.AddField(model_name='masterpatient', name='portal_user', field=models.OneToOneField(blank=True, db_column='portal_user_id', null=True, on_delete=django.db.models.deletion.SET_NULL, related_name='national_patient_identity', to=settings.AUTH_USER_MODEL))]
