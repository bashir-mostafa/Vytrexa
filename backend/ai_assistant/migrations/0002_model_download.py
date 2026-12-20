from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [('ai_assistant', '0001_model_management')]

    operations = [
        migrations.CreateModel(name='ModelDownload', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=200, unique=True)),
            ('status', models.CharField(default='paused', max_length=20)),
            ('run_id', models.UUIDField(null=True)),
            ('layers', models.JSONField(default=dict)),
            ('message', models.TextField(blank=True, default='')),
            ('updated_at', models.DateTimeField(auto_now=True)),
            ('created_at', models.DateTimeField(auto_now_add=True)),
        ]),
    ]
