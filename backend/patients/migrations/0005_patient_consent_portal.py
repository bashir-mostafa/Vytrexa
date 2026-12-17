from django.db import migrations, models


OWN_PATIENT = """
    EXISTS (
        SELECT 1 FROM public.master_patient p
        WHERE p.id = {table}.patient_id
          AND p.portal_user_id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
          AND p.is_active AND p.deleted_at IS NULL AND p.merged_into_id IS NULL
    )
"""

LINK_OWNER = OWN_PATIENT.format(table='patient_link')
REQUEST_OWNER = OWN_PATIENT.format(table='access_request')
CONSENT_OWNER = OWN_PATIENT.format(table='consent')


class Migration(migrations.Migration):
    dependencies = [('patients', '0004_registry_scoped_link_read')]

    operations = [
        migrations.AddField(
            model_name='accessrequest', name='requested_scope',
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name='accessrequest', name='requested_expires_at',
            field=models.DateTimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name='consent', name='authorization_method',
            field=models.CharField(default='legacy', max_length=20),
        ),
        migrations.AddField(
            model_name='consent', name='authorization_reference',
            field=models.CharField(blank=True, default='', max_length=255),
        ),
        migrations.RunSQL(
            sql=f"""
                CREATE POLICY policy_patient_link_portal_read ON public.patient_link
                FOR SELECT USING (deleted_at IS NULL AND {LINK_OWNER});
                CREATE POLICY policy_access_request_portal_read ON public.access_request
                FOR SELECT USING ({REQUEST_OWNER});
                CREATE POLICY policy_access_request_portal_update ON public.access_request
                FOR UPDATE USING ({REQUEST_OWNER}) WITH CHECK ({REQUEST_OWNER});
                CREATE POLICY policy_consent_portal_read ON public.consent
                FOR SELECT USING ({CONSENT_OWNER});
                CREATE POLICY policy_consent_portal_insert ON public.consent
                FOR INSERT WITH CHECK (
                    {CONSENT_OWNER}
                    AND granted_by_user_id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
                    AND authorization_method = 'patient_portal'
                    AND EXISTS (
                        SELECT 1 FROM public.patient_link l
                        WHERE l.patient_id = consent.patient_id
                          AND l.organization_id = consent.organization_id AND l.deleted_at IS NULL
                    )
                );
                CREATE POLICY policy_consent_portal_update ON public.consent
                FOR UPDATE USING ({CONSENT_OWNER}) WITH CHECK ({CONSENT_OWNER});
            """,
            reverse_sql="""
                DROP POLICY IF EXISTS policy_consent_portal_update ON public.consent;
                DROP POLICY IF EXISTS policy_consent_portal_insert ON public.consent;
                DROP POLICY IF EXISTS policy_consent_portal_read ON public.consent;
                DROP POLICY IF EXISTS policy_access_request_portal_update ON public.access_request;
                DROP POLICY IF EXISTS policy_access_request_portal_read ON public.access_request;
                DROP POLICY IF EXISTS policy_patient_link_portal_read ON public.patient_link;
            """,
        ),
    ]
