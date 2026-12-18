from django.db import migrations


def grant_supply_admin(apps, schema_editor):
    Group = apps.get_model('accounts', 'PermissionGroup')
    for group in Group.objects.filter(is_system=True, organization__isnull=True, name='مسؤول المنشأة'):
        group.permissions = {**(group.permissions or {}), 'supply.view': True, 'supply.manage': True, 'supply.approve': True}
        group.save(update_fields=['permissions'])


class Migration(migrations.Migration):
    dependencies = [('operations', '0008_supply_chain')]
    operations = [
        migrations.RunSQL(
            """
            DO $$
            DECLARE t text;
            BEGIN
                FOREACH t IN ARRAY ARRAY['supply_supplier', 'supply_warehouse', 'supply_item',
                    'supply_balance', 'purchase_order', 'purchase_line', 'supply_movement'] LOOP
                    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
                    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
                    EXECUTE format(
                        'CREATE POLICY supply_tenant ON %I FOR ALL USING (organization_id = COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), ''-1'')::bigint) WITH CHECK (organization_id = COALESCE(NULLIF(current_setting(''app.current_tenant_id'', true), ''''), ''-1'')::bigint)', t
                    );
                    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO vytrexa_app', t);
                END LOOP;
            END $$;
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vytrexa_app;
            """,
            migrations.RunSQL.noop,
        ),
        migrations.RunPython(grant_supply_admin, migrations.RunPython.noop),
    ]
