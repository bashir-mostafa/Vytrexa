import uuid
from django.db import migrations, models


def populate_tokens(apps, schema_editor):
    Patient = apps.get_model('patients', 'MasterPatient')
    for pk in Patient.objects.filter(emergency_card_token__isnull=True).values_list('pk', flat=True).iterator():
        Patient.objects.filter(pk=pk).update(emergency_card_token=uuid.uuid4())


class Migration(migrations.Migration):
    dependencies = [('patients', '0010_identity_registration_governorate')]
    operations = [
        migrations.AddField(model_name='masterpatient', name='first_name', field=models.CharField(max_length=80, blank=True, default='')),
        migrations.AddField(model_name='masterpatient', name='father_name', field=models.CharField(max_length=80, blank=True, default='')),
        migrations.AddField(model_name='masterpatient', name='family_name', field=models.CharField(max_length=80, blank=True, default='')),
        migrations.AddField(model_name='masterpatient', name='mother_name', field=models.CharField(max_length=150, blank=True, default='')),
        migrations.AddField(model_name='masterpatient', name='emergency_card_token', field=models.UUIDField(null=True, editable=False)),
        migrations.RunPython(populate_tokens, migrations.RunPython.noop),
        migrations.AlterField(model_name='masterpatient', name='emergency_card_token',
                              field=models.UUIDField(default=uuid.uuid4, unique=True, editable=False)),
    ]
