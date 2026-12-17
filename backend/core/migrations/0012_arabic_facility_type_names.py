from django.db import migrations


NAMES = {
    'clinic': ('Clinic', 'عيادة'),
    'hq': ('Headquarters', 'المقر الرئيسي'),
    'directorate': ('Health Directorate', 'مديرية صحة'),
    'district': ('Health District', 'منطقة صحية'),
    'hospital': ('Hospital', 'مستشفى'),
    'lab': ('Laboratory', 'مختبر'),
    'pharmacy': ('Pharmacy', 'صيدلية'),
}


def translate_names(apps, schema_editor):
    FacilityType = apps.get_model('core', 'FacilityType')
    for code, (english, arabic) in NAMES.items():
        FacilityType.objects.filter(code=code, name__iexact=english).update(name=arabic)


class Migration(migrations.Migration):
    dependencies = [('core', '0011_governorates')]
    operations = [migrations.RunPython(translate_names, migrations.RunPython.noop)]
