from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0005_alter_membershipgroup_pk'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                ALTER TABLE membership ENABLE ROW LEVEL SECURITY;
                ALTER TABLE membership FORCE ROW LEVEL SECURITY;
                CREATE POLICY policy_membership_self_select ON membership
                    FOR SELECT
                    USING (
                        user_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                -1
                            )
                        )
                    );
                GRANT SELECT ON membership TO vytrexa_app;
            """,
            reverse_sql="""
                DROP POLICY policy_membership_self_select ON membership;
            """,
        ),
    ]
