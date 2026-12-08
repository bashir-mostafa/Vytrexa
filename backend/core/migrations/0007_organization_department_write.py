from django.db import migrations


MINISTRY_USER = """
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
"""

ORG_ADMIN = """
EXISTS (
    SELECT 1
    FROM membership
    WHERE membership.organization_id = (
        SELECT COALESCE(
            NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
            -1
        )
    )
      AND membership.user_id = (
          SELECT COALESCE(
              NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
              -1
          )
      )
      AND membership.is_active = true
      AND membership.deleted_at IS NULL
      AND (
          COALESCE(membership.extra_permissions->>'organizations.manage', 'false') = 'true'
          OR EXISTS (
              SELECT 1
              FROM membership_group
              JOIN permission_group
                ON permission_group.id = membership_group.permission_group_id
              WHERE membership_group.membership_id = membership.id
                AND permission_group.deleted_at IS NULL
                AND COALESCE(permission_group.permissions->>'organizations.manage', 'false') = 'true'
          )
      )
)
"""

DEPARTMENT_ADMIN = """
EXISTS (
    SELECT 1
    FROM membership
    WHERE membership.organization_id = (
        SELECT COALESCE(
            NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
            -1
        )
    )
      AND membership.user_id = (
          SELECT COALESCE(
              NULLIF(current_setting('custom.app.current_user_id', true), '')::bigint,
              -1
          )
      )
      AND membership.is_active = true
      AND membership.deleted_at IS NULL
      AND (
          COALESCE(membership.extra_permissions->>'departments.manage', 'false') = 'true'
          OR EXISTS (
              SELECT 1
              FROM membership_group
              JOIN permission_group
                ON permission_group.id = membership_group.permission_group_id
              WHERE membership_group.membership_id = membership.id
                AND permission_group.deleted_at IS NULL
                AND COALESCE(permission_group.permissions->>'departments.manage', 'false') = 'true'
          )
      )
)
"""


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0007_membership_tenant_select'),
        ('core', '0006_ministry_organization_write'),
    ]

    operations = [
        migrations.RunSQL(
            sql=f"""
                CREATE POLICY policy_organization_admin_insert ON organization
                    FOR INSERT
                    WITH CHECK (
                        parent_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {ORG_ADMIN}
                    );

                CREATE POLICY policy_organization_admin_update ON organization
                    FOR UPDATE
                    USING (
                        id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {ORG_ADMIN}
                    )
                    WITH CHECK (
                        id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {ORG_ADMIN}
                    );

                CREATE POLICY policy_department_ministry_select ON department
                    FOR SELECT
                    USING ({MINISTRY_USER});

                CREATE POLICY policy_department_ministry_insert ON department
                    FOR INSERT
                    WITH CHECK ({MINISTRY_USER});

                CREATE POLICY policy_department_ministry_update ON department
                    FOR UPDATE
                    USING ({MINISTRY_USER})
                    WITH CHECK ({MINISTRY_USER});

                CREATE POLICY policy_department_admin_insert ON department
                    FOR INSERT
                    WITH CHECK (
                        organization_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {DEPARTMENT_ADMIN}
                    );

                CREATE POLICY policy_department_admin_update ON department
                    FOR UPDATE
                    USING (
                        organization_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {DEPARTMENT_ADMIN}
                    )
                    WITH CHECK (
                        organization_id = (
                            SELECT COALESCE(
                                NULLIF(current_setting('app.current_tenant_id', true), '')::bigint,
                                -1
                            )
                        )
                        AND {DEPARTMENT_ADMIN}
                    );
            """,
            reverse_sql="""
                DROP POLICY policy_department_admin_update ON department;
                DROP POLICY policy_department_admin_insert ON department;
                DROP POLICY policy_department_ministry_update ON department;
                DROP POLICY policy_department_ministry_insert ON department;
                DROP POLICY policy_department_ministry_select ON department;
                DROP POLICY policy_organization_admin_update ON organization;
                DROP POLICY policy_organization_admin_insert ON organization;
            """,
        ),
    ]
