from django.db import migrations


def link_directorates(apps, schema_editor):
    connection = schema_editor.connection
    with connection.cursor() as cursor:
        cursor.execute("""
            SELECT id FROM public.app_user
            WHERE is_ministry_staff AND is_superuser AND is_active AND deleted_at IS NULL
            ORDER BY id LIMIT 1
        """)
        user = cursor.fetchone()
        if not user:
            return
        cursor.execute("SELECT current_setting('custom.app.current_user_id', true)")
        previous = cursor.fetchone()[0] or ''
        cursor.execute("SELECT set_config('custom.app.current_user_id', %s, true)", [str(user[0])])
    try:
        organizations = apps.get_model('core', 'Organization').objects.using(connection.alias)
        roots = list(organizations.filter(
            name='وزارة الصحة', org_type='hq', parent__isnull=True,
            governorate='', deleted_at__isnull=True,
        ).values_list('pk', flat=True)[:2])
        if len(roots) == 1:
            organizations.filter(
                org_type='directorate', parent__isnull=True, deleted_at__isnull=True,
            ).update(parent_id=roots[0])
    finally:
        with connection.cursor() as cursor:
            cursor.execute("SELECT set_config('custom.app.current_user_id', %s, true)", [previous])


class Migration(migrations.Migration):
    dependencies = [('core', '0020_rename_headquarters_with_scope')]
    operations = [migrations.RunPython(link_directorates, migrations.RunPython.noop)]
