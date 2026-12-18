from django.db import migrations


USER = "COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint"
SCOPE = f"""EXISTS (
    SELECT 1 FROM public.app_user u
    JOIN public.ministry_governorate_scope s ON s.user_id = u.id
    JOIN public.governorate g ON g.id = s.governorate_id
    WHERE u.id = {USER} AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
      AND s.is_active AND g.is_active AND s.permissions ->> 'users.view' = 'true'
      AND g.name = {{province}}
)"""


def update_groups(apps, schema_editor):
    from accounts.permission_presets import PERMISSION_REQUIRES
    Group = apps.get_model('accounts', 'PermissionGroup')
    for group in Group.objects.all().iterator():
        field = 'permissions' if group.is_active else 'disabled_permissions'
        permissions = dict(getattr(group, field) or {})
        if group.is_system and group.organization_id is None and group.name == 'مسؤول المنشأة':
            permissions.update(dict.fromkeys(('users.view', 'users.manage', 'users.password.reset', 'memberships.view', 'permissions.view'), True))
        for _ in range(len(PERMISSION_REQUIRES)):
            for code, required in PERMISSION_REQUIRES.items():
                if permissions.get(code):
                    permissions.update(dict.fromkeys(required, True))
        setattr(group, field, permissions)
        group.save(update_fields=[field])


class Migration(migrations.Migration):
    dependencies = [('accounts', '0015_permission_group_lifecycle'), ('core', '0014_enable_organization_department_rls')]
    operations = [
        migrations.RunSQL(f"""
            CREATE POLICY organization_account_scope_read ON public.organization FOR SELECT
              USING ({SCOPE.format(province='governorate')});
            CREATE POLICY membership_account_scope_read ON public.membership FOR SELECT
              USING (EXISTS (SELECT 1 FROM public.organization_scope_index o
                WHERE o.organization_id = membership.organization_id AND {SCOPE.format(province='o.governorate')}));
        """, "DROP POLICY membership_account_scope_read ON public.membership; DROP POLICY organization_account_scope_read ON public.organization;"),
        migrations.RunPython(update_groups, migrations.RunPython.noop),
    ]
