from django.db import migrations


class Migration(migrations.Migration):

    dependencies = [
        ('accounts', '0003_repair_user_tenant_columns'),
    ]

    operations = [
        migrations.RunSQL(
            sql="ALTER TABLE app_user DROP COLUMN IF EXISTS password_hash",
            reverse_sql=migrations.RunSQL.noop,
        ),
    ]
