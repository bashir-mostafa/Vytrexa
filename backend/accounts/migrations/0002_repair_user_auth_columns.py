from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0001_initial'),
    ]

    operations = [
        migrations.RunSQL(
            sql=[
                "ALTER TABLE app_user ADD COLUMN IF NOT EXISTS password VARCHAR(128) NOT NULL DEFAULT ''",
                """
                DO $$
                BEGIN
                    IF EXISTS (
                        SELECT 1 FROM information_schema.columns
                        WHERE table_schema = current_schema()
                          AND table_name = 'app_user'
                          AND column_name = 'password_hash'
                    ) THEN
                        UPDATE app_user
                        SET password = password_hash
                        WHERE password = '' AND password_hash <> '';
                    END IF;
                END
                $$;
                """,
                "ALTER TABLE app_user ALTER COLUMN password DROP DEFAULT",
                "ALTER TABLE app_user ADD COLUMN IF NOT EXISTS last_login TIMESTAMPTZ",
            ],
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
