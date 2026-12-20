from collections import defaultdict
from datetime import timedelta

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from accounts.models import User
from clinical.models import Diagnosis, Encounter
from core.context import (get_current_tenant_id, get_current_user_id, get_is_ministry_staff,
                          restore_context, set_current_user_id, set_current_tenant_id, set_is_ministry_staff)
from core.models import Department, FacilityType, Organization
from patients.models import MasterPatient, PatientLink


# Mapcarta/ OpenStreetMap contributors. Coordinates identify sites, not entrances.
SITES = (
    ('دمشق', 'مشفى المواساة الجامعي', 33.51264, 36.26314, '27629530'),
    ('حلب', 'مشفى حلب الجامعي', 36.21083, 37.12799, 'W234921504'),
    ('حلب', 'مشفى الرازي', 36.21100, 37.13957, 'W204091237'),
    ('الحسكة', 'المستشفى الوطني بالحسكة', 36.50798, 40.76137, 'W356331722'),
    ('الحسكة', 'مشفى الرازي بالقامشلي', 37.05268, 41.22259, 'N4612154796'),
)

# Most recent week first. Synthetic counts for the marked demo sites.
WEEKS = (
    ('دمشق', 'J10', (36, 12, 10, 11, 15)),
    ('حلب', 'J10', (14, 14, 15, 13, 14)),
    ('الحسكة', 'J10', (11, 0, 0, 0, 0)),
    ('الحسكة', 'A09', (9, 8, 7, 9, 8)),
    ('حلب', 'A09', (26, 10, 11, 9, 10)),
    ('دمشق', 'A09', (4, 6, 8, 7, 7)),
)


class Command(BaseCommand):
    help = 'Insert marked synthetic surveillance visits into the Vytrexa demo database once.'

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
        root = Organization.objects.select_for_update().get(name='وزارة الصحة', org_type='hq', deleted_at=None)
        if not Organization.objects.filter(name='مستشفى فيتريكسا التجريبي').exists():
            raise CommandError('Demo environment required')
        provider, created = User.all_objects.get_or_create(username='demo-surveillance-v1', defaults={
            'email': 'demo-surveillance-v1@example.test', 'full_name': 'طبيب تجريبي للرصد', 'is_active': False})
        if created:
            provider.set_unusable_password()
            provider.save(update_fields=['password'])
        else:
            self.stdout.write('Demo batch already installed. No changes.')
            return
        modules = FacilityType.objects.get(code='hospital').default_modules
        sites = defaultdict(list)
        for area, name, lat, lon, _ in SITES:
            parent = Organization.objects.filter(org_type='directorate', governorate=area, parent=root,
                                                  is_active=True, deleted_at=None, name__startswith='مديرية').first()
            if not parent:
                parent = Organization.objects.create(name=f'مديرية الصحة في {area} (تجريبي)', parent=root,
                    governorate=area, org_type='directorate', enabled_modules={'ministry': True})
            org = Organization.objects.create(name=name + ' (تجريبي)', parent=parent, governorate=area,
                org_type='hospital', latitude=lat, longitude=lon, enabled_modules=modules)
            dept = Department.all_objects.create(organization=org, name='عيادة الرصد التجريبية', code='DEMO-SURV')
            sites[area].append((org, dept))
        set_is_ministry_staff(False)
        now = timezone.now()
        count = 0
        for area, code, weeks in WEEKS:
            for week, size in enumerate(weeks):
                for i in range(size):
                    org, dept = sites[area][i % len(sites[area])]
                    set_current_tenant_id(org.pk)
                    count += 1
                    uid = f'DEMO-SURV-{count:04d}'
                    patient = MasterPatient.objects.create(vytrexa_uid=uid, full_name=f'حالة رصد تجريبية {count}',
                                                           date_of_birth='1990-01-01')
                    PatientLink.all_objects.create(patient=patient, organization=org, local_mrn=uid, is_primary=True)
                    start = now - timedelta(days=7 * week + 1 + i % 5, minutes=i)
                    visit = Encounter.all_objects.create(organization=org, department=dept, patient=patient,
                        provider=provider, encounter_type='outpatient', status='completed', started_at=start,
                        ended_at=start + timedelta(minutes=15), clinical_notes='بيانات اختبار للرصد فقط')
                    diagnosis = Diagnosis.all_objects.create(organization=org, encounter=visit, patient=patient,
                        recorded_by=provider, icd10_code=code, description='تشخيص تجريبي لرصد الأمراض')
                    Encounter.all_objects.filter(pk=visit.pk).update(created_at=start)
                    Diagnosis.all_objects.filter(pk=diagnosis.pk).update(created_at=start)
        self.stdout.write(f'Sites: {len(SITES)}, synthetic visits: {count}')

