from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [('ministry', '0001_ministry_aggregate_rls'), ('operations', '0011_care_policies')]
    operations = [
        migrations.RunSQL(
            """
            DO $$
            DECLARE t text;
            BEGIN
                FOREACH t IN ARRAY ARRAY['emergency_visit', 'surgery_booking', 'imaging_report', 'care_referral'] LOOP
                    EXECUTE format(
                        'CREATE POLICY ministry_care_aggregate ON %I FOR SELECT USING (EXISTS (SELECT 1 FROM app_user u WHERE u.id = COALESCE(NULLIF(current_setting(''custom.app.current_user_id'', true), ''''), ''-1'')::bigint AND u.is_ministry_staff AND u.is_active AND u.deleted_at IS NULL))', t
                    );
                END LOOP;
            END $$;
            """,
            """
            DROP POLICY ministry_care_aggregate ON emergency_visit;
            DROP POLICY ministry_care_aggregate ON surgery_booking;
            DROP POLICY ministry_care_aggregate ON imaging_report;
            DROP POLICY ministry_care_aggregate ON care_referral;
            """,
        ),
    ]
