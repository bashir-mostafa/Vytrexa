from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [('core', '0014_enable_organization_department_rls')]
    operations = [
        migrations.RunSQL(
            """
            CREATE POLICY policy_organization_shared_hq_select ON public.organization FOR SELECT USING (
                org_type = 'hq' AND governorate = '' AND deleted_at IS NULL
                AND EXISTS (
                    SELECT 1 FROM public.app_user u
                    JOIN public.ministry_governorate_scope s ON s.user_id = u.id
                    JOIN public.governorate g ON g.id = s.governorate_id
                    WHERE u.id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                      AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
                      AND s.is_active AND g.is_active
                      AND (s.permissions ->> 'facilities.view' = 'true'
                        OR s.permissions ->> 'facilities.create' = 'true'
                        OR s.permissions ->> 'facilities.update' = 'true')
                )
            );
            """,
            "DROP POLICY policy_organization_shared_hq_select ON public.organization;",
        ),
    ]
