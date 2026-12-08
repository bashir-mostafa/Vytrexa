from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0007_membership_tenant_select'),
        ('core', '0005_secure_ministry_organization_discovery'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                CREATE POLICY policy_organization_ministry_insert ON organization
                    FOR INSERT
                    WITH CHECK (
                        EXISTS (
                            SELECT 1 FROM app_user
                            WHERE app_user.id = (
                                SELECT COALESCE(
                                    NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                    -1
                                )
                            )
                              AND app_user.is_ministry_staff = true
                              AND app_user.is_active = true
                              AND app_user.deleted_at IS NULL
                        )
                    );

                CREATE POLICY policy_organization_ministry_update ON organization
                    FOR UPDATE
                    USING (
                        EXISTS (
                            SELECT 1 FROM app_user
                            WHERE app_user.id = (
                                SELECT COALESCE(
                                    NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                    -1
                                )
                            )
                              AND app_user.is_ministry_staff = true
                              AND app_user.is_active = true
                              AND app_user.deleted_at IS NULL
                        )
                    )
                    WITH CHECK (
                        EXISTS (
                            SELECT 1 FROM app_user
                            WHERE app_user.id = (
                                SELECT COALESCE(
                                    NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                    -1
                                )
                            )
                              AND app_user.is_ministry_staff = true
                              AND app_user.is_active = true
                              AND app_user.deleted_at IS NULL
                        )
                    );

            """,
            reverse_sql="""
                DROP POLICY policy_organization_ministry_update ON organization;
                DROP POLICY policy_organization_ministry_insert ON organization;
            """,
        ),
    ]
