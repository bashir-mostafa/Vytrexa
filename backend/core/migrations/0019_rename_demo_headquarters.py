from django.db import migrations


def rename_headquarters(apps, schema_editor):
    organization = apps.get_model('core', 'Organization')
    records = organization.objects.using(schema_editor.connection.alias)
    if records.filter(name='وزارة الصحة', org_type='hq', deleted_at__isnull=True).exists():
        return
    records.filter(
        name='مقر فيتريكسا التجريبي',
        org_type='hq',
        parent__isnull=True,
        governorate='',
        deleted_at__isnull=True,
    ).update(name='وزارة الصحة')


class Migration(migrations.Migration):
    dependencies = [('core', '0018_referral_directory')]
    operations = [migrations.RunPython(rename_headquarters, migrations.RunPython.noop)]
