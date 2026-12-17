import django.db.models.deletion
from django.db import migrations, models

TENANT = "COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint"


class Migration(migrations.Migration):
    dependencies = [
        ('clinical', '0004_lab_referral_update_policy'),
        ('core', '0017_pharmacy_directory'),
        ('pharmacy', '0001_initial'),
    ]
    operations = [
        migrations.AddField(
            model_name='prescription', name='quantity_prescribed',
            field=models.PositiveIntegerField(null=True, blank=True),
        ),
        migrations.AddField(
            model_name='prescription', name='assigned_organization',
            field=models.ForeignKey(null=True, blank=True, on_delete=django.db.models.deletion.PROTECT,
                                    related_name='assigned_prescriptions', to='core.organization'),
        ),
        migrations.AddConstraint(
            model_name='prescription',
            constraint=models.CheckConstraint(
                condition=models.Q(quantity_prescribed__isnull=True) | models.Q(quantity_prescribed__gt=0),
                name='ck_rx_quantity_positive',
            ),
        ),
        migrations.RunSQL(
            f"""
            SET CONSTRAINTS ALL IMMEDIATE;
            ALTER TABLE public.prescription DISABLE ROW LEVEL SECURITY;
            ALTER TABLE public.medication_dispense DISABLE ROW LEVEL SECURITY;
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM public.medication_dispense
                    WHERE deleted_at IS NULL AND status <> 'cancelled'
                    GROUP BY prescription_id HAVING count(DISTINCT organization_id) > 1
                ) THEN
                    RAISE EXCEPTION 'Multiple pharmacies have dispensed a prescription; resolve assignments before migration';
                END IF;
            END $$;
            DO $$
            DECLARE owner_id bigint;
            BEGIN
                FOR owner_id IN SELECT DISTINCT organization_id FROM public.prescription LOOP
                    PERFORM set_config('app.current_tenant_id', owner_id::text, true);
                    UPDATE public.prescription p SET assigned_organization_id = d.organization_id
                    FROM (
                        SELECT prescription_id, min(organization_id) AS organization_id
                        FROM public.medication_dispense
                        WHERE deleted_at IS NULL AND status <> 'cancelled' GROUP BY prescription_id
                    ) d
                    WHERE p.id = d.prescription_id AND p.organization_id = owner_id;
                END LOOP;
                PERFORM set_config('app.current_tenant_id', '-1', true);
            END $$;
            SET CONSTRAINTS ALL IMMEDIATE;
            ALTER TABLE public.medication_dispense ENABLE ROW LEVEL SECURITY;
            ALTER TABLE public.medication_dispense FORCE ROW LEVEL SECURITY;
            ALTER TABLE public.prescription ENABLE ROW LEVEL SECURITY;
            ALTER TABLE public.prescription FORCE ROW LEVEL SECURITY;
            CREATE POLICY policy_prescription_assigned_update ON public.prescription
            AS RESTRICTIVE FOR UPDATE
            USING (organization_id = {TENANT} OR assigned_organization_id = {TENANT})
            WITH CHECK (organization_id = {TENANT} OR assigned_organization_id = {TENANT});
            """,
            "DROP POLICY policy_prescription_assigned_update ON public.prescription;",
        ),
    ]
