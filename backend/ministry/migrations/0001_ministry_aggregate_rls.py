from django.db import migrations


MINISTRY_READ_SQL = """
    DO $ministry_policy$
    DECLARE
        table_name TEXT;
        policy_name TEXT;
    BEGIN
        FOREACH table_name IN ARRAY ARRAY[
            'encounter',
            'diagnosis',
            'clinical_order',
            'bed_admission'
        ] LOOP
            policy_name := 'policy_ministry_aggregate_' || table_name;
            IF NOT EXISTS (
                SELECT 1
                FROM pg_policies
                WHERE schemaname = current_schema()
                  AND tablename = table_name
                  AND policyname = policy_name
            ) THEN
                EXECUTE format(
                    'CREATE POLICY %I ON %I FOR SELECT USING (EXISTS ('
                    'SELECT 1 FROM app_user '
                    'WHERE app_user.id = (SELECT COALESCE(NULLIF(current_setting(%L, true), %L)::bigint, -1)) '
                    'AND app_user.is_ministry_staff = true '
                    'AND app_user.is_active = true '
                    'AND app_user.deleted_at IS NULL))',
                    policy_name,
                    table_name,
                    'custom.app.current_user_id',
                    ''
                );
            END IF;
        END LOOP;
    END;
    $ministry_policy$;
"""

MINISTRY_READ_REVERSE_SQL = """
    DO $ministry_policy_reverse$
    DECLARE
        table_name TEXT;
    BEGIN
        FOREACH table_name IN ARRAY ARRAY[
            'encounter',
            'diagnosis',
            'clinical_order',
            'bed_admission'
        ] LOOP
            EXECUTE format(
                'DROP POLICY IF EXISTS %I ON %I',
                'policy_ministry_aggregate_' || table_name,
                table_name
            );
        END LOOP;
    END;
    $ministry_policy_reverse$;
"""


class Migration(migrations.Migration):
    initial = True

    dependencies = [
        ('clinical', '0001_initial'),
        ('core', '0005_secure_ministry_organization_discovery'),
        ('operations', '0001_initial'),
    ]

    operations = [
        migrations.RunSQL(MINISTRY_READ_SQL, MINISTRY_READ_REVERSE_SQL),
    ]
