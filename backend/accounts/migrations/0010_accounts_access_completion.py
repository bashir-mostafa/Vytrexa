from django.db import migrations, models
from django.db.models import Q


def copy_legacy_membership_departments(apps, schema_editor):
    Membership = apps.get_model('accounts', 'Membership')
    through = Membership.departments.through
    rows = [
        through(membership_id=membership.id, department_id=membership.department_id)
        for membership in Membership.objects.exclude(department_id__isnull=True).iterator()
    ]
    through.objects.bulk_create(rows, ignore_conflicts=True)


class Migration(migrations.Migration):
    dependencies = [('accounts', '0009_membership_department_professionallicense_department_and_more')]

    operations = [
        migrations.AddConstraint(
            model_name='user',
            constraint=models.UniqueConstraint(
                fields=('national_id',),
                condition=Q(national_id__isnull=False) & ~Q(national_id=''),
                name='uniq_app_user_national_id_when_present',
            ),
        ),
        migrations.AddField(
            model_name='membership',
            name='departments',
            field=models.ManyToManyField(
                blank=True,
                db_table='membership_department',
                related_name='member_memberships',
                to='core.department',
            ),
        ),
        migrations.RunPython(copy_legacy_membership_departments, migrations.RunPython.noop),
    ]
