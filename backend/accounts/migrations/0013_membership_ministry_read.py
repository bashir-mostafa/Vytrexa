from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [('accounts', '0012_ministry_governorate_scope')]

    operations = [
        migrations.RunSQL(
            sql="""
                CREATE POLICY policy_membership_ministry_select
                ON public.membership FOR SELECT TO public
                USING (
                    COALESCE(NULLIF(current_setting('custom.app.is_ministry_staff', true), ''), 'false') = 'true'
                    AND (
                        EXISTS (
                            SELECT 1 FROM public.app_user u
                            WHERE u.id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                              AND u.is_superuser AND u.is_active AND u.deleted_at IS NULL
                        )
                        OR EXISTS (
                            SELECT 1
                            FROM public.ministry_governorate_scope s
                            JOIN public.governorate g ON g.id = s.governorate_id
                            JOIN public.organization o ON o.governorate = g.name
                            WHERE o.id = membership.organization_id
                              AND s.user_id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                              AND s.is_active AND g.is_active AND o.deleted_at IS NULL
                              AND (
                                  s.permissions ->> 'managers.view' = 'true'
                                  OR s.permissions ->> 'managers.assign' = 'true'
                                  OR s.permissions ->> 'managers.revoke' = 'true'
                              )
                        )
                    )
                );
            """,
            reverse_sql="DROP POLICY IF EXISTS policy_membership_ministry_select ON public.membership;",
        ),
    ]
