from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import User
from core.context import (get_current_tenant_id, get_current_user_id, get_is_ministry_staff,
                          restore_context, set_current_user_id, set_is_ministry_staff)
from core.health_districts import districts, locate
from core.models import FacilityType, Organization


class Command(BaseCommand):
    help = 'Populate the demo health hierarchy using Syrian administrative districts.'

    def handle(self, **options):
        old = get_current_tenant_id(), get_current_user_id(), get_is_ministry_staff()
        try:
            with transaction.atomic():
                self.seed()
        finally:
            restore_context(*old)

    def seed(self):
        admin = User.objects.filter(is_superuser=True, is_active=True).first()
        if not admin:
            raise CommandError('No demo administrator')
        set_current_user_id(admin.pk)
        set_is_ministry_staff(True)
        orgs = Organization.objects.filter(deleted_at=None)
        root = orgs.select_for_update().get(name='وزارة الصحة', org_type='hq')
        if not orgs.filter(name='مستشفى فيتريكسا التجريبي').exists():
            raise CommandError('Demo environment required')
        modules = {code: FacilityType.objects.get(code=code).default_modules
                   for code in ('directorate', 'district')}
        added = moved = directors = 0
        for area, names in districts().items():
            parent, created = orgs.get_or_create(
                parent=root, governorate=area, org_type='directorate', name__startswith='مديرية',
                defaults={'name': f'مديرية الصحة في {area}', 'enabled_modules': modules['directorate']})
            directors += created
            nodes = {}
            for name in names:
                nodes[name], created = orgs.get_or_create(
                    parent=parent, governorate=area, org_type='district', name=name,
                    defaults={'enabled_modules': modules['district']})
                added += created
            sites = orgs.select_for_update().filter(
                governorate=area, parent=parent, latitude__isnull=False, longitude__isnull=False
            ).exclude(org_type__in=['hq', 'directorate', 'district'])
            for site in sites:
                node = nodes.get(locate(area, site.latitude, site.longitude))
                if node and node.is_active and not orgs.filter(parent=site).exists():
                    site.parent = node
                    site.save(update_fields=['parent', 'updated_at'])
                    self.stdout.write(f'{area} / {node.name} / {site.name}')
                    moved += 1
        self.stdout.write(f'New directorates: {directors}, districts: {added}, moved: {moved}')

