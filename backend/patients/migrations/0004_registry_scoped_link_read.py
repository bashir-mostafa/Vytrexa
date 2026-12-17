from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [
        ('patients', '0003_masterpatient_portal_user'),
        ('accounts', '0013_membership_ministry_read'),
    ]

    operations = [
        migrations.RunSQL(
            sql="""
                CREATE POLICY policy_patient_link_registry_scope
                ON public.patient_link FOR SELECT TO public
                USING (
                    deleted_at IS NULL
                    AND COALESCE(NULLIF(current_setting('custom.app.is_ministry_staff', true), ''), 'false') = 'true'
                    AND EXISTS (
                        SELECT 1 FROM public.ministry_governorate_scope s
                        JOIN public.governorate g ON g.id = s.governorate_id
                        JOIN public.organization o ON o.governorate = g.name
                        WHERE o.id = patient_link.organization_id
                          AND o.is_active AND o.deleted_at IS NULL AND g.is_active AND s.is_active
                          AND s.user_id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                          AND (
                              s.permissions ->> 'registry.view' = 'true'
                              OR s.permissions ->> 'registry.update' = 'true'
                              OR s.permissions ->> 'registry.link' = 'true'
                          )
                    )
                );
            """,
            reverse_sql="DROP POLICY IF EXISTS policy_patient_link_registry_scope ON public.patient_link;",
        ),
    ]
