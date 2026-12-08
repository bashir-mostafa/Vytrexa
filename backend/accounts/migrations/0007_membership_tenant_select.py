from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0006_membership_self_read'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                DROP POLICY IF EXISTS policy_membership_select ON membership;
                CREATE POLICY policy_membership_select ON membership
                    FOR SELECT
                    USING (
                        organization_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                    );
            """,
            reverse_sql="""
                DROP POLICY policy_membership_select ON membership;
                CREATE POLICY policy_membership_select ON membership
                    FOR SELECT
                    USING (
                        organization_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                    );
            """,
        ),
    ]
