from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [('core', '0016_lab_referral_directory')]
    operations = [
        migrations.RunSQL(
            """
            CREATE POLICY policy_organization_pharmacy_directory ON public.organization FOR SELECT USING (
                is_active AND deleted_at IS NULL AND enabled_modules ->> 'pharmacy' = 'true'
                AND EXISTS (
                    SELECT 1 FROM public.membership m
                    JOIN public.app_user u ON u.id = m.user_id
                    WHERE m.user_id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                      AND m.organization_id = COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint
                      AND m.is_active AND m.deleted_at IS NULL
                      AND u.is_active AND u.deleted_at IS NULL
                      AND (m.extra_permissions ->> 'clinical.create' = 'true'
                        OR m.extra_permissions ->> 'clinical.update' = 'true' OR EXISTS (
                          SELECT 1 FROM public.membership_group mg
                          JOIN public.permission_group pg ON pg.id = mg.permission_group_id
                          WHERE mg.membership_id = m.id AND pg.deleted_at IS NULL
                            AND (pg.permissions ->> 'clinical.create' = 'true'
                              OR pg.permissions ->> 'clinical.update' = 'true')
                      ))
                )
            );
            """,
            "DROP POLICY policy_organization_pharmacy_directory ON public.organization;",
        ),
    ]

