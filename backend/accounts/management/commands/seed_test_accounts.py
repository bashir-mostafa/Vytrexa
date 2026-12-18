import json
from datetime import date, timedelta
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils import timezone

from accounts.governorate_access import SCOPE_PERMISSIONS
from accounts.models import Membership, MembershipGroup, MinistryGovernorateScope, ProfessionalLicense, User
from accounts.permission_presets import seed_permission_groups
from core.context import (
    get_current_tenant_id, get_current_user_id, get_is_ministry_staff, restore_context,
    set_current_tenant_id, set_current_user_id, set_is_ministry_staff,
)
from core.models import Department, Governorate, Organization
from patients.models import MasterPatient, PatientLink


MINISTRY_SCOPES = {
    'ministry.north': (['الحسكة', 'دمشق'], {'facilities.view', 'facilities.create', 'facilities.update', 'statistics.view'}),
    'ministry.central': (['حمص'], {'facilities.view', 'facilities.create', 'facilities.update', 'managers.view', 'managers.assign'}),
    'ministry.stats': (['دمشق', 'الحسكة'], {'statistics.view'}),
    'ministry.audit': (['دمشق'], {'statistics.view', 'audit.view'}),
    'ministry.registry': (['دمشق'], {'registry.view', 'registry.create', 'registry.update', 'registry.link'}),
    'ministry.licenses': (['دمشق'], {'professionals.view', 'licenses.view', 'licenses.create', 'licenses.update', 'licenses.verify', 'licenses.suspend', 'licenses.revoke'}),
}

FACILITY_GROUPS = {
    'admin': 'facility_admin', 'doctor': 'physician', 'nurse': 'nursing',
    'pharmacist': 'pharmacist', 'lab': 'lab_specialist', 'frontdesk': 'frontdesk_billing',
}
EXTRA_PERMISSIONS = {
    'workforce': {'workforce.view', 'workforce.manage', 'workforce.approve', 'workforce.attend'},
    'supply': {'supply.view', 'supply.manage', 'supply.approve', 'operations.stock.view', 'operations.stock.manage'},
    'inpatient': {'patients.view', 'clinical.view', 'operations.beds.view', 'operations.beds.manage'},
    'imaging': {'patients.view', 'clinical.view', 'clinical.create', 'clinical.update'},
    'care': {'patients.view', 'clinical.view', 'clinical.create', 'clinical.update'},
    'insurance': {'patients.view', 'operations.billing.view', 'operations.billing.manage'},
}
MODULES = dict.fromkeys(('patients', 'clinical', 'diagnostics', 'pharmacy', 'operations',
                         'professional_licenses', 'ai_assistant'), True)
FACILITIES = {
    'hospital': ('مستشفى فيتريكسا التجريبي', 'hospital'),
    'lab': ('مختبر التشخيص التجريبي', 'lab'),
    'pharmacy': ('صيدلية المستشفى التجريبية', 'pharmacy'),
}


class Command(BaseCommand):
    help = 'Create or reset the public synthetic accounts listed on the development login page.'

    def handle(self, *args, **options):
        if not settings.DEBUG or settings.IS_PRODUCTION:
            raise CommandError('Test accounts may only be seeded in a development environment.')
        catalog_path = settings.BASE_DIR / 'frontend' / 'src' / 'data' / 'demoAccounts.json'
        if not catalog_path.exists():
            raise CommandError('The development account catalog is missing.')
        accounts = json.loads(catalog_path.read_text(encoding='utf-8'))
        previous = (get_current_tenant_id(), get_current_user_id(), get_is_ministry_staff())
        try:
            with transaction.atomic():
                users = {}
                for entry in accounts:
                    matches = list(User.objects.filter(email__iexact=entry['email']) | User.objects.filter(username=entry['username']))
                    if matches and (len(matches) != 1 or matches[0].email.lower() != entry['email'].lower()
                                    or matches[0].username != entry['username']):
                        raise CommandError(f"Account identity conflict: {entry['email']}")
                    user = matches[0] if matches else User(email=entry['email'], username=entry['username'])
                    user.full_name = entry['name']
                    user.is_ministry_staff = entry['kind'] in ('super', 'ministry')
                    user.is_superuser = entry['kind'] == 'super'
                    user.is_active = True
                    user.deleted_at = None
                    if not user.check_password(entry['password']):
                        user.set_password(entry['password'])
                    user.save()
                    users[entry['key']] = user

                admin = users['superadmin']
                set_current_tenant_id(None)
                set_current_user_id(admin.pk)
                set_is_ministry_staff(True)
                groups = seed_permission_groups()
                facilities = {}
                for key, (name, org_type) in FACILITIES.items():
                    org = Organization.objects.filter(name=name, org_type=org_type, deleted_at__isnull=True).first()
                    if org is None:
                        org = Organization.objects.create(
                            name=name, org_type=org_type, governorate='دمشق', is_active=True,
                            enabled_modules=MODULES, parent=facilities.get('hospital') if key != 'hospital' else None,
                        )
                    else:
                        org.enabled_modules = {**(org.enabled_modules or {}), **MODULES}
                        org.is_active = True
                        if not org.governorate:
                            org.governorate = 'دمشق'
                        org.save()
                    facilities[key] = org

                for entry in accounts:
                    key, user = entry['key'], users[entry['key']]
                    if entry['kind'] in ('super', 'ministry', 'patient'):
                        user.organization = None
                        user.default_department = None
                        user.save(update_fields=['organization', 'default_department', 'updated_at'])
                    if key in MINISTRY_SCOPES:
                        names, permissions = MINISTRY_SCOPES[key]
                        MinistryGovernorateScope.objects.filter(user=user).exclude(
                            governorate__name__in=names,
                        ).update(is_active=False)
                        for name in names:
                            governorate, _ = Governorate.objects.get_or_create(name=name, defaults={'is_active': True})
                            MinistryGovernorateScope.objects.update_or_create(
                                user=user, governorate=governorate,
                                defaults={'is_active': True, 'permissions': {
                                    code: True for code in permissions
                                }},
                            )
                    if entry['kind'] != 'facility':
                        continue
                    org = facilities['pharmacy' if key == 'pharmacist' else 'lab' if key == 'lab' else 'hospital']
                    set_current_tenant_id(org.pk)
                    department, _ = Department.all_objects.get_or_create(
                        organization=org, code='DEMO-TEST',
                        defaults={'name': 'قسم الاختبارات التجريبية', 'is_active': True},
                    )
                    user.organization = org
                    user.default_department = department
                    user.save(update_fields=['organization', 'default_department', 'updated_at'])
                    Membership.objects.filter(user=user, is_primary=True).exclude(organization=org).update(is_primary=False)
                    membership, _ = Membership.objects.update_or_create(
                        user=user, organization=org,
                        defaults={'department': department, 'is_active': True, 'is_primary': True,
                                  'deleted_at': None, 'extra_permissions': dict.fromkeys(EXTRA_PERMISSIONS.get(key, ()), True)},
                    )
                    if key in FACILITY_GROUPS:
                        group = groups[FACILITY_GROUPS[key]]
                        MembershipGroup.objects.filter(membership=membership).exclude(permission_group=group).delete()
                        MembershipGroup.objects.get_or_create(membership=membership, permission_group=group)
                    else:
                        MembershipGroup.objects.filter(membership=membership).delete()
                    if key in ('doctor', 'nurse', 'pharmacist', 'lab'):
                        ProfessionalLicense.objects.update_or_create(
                            license_number=f'DEMO-TEST-{key.upper()}',
                            defaults={'user': user, 'organization': org, 'department': department,
                                      'specialty': entry['role'], 'status': 'active',
                                      'expires_at': timezone.localdate() + timedelta(days=365),
                                      'issuing_authority': 'هيئة الاختبارات التجريبية'},
                        )

                patient_user = users['patient']
                hospital = facilities['hospital']
                set_current_tenant_id(hospital.pk)
                patient, _ = MasterPatient.objects.get_or_create(
                    vytrexa_uid='VYTREXA-PORTAL-TEST',
                    defaults={'full_name': 'آية المريضة التجريبية', 'date_of_birth': date(1995, 6, 12),
                              'gender': 'female', 'portal_user': patient_user},
                )
                if patient.portal_user_id != patient_user.pk:
                    raise CommandError('The synthetic patient identity is already linked to another account.')
                PatientLink.all_objects.get_or_create(
                    patient=patient, organization=hospital, local_mrn='DEMO-PORTAL-TEST',
                    defaults={'is_primary': True, 'linked_by': admin},
                )
        finally:
            restore_context(*previous)
        self.stdout.write(self.style.SUCCESS(f'{len(accounts)} development test accounts are ready.'))
