from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0002_repair_user_auth_columns'),
    ]

    operations = [
        migrations.RunSQL(
            sql=[
                "ALTER TABLE app_user ADD COLUMN IF NOT EXISTS organization_id BIGINT",
                "ALTER TABLE app_user ADD COLUMN IF NOT EXISTS default_department_id BIGINT",
                """
                DO $$
                BEGIN
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint
                        WHERE conrelid = 'app_user'::regclass
                          AND contype = 'f'
                          AND pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (organization_id)%'
                    ) THEN
                        ALTER TABLE app_user
                            ADD CONSTRAINT app_user_organization_id_fkey
                            FOREIGN KEY (organization_id) REFERENCES organization(id)
                            ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
                    END IF;
                    IF NOT EXISTS (
                        SELECT 1 FROM pg_constraint
                        WHERE conrelid = 'app_user'::regclass
                          AND contype = 'f'
                          AND pg_get_constraintdef(oid) LIKE 'FOREIGN KEY (default_department_id)%'
                    ) THEN
                        ALTER TABLE app_user
                            ADD CONSTRAINT app_user_default_department_id_fkey
                            FOREIGN KEY (default_department_id) REFERENCES department(id)
                            ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED;
                    END IF;
                END
                $$;
                """,
            ],
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
