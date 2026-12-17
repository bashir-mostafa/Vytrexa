from django.db import migrations, models


DEFAULTS = {
    'hq': ('المقر الرئيسي', {'ministry': True, 'professional_licenses': True}),
    'directorate': ('مديرية صحة', {'ministry': True, 'professional_licenses': True}),
    'district': ('منطقة صحية', {'ministry': True, 'professional_licenses': True}),
    'hospital': ('مستشفى', {'patients': True, 'clinical': True, 'diagnostics': True, 'pharmacy': True, 'operations': True, 'professional_licenses': True}),
    'clinic': ('عيادة', {'patients': True, 'clinical': True, 'diagnostics': True, 'operations': True, 'professional_licenses': True}),
    'lab': ('مخبر', {'patients': True, 'diagnostics': True, 'professional_licenses': True}),
    'pharmacy': ('صيدلية', {'patients': True, 'pharmacy': True, 'professional_licenses': True}),
}


def seed_types(apps, schema_editor):
    Type = apps.get_model('core', 'FacilityType')
    for code, (name, modules) in DEFAULTS.items():
        Type.objects.update_or_create(code=code, defaults={'name': name, 'default_modules': modules, 'allowed_modules': list(modules), 'is_active': True, 'is_system': True})


class Migration(migrations.Migration):
    dependencies = [('core', '0009_organization_governorate')]
    operations = [
        migrations.CreateModel(name='FacilityType', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('code', models.CharField(max_length=50, unique=True)),
            ('name', models.CharField(max_length=120)),
            ('description', models.TextField(blank=True, default='')),
            ('default_modules', models.JSONField(default=dict)),
            ('allowed_modules', models.JSONField(default=list)),
            ('is_active', models.BooleanField(default=True)),
            ('is_system', models.BooleanField(default=False)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
            ('updated_at', models.DateTimeField(auto_now=True)),
        ], options={'db_table': 'facility_type', 'ordering': ['name', 'id']}),
        migrations.AlterField(model_name='organization', name='org_type', field=models.CharField(max_length=50)),
        migrations.RunPython(seed_types, migrations.RunPython.noop),
    ]
