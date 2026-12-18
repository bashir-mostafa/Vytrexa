from django.db import migrations

TENANT = "COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint"
TENANT_SQL = TENANT.replace("'", "''")
TARGET_ACCESS = f"""target_id = {TENANT} AND (
    EXISTS (SELECT 1 FROM public.patient_link l WHERE l.patient_id = patient_id_snapshot
        AND l.organization_id = {TENANT} AND l.deleted_at IS NULL)
    OR EXISTS (SELECT 1 FROM public.consent c WHERE c.patient_id = patient_id_snapshot
        AND c.granted_to_org_id = {TENANT} AND c.status = 'active' AND c.revoked_at IS NULL
        AND (c.expires_at IS NULL OR c.expires_at > CURRENT_TIMESTAMP)
        AND (c.scope->'all' = 'true'::jsonb OR c.scope->'encounters' = 'true'::jsonb))
)"""


class Migration(migrations.Migration):
    dependencies = [('operations', '0010_care_services'), ('core', '0018_referral_directory')]
    operations = [
        migrations.RunSQL(
            f"""
            DO $$
            DECLARE t text;
            BEGIN
                FOREACH t IN ARRAY ARRAY['emergency_visit', 'surgery_room', 'surgery_booking', 'imaging_report', 'care_referral'] LOOP
                    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
                    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
                    EXECUTE format('CREATE POLICY care_owner ON %I FOR ALL USING (organization_id = {TENANT_SQL}) WITH CHECK (organization_id = {TENANT_SQL})', t);
                    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO vytrexa_app', t);
                END LOOP;
            END $$;
            CREATE POLICY referral_target_read ON care_referral FOR SELECT USING ({TARGET_ACCESS});
            CREATE POLICY referral_target_update ON care_referral FOR UPDATE USING ({TARGET_ACCESS}) WITH CHECK ({TARGET_ACCESS});
            CREATE FUNCTION guard_referral_target() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN
                IF OLD.organization_id <> {TENANT} THEN
                    IF OLD.target_id <> {TENANT} OR OLD.status <> 'requested'
                        OR NEW.status NOT IN ('accepted', 'rejected') OR NEW.reviewed_by_id IS NULL
                        OR (to_jsonb(NEW) - 'status' - 'reviewed_by_id' - 'updated_at')
                            IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'reviewed_by_id' - 'updated_at') THEN
                        RAISE EXCEPTION 'Invalid external referral update';
                    END IF;
                END IF;
                RETURN NEW;
            END $$;
            CREATE TRIGGER referral_target_guard BEFORE UPDATE ON care_referral
                FOR EACH ROW EXECUTE FUNCTION guard_referral_target();
            ALTER TABLE surgery_team ENABLE ROW LEVEL SECURITY;
            ALTER TABLE surgery_team FORCE ROW LEVEL SECURITY;
            CREATE POLICY surgery_team_tenant ON surgery_team FOR ALL
            USING (EXISTS (SELECT 1 FROM surgery_booking b WHERE b.id = surgerybooking_id AND b.organization_id = {TENANT}))
            WITH CHECK (EXISTS (SELECT 1 FROM surgery_booking b WHERE b.id = surgerybooking_id AND b.organization_id = {TENANT}));
            GRANT SELECT, INSERT, UPDATE, DELETE ON surgery_team TO vytrexa_app;
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO vytrexa_app;
            """,
            migrations.RunSQL.noop,
        ),
    ]
