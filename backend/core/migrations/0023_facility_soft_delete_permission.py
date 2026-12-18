from django.db import migrations

USER_ID = "COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint"
SCOPE = f"""EXISTS (
    SELECT 1 FROM public.app_user u WHERE u.id = {USER_ID}
    AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
    AND (u.is_superuser OR EXISTS (
        SELECT 1 FROM public.ministry_governorate_scope s
        JOIN public.governorate g ON g.id = s.governorate_id
        WHERE s.user_id = u.id AND s.is_active AND g.is_active
        AND g.name = organization.governorate AND s.permissions ->> 'facilities.delete' = 'true'
    ))
)"""


class Migration(migrations.Migration):
    dependencies = [('core', '0022_department_templates')]
    operations = [migrations.RunSQL(
        f"""
        CREATE POLICY policy_organization_ministry_soft_delete ON public.organization FOR UPDATE
        USING ({SCOPE}) WITH CHECK (deleted_at IS NOT NULL AND NOT is_active AND {SCOPE});
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'vytrexa_app') THEN
                GRANT SELECT, INSERT, UPDATE ON public.department_template TO vytrexa_app;
                GRANT SELECT ON public.organization_scope_index TO vytrexa_app;
                GRANT USAGE, SELECT ON SEQUENCE public.department_template_id_seq TO vytrexa_app;
            END IF;
        END $$;
        """,
        "DROP POLICY policy_organization_ministry_soft_delete ON public.organization;",
    )]
