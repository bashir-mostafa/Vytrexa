from django.db import migrations, models


def populate(apps, schema_editor):
    Specialty = apps.get_model('core', 'MedicalSpecialty')
    License = apps.get_model('accounts', 'ProfessionalLicense')
    names = set(License.objects.values_list('specialty', flat=True))
    names.update(['الطب العام', 'الطب الباطني', 'طب الأطفال', 'الجراحة العامة',
                  'طب العيون', 'طب الأسنان', 'أمراض القلب', 'الأمراض الجلدية',
                  'التخدير', 'الأشعة', 'طب النساء والتوليد'])
    for name in sorted(names):
        if name and name.strip():
            Specialty.objects.get_or_create(name=name.strip())


class Migration(migrations.Migration):
    dependencies = [('core', '0025_facility_coordinates'), ('accounts', '0016_account_permission_dependencies')]
    operations = [
        migrations.CreateModel(name='MedicalSpecialty', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=255, unique=True)),
            ('is_active', models.BooleanField(default=True)),
        ], options={'ordering': ['name']}),
        migrations.RunPython(populate, migrations.RunPython.noop),
    ]
