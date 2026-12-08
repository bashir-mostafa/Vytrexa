from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('core', '0004_portal_organization_discovery'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                DROP POLICY policy_organization_context_select ON organization;
                CREATE POLICY policy_organization_context_select ON organization
                    FOR SELECT
                    USING (
                        id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        OR EXISTS (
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
                        OR EXISTS (
                            SELECT 1 FROM membership
                            WHERE membership.organization_id = organization.id
                              AND membership.user_id = (
                                  SELECT COALESCE(
                                      NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                      -1
                                  )
                              )
                              AND membership.is_active = true
                              AND membership.deleted_at IS NULL
                        )
                    );
            """,
            reverse_sql="""
                DROP POLICY policy_organization_context_select ON organization;
                CREATE POLICY policy_organization_context_select ON organization
                    FOR SELECT
                    USING (
                        id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        OR EXISTS (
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
                        OR EXISTS (
                            SELECT 1 FROM membership
                            WHERE membership.organization_id = organization.id
                              AND membership.user_id = (
                                  SELECT COALESCE(
                                      NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
                                      -1
                                  )
                              )
                              AND membership.is_active = true
                              AND membership.deleted_at IS NULL
                        )
                    );
            """,
        ),
    ]
