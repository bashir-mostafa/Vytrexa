import unicodedata

from django.db import migrations, models
import django.db.models.deletion


def import_existing(apps, schema_editor):
    connection = schema_editor.connection
    with connection.cursor() as cursor:
        cursor.execute("""
            SELECT id FROM public.app_user
            WHERE is_ministry_staff AND is_superuser AND is_active AND deleted_at IS NULL
            ORDER BY id LIMIT 1
        """)
        user = cursor.fetchone()
        if not user:
            return
        cursor.execute("SELECT current_setting('custom.app.current_user_id', true)")
        previous = cursor.fetchone()[0] or ''
        cursor.execute("SELECT set_config('custom.app.current_user_id', %s, true)", [str(user[0])])
    try:
        Template = apps.get_model('core', 'DepartmentTemplate')
        Department = apps.get_model('core', 'Department')
        alias = connection.alias
        used = set()
        for department in Department._base_manager.using(alias).filter(deleted_at__isnull=True).order_by('pk'):
            name = ' '.join(department.name.split())
            key = unicodedata.normalize('NFKC', name).casefold()
            if not key:
                continue
            template, _ = Template.objects.using(alias).get_or_create(normalized_name=key, defaults={'name': name})
            pair = (department.organization_id, template.pk)
            if pair not in used:
                Department._base_manager.using(alias).filter(pk=department.pk).update(template_id=template.pk)
                used.add(pair)
    finally:
        with connection.cursor() as cursor:
            cursor.execute("SELECT set_config('custom.app.current_user_id', %s, true)", [previous])


class Migration(migrations.Migration):
    dependencies = [('core', '0021_link_directorates_to_ministry')]
    operations = [
        migrations.CreateModel(name='DepartmentTemplate', fields=[
            ('id', models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name='ID')),
            ('name', models.CharField(max_length=255)),
            ('normalized_name', models.CharField(editable=False, max_length=255, unique=True)),
        ], options={'db_table': 'department_template', 'ordering': ['name', 'id']}),
        migrations.AddField(model_name='department', name='template', field=models.ForeignKey(
            blank=True, null=True, on_delete=django.db.models.deletion.PROTECT,
            related_name='assignments', to='core.departmenttemplate',
        )),
        migrations.RunPython(import_existing, migrations.RunPython.noop),
        migrations.AddConstraint(model_name='department', constraint=models.UniqueConstraint(
            fields=('organization', 'template'), condition=models.Q(deleted_at__isnull=True),
            name='unique_department_template_per_org',
        )),
    ]
