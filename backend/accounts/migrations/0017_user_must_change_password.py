from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('accounts', '0016_account_permission_dependencies')]
    operations = [migrations.AddField(model_name='user', name='must_change_password', field=models.BooleanField(default=False))]
