from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0002_safe_tenant_setting_cast'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
            DO $migration$
            DECLARE
                policy_record RECORD;
                using_expression TEXT;
                check_expression TEXT;
                legacy_setting CONSTANT TEXT :=
                    $legacy$current_setting('custom.app.current_tenant_id'::text, true)$legacy$;
                old_setting CONSTANT TEXT :=
                    $old$current_setting('app.current_tenant_id'::text, true)$old$;
                safe_setting CONSTANT TEXT :=
                    $safe$NULLIF(current_setting('app.current_tenant_id'::text, true), ''::text)$safe$;
                statement TEXT;
            BEGIN
                FOR policy_record IN
                    SELECT
                        policy.polname,
                        policy.polrelid,
                        namespace.nspname,
                        relation.relname,
                        pg_get_expr(policy.polqual, policy.polrelid) AS using_expression,
                        pg_get_expr(policy.polwithcheck, policy.polrelid) AS check_expression
                    FROM pg_policy AS policy
                    JOIN pg_class AS relation ON relation.oid = policy.polrelid
                    JOIN pg_namespace AS namespace ON namespace.oid = relation.relnamespace
                LOOP
                    using_expression := policy_record.using_expression;
                    check_expression := policy_record.check_expression;

                    IF using_expression IS NOT NULL THEN
                        using_expression := replace(using_expression, legacy_setting, safe_setting);
                        IF position(safe_setting IN using_expression) = 0 THEN
                            using_expression := replace(using_expression, old_setting, safe_setting);
                        END IF;
                    END IF;
                    IF check_expression IS NOT NULL THEN
                        check_expression := replace(check_expression, legacy_setting, safe_setting);
                        IF position(safe_setting IN check_expression) = 0 THEN
                            check_expression := replace(check_expression, old_setting, safe_setting);
                        END IF;
                    END IF;

                    IF using_expression IS DISTINCT FROM policy_record.using_expression
                       OR check_expression IS DISTINCT FROM policy_record.check_expression THEN
                        statement := format(
                            'ALTER POLICY %I ON %I.%I',
                            policy_record.polname,
                            policy_record.nspname,
                            policy_record.relname
                        );
                        IF using_expression IS NOT NULL THEN
                            statement := statement || format(' USING (%s)', using_expression);
                        END IF;
                        IF check_expression IS NOT NULL THEN
                            statement := statement || format(' WITH CHECK (%s)', check_expression);
                        END IF;
                        EXECUTE statement;
                    END IF;
                END LOOP;
            END
            $migration$;
            """,
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
