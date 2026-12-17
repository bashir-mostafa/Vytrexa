from django.db import migrations


class Migration(migrations.Migration):
    dependencies = [('operations', '0004_inpatient_workflow')]
    operations = [
        migrations.RunSQL(
            """
            ALTER TABLE public.bed DROP CONSTRAINT IF EXISTS bed_status_check;
            ALTER TABLE public.bed ADD CONSTRAINT bed_status_check
                CHECK (status IN ('available', 'occupied', 'maintenance', 'reserved', 'cleaning'));
            """,
            migrations.RunSQL.noop,
        ),
    ]
