import django.db.models.deletion
from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('patients', '0011_identity_names_and_card_token')]

    operations = [
        migrations.CreateModel(
            name='PatientIdentityPhoto',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('image', models.BinaryField(editable=False)),
                ('updated_at', models.DateTimeField(auto_now=True)),
                ('patient', models.OneToOneField(on_delete=django.db.models.deletion.CASCADE,
                                                related_name='identity_photo', to='patients.masterpatient')),
            ],
        ),
    ]
