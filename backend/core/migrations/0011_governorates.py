from django.db import migrations, models


def seed_governorates(apps, schema_editor):
    Organization = apps.get_model('core', 'Organization')
    Governorate = apps.get_model('core', 'Governorate')
    for name in ['دمشق', 'ريف دمشق', 'حلب', 'حمص', 'حماة', 'اللاذقية', 'طرطوس', 'إدلب', 'الحسكة', 'دير الزور', 'الرقة', 'درعا', 'السويداء', 'القنيطرة']:
        Governorate.objects.get_or_create(name=name)
    names = Organization.objects.exclude(governorate='').values_list('governorate', flat=True).distinct()
    for name in names:
        if name.strip():
            Governorate.objects.get_or_create(name=name)


class Migration(migrations.Migration):
    dependencies = [('core', '0010_facility_types')]
    operations = [
        migrations.CreateModel(
            name='Governorate',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('name', models.CharField(max_length=100, unique=True)),
                ('is_active', models.BooleanField(default=True)),
            ],
            options={'db_table': 'governorate', 'ordering': ['name']},
        ),
        migrations.RunPython(seed_governorates, migrations.RunPython.noop),
    ]
