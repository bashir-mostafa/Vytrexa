from django.db import migrations


def copy_permissions(apps, schema_editor):
    Scope = apps.get_model('accounts', 'MinistryGovernorateScope')
    for scope in Scope.objects.all().iterator():
        permissions = dict(scope.permissions or {})
        changed = False
        for action in ('view', 'create', 'update'):
            key = 'specialties.' + action
            if permissions.get('licenses.' + action) is True and key not in permissions:
                permissions[key] = True
                changed = True
        if changed:
            scope.permissions = permissions
            scope.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('accounts', '0018_model_permission_recipients')]
    operations = [migrations.RunPython(copy_permissions, migrations.RunPython.noop)]
