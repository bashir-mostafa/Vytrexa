from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


MINISTRY_SCOPE = """
    EXISTS (
        SELECT 1 FROM app_user u
        WHERE u.id = COALESCE(NULLIF(current_setting('custom.app.current_user_id', true), ''), '-1')::bigint
          AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL
          AND (u.is_superuser OR EXISTS (
              SELECT 1 FROM ministry_governorate_scope s
              JOIN governorate g ON g.id = s.governorate_id
              JOIN organization_scope_index o ON o.governorate = g.name
              WHERE s.user_id = u.id AND s.is_active AND g.is_active
                AND s.permissions ->> 'registry.link' = 'true'
                AND o.organization_id = facility_identity_request.organization_id
          ))
    )
"""
TENANT = """organization_id = COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint"""


class Migration(migrations.Migration):
    dependencies = [
        ('patients', '0008_patient_access_notifications'),
        ('core', '0014_enable_organization_department_rls'),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]
    operations = [
        migrations.CreateModel(
            name='FacilityIdentityRequest',
            fields=[
                ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
                ('status', models.CharField(max_length=16, default='pending', choices=[('pending', 'Pending'), ('linked', 'Linked')])),
                ('created_at', models.DateTimeField(auto_now_add=True)),
                ('resolved_at', models.DateTimeField(null=True)),
                ('patient', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='facility_identity_requests', to='patients.masterpatient')),
                ('organization', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='identity_requests', to='core.organization')),
                ('requested_by', models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name='+', to=settings.AUTH_USER_MODEL)),
                ('resolved_by', models.ForeignKey(null=True, on_delete=django.db.models.deletion.PROTECT, related_name='+', to=settings.AUTH_USER_MODEL)),
            ],
            options={'db_table': 'facility_identity_request',
                     'constraints': [models.UniqueConstraint(fields=('patient', 'organization'), name='uq_facility_identity_request')]},
        ),
        migrations.RunSQL(
            f"""
            ALTER TABLE facility_identity_request ENABLE ROW LEVEL SECURITY;
            ALTER TABLE facility_identity_request FORCE ROW LEVEL SECURITY;
            CREATE POLICY identity_request_read ON facility_identity_request FOR SELECT USING (
                ({TENANT}) OR ({MINISTRY_SCOPE.replace("s.permissions ->> 'registry.link' = 'true'", "(s.permissions ->> 'registry.link' = 'true' OR s.permissions ->> 'registry.view' = 'true' OR s.permissions ->> 'registry.update' = 'true')")})
            );
            CREATE POLICY identity_request_create ON facility_identity_request FOR INSERT WITH CHECK ({MINISTRY_SCOPE});
            CREATE POLICY identity_request_resolve ON facility_identity_request FOR UPDATE USING ({TENANT}) WITH CHECK ({TENANT});
            GRANT SELECT, INSERT, UPDATE ON facility_identity_request TO vytrexa_app;
            GRANT USAGE, SELECT ON SEQUENCE facility_identity_request_id_seq TO vytrexa_app;
            """,
            "DROP POLICY identity_request_resolve ON facility_identity_request; "
            "DROP POLICY identity_request_create ON facility_identity_request; "
            "DROP POLICY identity_request_read ON facility_identity_request; "
            "ALTER TABLE facility_identity_request DISABLE ROW LEVEL SECURITY;",
        ),
    ]
