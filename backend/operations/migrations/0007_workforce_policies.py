from django.db import migrations


def add_workforce_permissions(apps, schema_editor):
    Group = apps.get_model('accounts', 'PermissionGroup')
    for group in Group.objects.filter(is_system=True, organization__isnull=True):
        codes = {}
        if group.name == 'مسؤول المنشأة':
            codes = dict.fromkeys(['workforce.view', 'workforce.manage', 'workforce.approve', 'workforce.attend'], True)
        elif group.name in ('طبيب وممارس سريري', 'التمريض والفرز', 'صيدلي', 'اختصاصي المختبر', 'الاستقبال والفوترة'):
            codes = {'workforce.attend': True}
        if codes:
            group.permissions = {**(group.permissions or {}), **codes}
            group.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('operations', '0006_workforce'), ('accounts', '0013_membership_ministry_read')]
    operations = [
        migrations.RunSQL(
            """
            DO $$
            DECLARE t text;
            BEGIN
                FOREACH t IN ARRAY ARRAY['staff_shift', 'staff_leave', 'shift_handover'] LOOP
                    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
                    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
                    EXECUTE format(
                        'CREATE POLICY workforce_tenant ON %I FOR ALL USING (organization_id = COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), ''-1'')::bigint) WITH CHECK (organization_id = COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), ''-1'')::bigint)', t
                    );
                    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO vytrexa_app', t);
                END LOOP;
            END $$;
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vytrexa_app;
            """,
            """
            DROP POLICY workforce_tenant ON staff_shift;
            DROP POLICY workforce_tenant ON staff_leave;
            DROP POLICY workforce_tenant ON shift_handover;
            ALTER TABLE staff_shift DISABLE ROW LEVEL SECURITY;
            ALTER TABLE staff_leave DISABLE ROW LEVEL SECURITY;
            ALTER TABLE shift_handover DISABLE ROW LEVEL SECURITY;
            """,
        ),
        migrations.RunPython(add_workforce_permissions, migrations.RunPython.noop),
    ]
