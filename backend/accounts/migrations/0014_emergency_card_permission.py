from django.db import migrations


def grant_card_scan(apps, schema_editor):
    Group = apps.get_model('accounts', 'PermissionGroup')
    for group in Group.objects.filter(is_system=True, organization__isnull=True,
                                      name__in=['مسؤول المنشأة', 'طبيب وممارس سريري', 'التمريض والفرز']):
        group.permissions = {**(group.permissions or {}), 'patients.emergency_card.scan': True}
        group.save(update_fields=['permissions'])


def remove_card_scan(apps, schema_editor):
    Group = apps.get_model('accounts', 'PermissionGroup')
    for group in Group.objects.filter(is_system=True, organization__isnull=True):
        permissions = dict(group.permissions or {})
        if 'patients.emergency_card.scan' in permissions:
            permissions.pop('patients.emergency_card.scan')
            group.permissions = permissions
            group.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('accounts', '0013_membership_ministry_read')]
    operations = [migrations.RunPython(grant_card_scan, remove_card_scan)]
