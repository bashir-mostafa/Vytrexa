from django.db import migrations


TABLES = ('medication_dispense', 'prescription', 'medication_stock', 'appointment', 'bed', 'purchase_order')
USER_ID = "COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint"

FORWARD = '\n'.join(f"""
    CREATE POLICY ministry_insights_read ON {table} FOR SELECT USING (
        EXISTS (
            SELECT 1 FROM app_user u
            WHERE u.id = {USER_ID} AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
              AND (u.is_superuser OR EXISTS (
                  SELECT 1 FROM ministry_governorate_scope s
                  JOIN governorate g ON g.id = s.governorate_id
                  JOIN organization_scope_index o ON o.governorate = g.name
                  WHERE s.user_id = u.id AND s.is_active AND g.is_active
                    AND s.permissions ->> 'statistics.view' = 'true'
                    AND o.organization_id = {table}.organization_id
              ))
        )
    );
""" for table in TABLES)
REVERSE = '\n'.join(f'DROP POLICY IF EXISTS ministry_insights_read ON {table};' for table in TABLES)


class Migration(migrations.Migration):
    dependencies = [
        ('ministry', '0002_care_aggregate_access'),
        ('pharmacy', '0001_initial'),
        ('core', '0014_enable_organization_department_rls'),
        ('operations', '0009_supply_policies'),
    ]
    operations = [migrations.RunSQL(FORWARD, REVERSE)]
