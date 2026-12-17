from django.db import migrations


USER_ID = "COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint"
TENANT_ID = "COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint"
MINISTRY_SCOPE = f"""
    EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
        AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
        AND (u.is_superuser OR EXISTS (
            SELECT 1 FROM public.ministry_governorate_scope s
            JOIN public.governorate g ON g.id = s.governorate_id
            WHERE s.user_id = u.id AND s.is_active AND g.is_active
              AND g.name = {{governorate}} {{permission}}
        )))
"""


def ministry_scope(governorate, permission=None):
    permission_sql = f"AND s.permissions ->> '{permission}' = 'true'" if permission else ''
    return MINISTRY_SCOPE.format(governorate=governorate, permission=permission_sql)


def department_scope(permission=None):
    return f"""EXISTS (SELECT 1 FROM public.organization_scope_index o
        WHERE o.organization_id = department.organization_id
          AND {ministry_scope('o.governorate', permission)})"""


MINISTRY_USER = f"""EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
    AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL)"""

# A small directory projection avoids a policy cycle between organization and
# membership while retaining governorate restrictions on ministry membership reads.
FORWARD = f"""
    CREATE TABLE public.organization_scope_index (
        organization_id bigint PRIMARY KEY,
        parent_id bigint,
        governorate varchar(100) NOT NULL
    );
    INSERT INTO public.organization_scope_index (organization_id, parent_id, governorate)
        SELECT id, parent_id, governorate FROM public.organization;

    CREATE FUNCTION public.sync_organization_scope_index() RETURNS trigger
    LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
    BEGIN
        IF TG_OP = 'DELETE' THEN
            DELETE FROM organization_scope_index WHERE organization_id = OLD.id;
            RETURN OLD;
        END IF;
        INSERT INTO organization_scope_index (organization_id, parent_id, governorate)
            VALUES (NEW.id, NEW.parent_id, NEW.governorate)
            ON CONFLICT (organization_id) DO UPDATE
            SET parent_id = EXCLUDED.parent_id, governorate = EXCLUDED.governorate;
        RETURN NEW;
    END;
    $$;
    CREATE TRIGGER organization_scope_index_sync
        AFTER INSERT OR UPDATE OF parent_id, governorate OR DELETE ON public.organization
        FOR EACH ROW EXECUTE FUNCTION public.sync_organization_scope_index();

    DROP POLICY policy_membership_ministry_select ON public.membership;
    CREATE POLICY policy_membership_ministry_select ON public.membership FOR SELECT USING (
        COALESCE(NULLIF(current_setting('custom.app.is_ministry_staff', true), ''), 'false') = 'true'
        AND (
            EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
                AND u.is_superuser AND u.is_active AND u.deleted_at IS NULL)
            OR EXISTS (
                SELECT 1 FROM public.ministry_governorate_scope s
                JOIN public.governorate g ON g.id = s.governorate_id
                JOIN public.organization_scope_index o ON o.governorate = g.name
                WHERE o.organization_id = membership.organization_id AND s.user_id = {USER_ID}
                  AND s.is_active AND g.is_active
                  AND (s.permissions ->> 'managers.view' = 'true'
                    OR s.permissions ->> 'managers.assign' = 'true'
                    OR s.permissions ->> 'managers.revoke' = 'true')
            )
        )
    );

    DROP POLICY policy_organization_context_select ON public.organization;
    CREATE POLICY policy_organization_context_select ON public.organization FOR SELECT USING (
        id = {TENANT_ID}
        OR {ministry_scope('organization.governorate')}
        OR EXISTS (SELECT 1 FROM public.membership m WHERE m.organization_id = organization.id
            AND m.user_id = {USER_ID} AND m.is_active AND m.deleted_at IS NULL)
        OR EXISTS (
            SELECT 1 FROM public.membership m
            JOIN public.organization_scope_index o ON o.organization_id = m.organization_id
            WHERE o.parent_id = organization.id AND m.user_id = {USER_ID}
              AND m.is_active AND m.deleted_at IS NULL
        )
        OR (parent_id = {TENANT_ID} AND EXISTS (
            SELECT 1 FROM public.membership m WHERE m.organization_id = {TENANT_ID}
              AND m.user_id = {USER_ID} AND m.is_active AND m.deleted_at IS NULL
              AND (m.extra_permissions ->> 'organizations.manage' = 'true' OR EXISTS (
                  SELECT 1 FROM public.membership_group mg
                  JOIN public.permission_group pg ON pg.id = mg.permission_group_id
                  WHERE mg.membership_id = m.id AND pg.deleted_at IS NULL
                    AND pg.permissions ->> 'organizations.manage' = 'true'
              ))
        ))
    );
    CREATE POLICY policy_department_tenant_select ON public.department FOR SELECT
        USING (organization_id = {TENANT_ID});
    DROP POLICY policy_department_ministry_select ON public.department;
    CREATE POLICY policy_department_ministry_select ON public.department FOR SELECT
        USING ({department_scope()});
    DROP POLICY policy_department_ministry_insert ON public.department;
    CREATE POLICY policy_department_ministry_insert ON public.department FOR INSERT
        WITH CHECK ({department_scope('facilities.update')});
    DROP POLICY policy_department_ministry_update ON public.department;
    CREATE POLICY policy_department_ministry_update ON public.department FOR UPDATE
        USING ({department_scope('facilities.update')}) WITH CHECK ({department_scope('facilities.update')});
    DROP POLICY policy_organization_ministry_insert ON public.organization;
    CREATE POLICY policy_organization_ministry_insert ON public.organization FOR INSERT
        WITH CHECK ({ministry_scope('organization.governorate', 'facilities.create')});
    DROP POLICY policy_organization_ministry_update ON public.organization;
    CREATE POLICY policy_organization_ministry_update ON public.organization FOR UPDATE
        USING ({ministry_scope('organization.governorate', 'facilities.update')})
        WITH CHECK ({ministry_scope('organization.governorate', 'facilities.update')});
    ALTER TABLE public.organization ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.organization FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.department ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.department FORCE ROW LEVEL SECURITY;
"""

REVERSE = f"""
    ALTER TABLE public.department NO FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.department DISABLE ROW LEVEL SECURITY;
    ALTER TABLE public.organization NO FORCE ROW LEVEL SECURITY;
    ALTER TABLE public.organization DISABLE ROW LEVEL SECURITY;
    DROP POLICY policy_department_tenant_select ON public.department;
    DROP POLICY policy_department_ministry_select ON public.department;
    CREATE POLICY policy_department_ministry_select ON public.department FOR SELECT USING ({MINISTRY_USER});
    DROP POLICY policy_department_ministry_insert ON public.department;
    CREATE POLICY policy_department_ministry_insert ON public.department FOR INSERT WITH CHECK ({MINISTRY_USER});
    DROP POLICY policy_department_ministry_update ON public.department;
    CREATE POLICY policy_department_ministry_update ON public.department FOR UPDATE
        USING ({MINISTRY_USER}) WITH CHECK ({MINISTRY_USER});
    DROP POLICY policy_organization_ministry_insert ON public.organization;
    CREATE POLICY policy_organization_ministry_insert ON public.organization FOR INSERT WITH CHECK ({MINISTRY_USER});
    DROP POLICY policy_organization_ministry_update ON public.organization;
    CREATE POLICY policy_organization_ministry_update ON public.organization FOR UPDATE
        USING ({MINISTRY_USER}) WITH CHECK ({MINISTRY_USER});
    DROP POLICY policy_organization_context_select ON public.organization;
    CREATE POLICY policy_organization_context_select ON public.organization FOR SELECT USING (
        id = {TENANT_ID}
        OR EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
            AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM public.membership m WHERE m.organization_id = organization.id
            AND m.user_id = {USER_ID} AND m.is_active AND m.deleted_at IS NULL)
    );
    DROP POLICY policy_membership_ministry_select ON public.membership;
    CREATE POLICY policy_membership_ministry_select ON public.membership FOR SELECT USING (
        COALESCE(NULLIF(current_setting('custom.app.is_ministry_staff', true), ''), 'false') = 'true'
        AND (
            EXISTS (SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
                AND u.is_superuser AND u.is_active AND u.deleted_at IS NULL)
            OR EXISTS (
                SELECT 1 FROM public.ministry_governorate_scope s
                JOIN public.governorate g ON g.id = s.governorate_id
                JOIN public.organization o ON o.governorate = g.name
                WHERE o.id = membership.organization_id AND s.user_id = {USER_ID}
                  AND s.is_active AND g.is_active AND o.deleted_at IS NULL
                  AND (s.permissions ->> 'managers.view' = 'true'
                    OR s.permissions ->> 'managers.assign' = 'true'
                    OR s.permissions ->> 'managers.revoke' = 'true')
            )
        )
    );
    DROP TRIGGER organization_scope_index_sync ON public.organization;
    DROP FUNCTION public.sync_organization_scope_index();
    DROP TABLE public.organization_scope_index;
"""


class Migration(migrations.Migration):
    dependencies = [
        ('core', '0013_governorate_db_default'),
        ('accounts', '0013_membership_ministry_read'),
    ]
    operations = [migrations.RunSQL(FORWARD, reverse_sql=REVERSE)]
