from django.db import migrations


TENANT = "COALESCE(NULLIF(current_setting('app.current_tenant_id', true), ''), '-1')::bigint"


class Migration(migrations.Migration):
    dependencies = [('clinical', '0003_lab_referral')]
    operations = [
        migrations.RunSQL(
            f"""
            CREATE POLICY policy_lab_order_assigned_update ON public.clinical_order
            AS RESTRICTIVE FOR UPDATE
            USING (order_type <> 'lab' OR organization_id = {TENANT} OR assigned_organization_id = {TENANT})
            WITH CHECK (order_type <> 'lab' OR organization_id = {TENANT} OR assigned_organization_id = {TENANT});
            """,
            "DROP POLICY policy_lab_order_assigned_update ON public.clinical_order;",
        ),
    ]
