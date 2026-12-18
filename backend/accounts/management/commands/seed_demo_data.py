from datetime import datetime, time, timedelta
from decimal import Decimal

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone

from accounts.models import Membership, MembershipGroup, ProfessionalLicense, User
from accounts.permission_presets import seed_permission_groups
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from core.context import (
    get_current_tenant_id,
    get_current_user_id,
    get_is_ministry_staff,
    restore_context,
    set_current_tenant_id,
    set_current_user_id,
    set_is_ministry_staff,
)
from core.models import Department, Organization
from diagnostics.models import LabResult
from operations.models import (
    Appointment,
    Bed,
    BedAdmission,
    Invoice,
    InvoiceItem,
    MedicationStock,
    Payment,
    Ward,
)
from patients.models import Consent, MasterPatient, PatientLink
from pharmacy.models import MedicationDispense


DEMO_PASSWORDS = {
    'ministry': 'DemoMinistry!2026',
    'facility_admin': 'DemoAdmin!2026',
    'physician': 'DemoDoctor!2026',
    'nurse': 'DemoNurse!2026',
    'pharmacist': 'DemoPharm!2026',
    'lab_specialist': 'DemoLab!2026',
    'frontdesk': 'DemoDesk!2026',
}

ALL_MODULES = {
    'patients': True,
    'clinical': True,
    'diagnostics': True,
    'pharmacy': True,
    'operations': True,
    'professional_licenses': True,
    'ai_assistant': True,
}

FACILITY_DEFINITIONS = (
    ('hq', 'وزارة الصحة', 'hq', None),
    ('hospital', 'مستشفى فيتريكسا التجريبي', 'hospital', 'hq'),
    ('clinic', 'عيادة الرعاية الأولية التجريبية', 'clinic', 'hospital'),
    ('lab', 'مختبر التشخيص التجريبي', 'lab', 'hospital'),
    ('pharmacy', 'صيدلية المستشفى التجريبية', 'pharmacy', 'hospital'),
)

DEPARTMENT_DEFINITIONS = {
    'hq': (('GOV', 'الحوكمة والتخطيط'),),
    'hospital': (
        ('IM', 'الطب الباطني'),
        ('ER', 'الطوارئ'),
    ),
    'clinic': (('OPD', 'الرعاية الأولية'),),
    'lab': (('CHEM', 'الكيمياء السريرية'),),
    'pharmacy': (('DISP', 'الصرف الدوائي'),),
}

STAFF_DEFINITIONS = (
    {
        'key': 'ministry',
        'email': 'ministry.demo@vytrexa.example',
        'username': 'demo_ministry',
        'full_name': 'ليلى الحوكمة',
        'role': 'مسؤول وزارة',
        'organization': None,
        'department': None,
        'group': None,
        'license': None,
        'is_ministry_staff': True,
        'scenario': 'استعراض شجرة المنشآت والتراخيص والإحصاءات المجمّعة المحمية.',
    },
    {
        'key': 'facility_admin',
        'email': 'admin.demo@vytrexa.example',
        'username': 'demo_admin',
        'full_name': 'سامي مدير المنشأة',
        'role': 'مسؤول المنشأة',
        'organization': 'hospital',
        'department': 'IM',
        'group': 'facility_admin',
        'license': None,
        'is_ministry_staff': False,
        'scenario': 'إدارة الموظفين ومجموعات الصلاحيات والوحدات وسجلات التدقيق.',
    },
    {
        'key': 'physician',
        'email': 'doctor.demo@vytrexa.example',
        'username': 'demo_doctor',
        'full_name': 'مريم الطبيبة',
        'role': 'طبيب وممارس سريري',
        'organization': 'hospital',
        'department': 'IM',
        'group': 'physician',
        'license': ('DEMO-MD-2026-001', 'الطب الباطني'),
        'is_ministry_staff': False,
        'scenario': 'فتح ملف سريري وتجربة ICD-10 وطلبات LOINC وملخص Ollama الإرشادي.',
    },
    {
        'key': 'nurse',
        'email': 'nurse.demo@vytrexa.example',
        'username': 'demo_nurse',
        'full_name': 'نور التمريض',
        'role': 'التمريض والفرز',
        'organization': 'hospital',
        'department': 'ER',
        'group': 'nursing',
        'license': ('DEMO-RN-2026-001', 'التمريض'),
        'is_ministry_staff': False,
        'scenario': 'متابعة قائمة المواعيد والفرز والزيارات الجارية.',
    },
    {
        'key': 'pharmacist',
        'email': 'pharmacist.demo@vytrexa.example',
        'username': 'demo_pharmacist',
        'full_name': 'عمر الصيدلي',
        'role': 'صيدلي',
        'organization': 'pharmacy',
        'department': 'DISP',
        'group': 'pharmacist',
        'license': ('DEMO-PH-2026-001', 'الصيدلة'),
        'is_ministry_staff': False,
        'scenario': 'مراجعة المخزون والصلاحية وصرف وصفة بموافقة وصول نشطة.',
    },
    {
        'key': 'lab_specialist',
        'email': 'lab.demo@vytrexa.example',
        'username': 'demo_lab',
        'full_name': 'هند اختصاصية المختبر',
        'role': 'اختصاصي المختبر',
        'organization': 'lab',
        'department': 'CHEM',
        'group': 'lab_specialist',
        'license': ('DEMO-LAB-2026-001', 'علوم المختبرات الطبية'),
        'is_ministry_staff': False,
        'scenario': 'مراجعة طلبات المختبر ونتائج LOINC والتحقق منها.',
    },
    {
        'key': 'frontdesk',
        'email': 'frontdesk.demo@vytrexa.example',
        'username': 'demo_frontdesk',
        'full_name': 'رنا الاستقبال والفوترة',
        'role': 'الاستقبال والفوترة',
        'organization': 'hospital',
        'department': 'IM',
        'group': 'frontdesk_billing',
        'license': None,
        'is_ministry_staff': False,
        'scenario': 'إدارة طابور المواعيد والفواتير وحالات الدفع.',
    },
)

PATIENT_DEFINITIONS = (
    {
        'uid': 'VYTREXA-DEMO-001',
        'mrn_suffix': '1001',
        'full_name': 'سارة أحمد محمود',
        'date_of_birth': datetime(1988, 4, 12).date(),
        'gender': 'female',
        'phone': '+00000000001',
        'blood_type': 'O+',
        'allergies': ['البنسلين'],
        'chronic_conditions': [],
    },
    {
        'uid': 'VYTREXA-DEMO-002',
        'mrn_suffix': '1002',
        'full_name': 'خالد يوسف إبراهيم',
        'date_of_birth': datetime(1972, 9, 3).date(),
        'gender': 'male',
        'phone': '+00000000002',
        'blood_type': 'A+',
        'allergies': [],
        'chronic_conditions': ['ارتفاع ضغط الدم'],
    },
    {
        'uid': 'VYTREXA-DEMO-003',
        'mrn_suffix': '1003',
        'full_name': 'ندى سمير حسن',
        'date_of_birth': datetime(1995, 1, 21).date(),
        'gender': 'female',
        'phone': '+00000000003',
        'blood_type': 'B+',
        'allergies': [],
        'chronic_conditions': ['الربو'],
    },
)


def _manager(model):
    return getattr(model, 'all_objects', model.objects)


def _upsert(model, lookup, defaults):
    manager = _manager(model)
    instance = manager.filter(**lookup).order_by('pk').first()
    if instance is None:
        return manager.create(**lookup, **defaults)
    for field, value in defaults.items():
        setattr(instance, field, value)
    instance.save()
    return instance


class Command(BaseCommand):
    help = 'Seed idempotent, synthetic Vytrexa demo facilities, accounts, and records.'

    def add_arguments(self, parser):
        parser.add_argument(
            '--allow-non-debug',
            action='store_true',
            help='Allow public demo accounts to be seeded when DEBUG is disabled.',
        )

    def handle(self, *args, **options):
        if not settings.DEBUG and not options['allow_non_debug']:
            raise CommandError(
                'Demo credentials are public. Use DEBUG mode, or explicitly pass '
                '--allow-non-debug only for an isolated demo environment.'
            )

        previous_context = (
            get_current_tenant_id(),
            get_current_user_id(),
            get_is_ministry_staff(),
        )
        rls_tables = []
        try:
            with transaction.atomic():
                # This command is an administrative fixture loader. RLS
                # context is intentionally absent while it creates the full
                # demo hierarchy, so allow the transaction to see/write all
                # seed rows without changing policies permanently.
                from django.db import connection
                with connection.cursor() as cursor:
                    cursor.execute("""
                        SELECT n.nspname, c.relname
                        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                        WHERE c.relkind = 'r' AND c.relrowsecurity AND c.relforcerowsecurity
                    """)
                    rls_tables = cursor.fetchall()
                    for schema_name, table_name in rls_tables:
                        cursor.execute(
                            'ALTER TABLE %s.%s NO FORCE ROW LEVEL SECURITY' % (
                                connection.ops.quote_name(schema_name),
                                connection.ops.quote_name(table_name),
                            )
                        )
                    cursor.execute('SET LOCAL row_security = off')
                set_current_tenant_id(None)
                set_current_user_id(None)
                set_is_ministry_staff(False)
                self._seed()
            # DDL restoration must happen after the transaction commits.
            from django.db import connection
            with connection.cursor() as cursor:
                for schema_name, table_name in rls_tables:
                    cursor.execute(
                        'ALTER TABLE %s.%s FORCE ROW LEVEL SECURITY' % (
                            connection.ops.quote_name(schema_name),
                            connection.ops.quote_name(table_name),
                        )
                    )
        finally:
            restore_context(*previous_context)

        self.stdout.write(self.style.SUCCESS(
            'Demo seed complete: 5 facilities, 7 staff accounts, 3 synthetic patients, '
            'and clinical and operational workflows.'
        ))

    def _seed(self):
        permission_groups = seed_permission_groups()
        self._prepare_ministry_seed_context()
        organizations, departments = self._seed_facilities()
        staff = self._seed_staff(organizations, departments, permission_groups)
        patients = self._seed_patients(organizations, staff)
        encounters, orders, prescriptions = self._seed_clinical(
            organizations,
            departments,
            staff,
            patients,
        )
        self._seed_operations(
            organizations,
            departments,
            staff,
            patients,
            encounters,
            orders,
            prescriptions,
        )

    def _prepare_ministry_seed_context(self):
        set_current_tenant_id(None)
        set_current_user_id(None)
        ministry_user = User.objects.filter(
            email='ministry.demo@vytrexa.example',
        ).order_by('pk').first()
        if ministry_user is None:
            ministry_user = User.objects.create_user(
                email='ministry.demo@vytrexa.example',
                username='demo_ministry',
                full_name='ليلى الحوكمة',
                password=DEMO_PASSWORDS['ministry'],
                is_ministry_staff=True,
                is_superuser=False,
                organization=None,
                default_department=None,
            )
        else:
            ministry_user.username = 'demo_ministry'
            ministry_user.full_name = 'ليلى الحوكمة'
            ministry_user.is_ministry_staff = True
            ministry_user.is_superuser = False
            ministry_user.is_active = True
            ministry_user.deleted_at = None
            ministry_user.organization = None
            ministry_user.default_department = None
            ministry_user.set_password(DEMO_PASSWORDS['ministry'])
            ministry_user.save()

        set_current_user_id(ministry_user.pk)
        membership_organizations = list(
            Membership.objects.filter(user=ministry_user)
            .values_list('organization_id', flat=True)
            .distinct()
        )
        for organization_id in membership_organizations:
            set_current_tenant_id(organization_id)
            Membership.objects.filter(
                user=ministry_user,
                organization_id=organization_id,
                is_active=True,
                deleted_at__isnull=True,
            ).update(
                is_active=False,
                deleted_at=timezone.now(),
                updated_at=timezone.now(),
            )
        set_current_tenant_id(None)
        set_is_ministry_staff(True)

    def _seed_facilities(self):
        organizations = {}
        for key, name, org_type, parent_key in FACILITY_DEFINITIONS:
            parent = organizations.get(parent_key)
            if key == 'hq':
                existing = Organization.objects.filter(
                    name=name, org_type=org_type, parent__isnull=True, deleted_at__isnull=True,
                ).order_by('pk').first()
                if existing:
                    organizations[key] = existing
                    continue
            organization = _upsert(
                Organization,
                {'name': name, 'org_type': org_type},
                {
                    'parent': parent,
                    'enabled_modules': ALL_MODULES.copy(),
                    'is_active': True,
                    'deleted_at': None,
                },
            )
            organizations[key] = organization

        departments = {}
        for organization_key, definitions in DEPARTMENT_DEFINITIONS.items():
            organization = organizations[organization_key]
            set_current_tenant_id(organization.pk)
            for code, name in definitions:
                departments[(organization_key, code)] = _upsert(
                    Department,
                    {'organization': organization, 'code': code},
                    {'name': name, 'is_active': True, 'deleted_at': None},
                )
        return organizations, departments

    def _seed_staff(self, organizations, departments, permission_groups):
        staff = {}
        for definition in STAFF_DEFINITIONS:
            organization = organizations.get(definition['organization'])
            department = (
                departments.get((definition['organization'], definition['department']))
                if definition['organization'] and definition['department']
                else None
            )
            set_current_tenant_id(organization.pk if organization else None)
            set_current_user_id(None)

            user = User.objects.filter(email=definition['email']).order_by('pk').first()
            user_defaults = {
                'full_name': definition['full_name'],
                'organization': organization,
                'default_department': department,
                'is_active': True,
                'is_ministry_staff': definition['is_ministry_staff'],
                'is_superuser': False,
                'deleted_at': None,
            }
            if user is None:
                user = User.objects.create_user(
                    email=definition['email'],
                    username=definition['username'],
                    password=DEMO_PASSWORDS[definition['key']],
                    **user_defaults,
                )
            else:
                for field, value in user_defaults.items():
                    setattr(user, field, value)
                user.username = definition['username']
                user.set_password(DEMO_PASSWORDS[definition['key']])
                user.save()

            staff[definition['key']] = user
            set_current_user_id(user.pk)

            if definition['group']:
                membership = _upsert(
                    Membership,
                    {'user': user, 'organization': organization},
                    {
                        'extra_permissions': {},
                        'is_active': True,
                        'is_primary': True,
                        'deleted_at': None,
                    },
                )
                permission_group = permission_groups[definition['group']]
                MembershipGroup.objects.filter(
                    membership=membership,
                ).exclude(
                    permission_group=permission_group,
                ).delete()
                MembershipGroup.objects.get_or_create(
                    membership=membership,
                    permission_group=permission_group,
                )

            license_spec = definition['license']
            if license_spec:
                license_number, specialty = license_spec
                _upsert(
                    ProfessionalLicense,
                    {'license_number': license_number},
                    {
                        'user': user,
                        'specialty': specialty,
                        'status': 'active',
                        'expires_at': timezone.localdate() + timedelta(days=365),
                        'issuing_authority': 'هيئة الاعتماد الصحي التجريبية',
                    },
                )
        return staff

    def _seed_patients(self, organizations, staff):
        patients = []
        for definition in PATIENT_DEFINITIONS:
            patient = _upsert(
                MasterPatient,
                {'vytrexa_uid': definition['uid']},
                {
                    'full_name': definition['full_name'],
                    'date_of_birth': definition['date_of_birth'],
                    'gender': definition['gender'],
                    'phone': definition['phone'],
                    'blood_type': definition['blood_type'],
                    'allergies': definition['allergies'],
                    'chronic_conditions': definition['chronic_conditions'],
                    'is_active': True,
                    'deleted_at': None,
                    'merged_into': None,
                },
            )
            patients.append(patient)

            for organization_key in ('hospital', 'clinic', 'lab', 'pharmacy'):
                organization = organizations[organization_key]
                set_current_tenant_id(organization.pk)
                linked_by = staff.get('facility_admin')
                local_mrn = f'DEMO-{organization_key.upper()}-{definition["mrn_suffix"]}'
                existing_link = PatientLink.all_objects.filter(
                    organization=organization,
                    local_mrn=local_mrn,
                ).order_by('pk').first()
                if existing_link is not None and existing_link.patient_id != patient.pk:
                    raise CommandError('Demo MRN is already linked to a different patient.')
                _upsert(
                    PatientLink,
                    {
                        'organization': organization,
                        'local_mrn': local_mrn,
                    },
                    {
                        'patient': patient,
                        'is_primary': organization_key == 'hospital',
                        'linked_by': linked_by,
                        'deleted_at': None,
                    },
                )

        hospital = organizations['hospital']
        lab = organizations['lab']
        pharmacy = organizations['pharmacy']
        grantor = staff['facility_admin']
        for patient in patients:
            set_current_tenant_id(hospital.pk)
            set_current_user_id(grantor.pk)
            for target, scope in (
                (lab, {'lab_results': True, 'clinical_orders': True}),
                (pharmacy, {'prescriptions': True, 'medication_dispenses': True}),
            ):
                _upsert(
                    Consent,
                    {
                        'patient': patient,
                        'granted_by_org': hospital,
                        'granted_to_org': target,
                    },
                    {
                        'granted_by_user': grantor,
                        'scope': scope,
                        'status': Consent.STATUS_ACTIVE,
                        'granted_at': timezone.now(),
                        'expires_at': timezone.now() + timedelta(days=180),
                        'revoked_at': None,
                    },
                )
        return patients

    def _seed_clinical(self, organizations, departments, staff, patients):
        hospital = organizations['hospital']
        lab = organizations['lab']
        physician = staff['physician']
        lab_specialist = staff['lab_specialist']
        now = timezone.now()
        encounters = []
        encounter_specs = (
            ('سعال واحتقان منذ يومين', 'outpatient', 'in_progress', 0),
            ('متابعة ارتفاع ضغط الدم', 'outpatient', 'completed', 1),
            ('ضيق تنفس ومراقبة سريرية', 'inpatient', 'in_progress', 2),
        )
        for index, (complaint, encounter_type, status, patient_index) in enumerate(encounter_specs):
            set_current_tenant_id(hospital.pk)
            set_current_user_id(physician.pk)
            started_at = now - timedelta(hours=2 + index)
            encounter = _upsert(
                Encounter,
                {
                    'organization': hospital,
                    'patient': patients[patient_index],
                    'chief_complaint': complaint,
                },
                {
                    'department': departments[('hospital', 'IM')],
                    'provider': physician,
                    'encounter_type': encounter_type,
                    'status': status,
                    'vital_signs': {
                        'blood_pressure': ['120/80', '145/90', '118/76'][index],
                        'heart_rate': [78, 84, 92][index],
                        'temperature': [36.8, 37.0, 37.4][index],
                        'oxygen_saturation': [98, 97, 94][index],
                    },
                    'clinical_notes': [
                        'الحالة مستقرة، مع توصية بالراحة والمتابعة عند استمرار الأعراض.',
                        'قراءات الضغط مرتفعة قليلًا؛ تمت مراجعة الخطة العلاجية والمتابعة.',
                        'مراقبة التنفس والعلامات الحيوية مع خطة رعاية داخلية.',
                    ][index],
                    'started_at': started_at,
                    'ended_at': started_at + timedelta(minutes=35) if status == 'completed' else None,
                    'deleted_at': None,
                },
            )
            encounters.append(encounter)

        diagnosis_specs = (
            ('J06.9', 'عدوى تنفسية علوية حادة، غير محددة', 'primary'),
            ('I10', 'ارتفاع ضغط الدم الأساسي', 'primary'),
            ('J45.909', 'ربو غير محدد دون مضاعفات', 'primary'),
        )
        diagnoses = []
        for encounter, (code, description, diagnosis_type) in zip(encounters, diagnosis_specs):
            set_current_tenant_id(hospital.pk)
            set_current_user_id(physician.pk)
            diagnoses.append(_upsert(
                Diagnosis,
                {'organization': hospital, 'encounter': encounter, 'icd10_code': code},
                {
                    'patient': encounter.patient,
                    'description': description,
                    'diagnosis_type': diagnosis_type,
                    'recorded_by': physician,
                    'deleted_at': None,
                },
            ))

        order_specs = (
            (encounters[0], '58410-2', 'تعداد دم كامل آلي', 'routine'),
            (encounters[1], '2160-0', 'كرياتينين المصل', 'urgent'),
        )
        orders = []
        for encounter, loinc_code, test_name, priority in order_specs:
            set_current_tenant_id(hospital.pk)
            set_current_user_id(physician.pk)
            order = _upsert(
                ClinicalOrder,
                {
                    'organization': hospital,
                    'encounter': encounter,
                    'loinc_code': loinc_code,
                    'test_name': test_name,
                },
                {
                    'patient': encounter.patient,
                    'ordered_by': physician,
                    'order_type': 'lab',
                    'priority': priority,
                    'status': 'completed',
                    'notes': 'طلب مختبر تجريبي للعرض.',
                    'deleted_at': None,
                },
            )
            orders.append(order)

            set_current_tenant_id(lab.pk)
            set_current_user_id(lab_specialist.pk)
            _upsert(
                LabResult,
                {
                    'organization': lab,
                    'clinical_order': order,
                    'loinc_code': loinc_code,
                },
                {
                    'patient': encounter.patient,
                    'performed_by': lab_specialist,
                    'verified_by': lab_specialist,
                    'result_value': ['7.2', '0.9'][len(orders) - 1],
                    'unit': ['x10^9/L', 'mg/dL'][len(orders) - 1],
                    'reference_range': ['4.0-10.0', '0.6-1.2'][len(orders) - 1],
                    'is_abnormal': False,
                    'is_critical': False,
                    'interpretation': 'ضمن النطاق المرجعي.',
                    'status': 'final',
                    'reported_at': now - timedelta(hours=1),
                    'deleted_at': None,
                },
            )

        prescription_specs = (
            (encounters[0], 'Amoxicillin 500 mg', '500 mg', 'كل 8 ساعات', 7),
            (encounters[1], 'Amlodipine 5 mg', '5 mg', 'مرة يوميًا', 30),
        )
        prescriptions = []
        for encounter, medication_name, dosage, frequency, duration in prescription_specs:
            set_current_tenant_id(hospital.pk)
            set_current_user_id(physician.pk)
            prescriptions.append(_upsert(
                Prescription,
                {'organization': hospital, 'encounter': encounter, 'medication_name': medication_name},
                {
                    'patient': encounter.patient,
                    'prescribed_by': physician,
                    'dosage': dosage,
                    'frequency': frequency,
                    'duration_days': duration,
                    'instructions': 'بيانات وصفة تجريبية للعرض فقط.',
                    'status': 'active',
                    'deleted_at': None,
                },
            ))

        return encounters, orders, prescriptions

    def _seed_operations(
        self,
        organizations,
        departments,
        staff,
        patients,
        encounters,
        orders,
        prescriptions,
    ):
        hospital = organizations['hospital']
        pharmacy = organizations['pharmacy']
        admin = staff['facility_admin']
        pharmacist = staff['pharmacist']
        frontdesk = staff['frontdesk']

        set_current_tenant_id(hospital.pk)
        set_current_user_id(admin.pk)
        ward = _upsert(
            Ward,
            {'organization': hospital, 'name': 'جناح الباطنية التجريبي'},
            {
                'department': departments[('hospital', 'IM')],
                'floor': '2',
                'deleted_at': None,
            },
        )
        beds = []
        for bed_number in ('DEMO-201', 'DEMO-202', 'DEMO-203'):
            beds.append(_upsert(
                Bed,
                {'organization': hospital, 'ward': ward, 'bed_number': bed_number},
                {'deleted_at': None},
            ))

        active_admission = BedAdmission.all_objects.filter(
            organization=hospital,
            bed=beds[2],
            patient=patients[2],
            encounter=encounters[2],
            discharged_at__isnull=True,
            deleted_at__isnull=True,
        ).first()
        if active_admission is None:
            beds[2].refresh_from_db()
            if beds[2].status == 'occupied':
                raise CommandError(
                    'The demo admission bed is already occupied by another record; '
                    'resolve it before reseeding.'
                )
            active_admission = BedAdmission.all_objects.create(
                organization=hospital,
                bed=beds[2],
                patient=patients[2],
                encounter=encounters[2],
            )
        elif beds[2].status != 'occupied':
            beds[2].status = 'occupied'
            beds[2].save(update_fields=['status', 'updated_at'])

        local_day = timezone.localdate()
        appointment_specs = (
            (0, 9, 0, 'checked_in', 'متابعة أعراض تنفسية'),
            (1, 9, 30, 'scheduled', 'مراجعة ضغط الدم'),
            (2, 10, 0, 'scheduled', 'تقييم سريري'),
        )
        for patient_index, hour, minute, status, reason in appointment_specs:
            appointment_date = timezone.make_aware(
                datetime.combine(local_day, time(hour=hour, minute=minute)),
            )
            _upsert(
                Appointment,
                {
                    'organization': hospital,
                    'patient': patients[patient_index],
                    'reason': reason,
                },
                {
                    'department': departments[('hospital', 'IM')],
                    'provider': staff['physician'],
                    'appointment_date': appointment_date,
                    'status': status,
                    'deleted_at': None,
                },
            )

        stock_specs = (
            ('Amoxicillin 500 mg', 'DEMO-AMOX-2026', Decimal('0.25')),
            ('Amlodipine 5 mg', 'DEMO-AMLO-2026', Decimal('0.40')),
        )
        stocks = {}
        for medication_name, batch_number, unit_price in stock_specs:
            set_current_tenant_id(pharmacy.pk)
            set_current_user_id(pharmacist.pk)
            stocks[medication_name] = _upsert(
                MedicationStock,
                {
                    'organization': pharmacy,
                    'batch_number': batch_number,
                },
                {
                    'medication_name': medication_name,
                    'quantity_available': 100,
                    'unit_price': unit_price,
                    'expiry_date': timezone.localdate() + timedelta(days=365),
                    'deleted_at': None,
                },
            )

        amoxicillin_dispense = _upsert(
            MedicationDispense,
            {
                'organization': pharmacy,
                'prescription': prescriptions[0],
                'batch_number': 'DEMO-AMOX-2026',
            },
            {
                'patient': patients[0],
                'dispensed_by': pharmacist,
                'quantity_dispensed': 14,
                'notes': 'عملية صرف تجريبية.',
                'status': 'dispensed',
                'deleted_at': None,
            },
        )
        set_current_tenant_id(hospital.pk)
        set_current_user_id(staff['physician'].pk)
        prescriptions[0].status = 'dispensed'
        prescriptions[0].save(update_fields=['status', 'updated_at'])

        set_current_tenant_id(pharmacy.pk)
        set_current_user_id(pharmacist.pk)
        for medication_name, stock in stocks.items():
            dispensed = MedicationDispense.all_objects.filter(
                organization=pharmacy,
                batch_number=stock.batch_number,
                deleted_at__isnull=True,
            ).exclude(
                status='cancelled',
            ).aggregate(total=Sum('quantity_dispensed'))['total'] or 0
            stock.quantity_available = max(100 - dispensed, 0)
            stock.save(update_fields=['quantity_available', 'updated_at'])

        set_current_tenant_id(hospital.pk)
        set_current_user_id(frontdesk.pk)
        billing_specs = (
            (0, [( 'encounter', 'رسوم زيارة سريرية', Decimal('120.00'), encounters[0].pk)], None),
            (1, [
                ('encounter', 'رسوم زيارة سريرية', Decimal('80.00'), encounters[1].pk),
                ('pharmacy', 'صرف أدوية', Decimal('30.00'), amoxicillin_dispense.pk),
            ], Decimal('50.00')),
            (2, [
                ('encounter', 'رسوم زيارة سريرية', Decimal('100.00'), encounters[2].pk),
                ('lab', 'فحوصات مخبرية', Decimal('35.00'), orders[1].pk),
                ('bed', 'إقامة سريرية', Decimal('75.00'), active_admission.pk),
            ], Decimal('210.00')),
        )
        for patient_index, item_specs, target_paid in billing_specs:
            invoice = _upsert(
                Invoice,
                {'organization': hospital, 'encounter': encounters[patient_index]},
                {
                    'patient': patients[patient_index],
                    'deleted_at': None,
                },
            )
            for item_type, description, price, reference_id in item_specs:
                _upsert(
                    InvoiceItem,
                    {'organization': hospital, 'invoice': invoice, 'description': description},
                    {
                        'item_type': item_type,
                        'reference_id': reference_id,
                        'quantity': 1,
                        'unit_price': price,
                        'deleted_at': None,
                    },
                )
            invoice.refresh_from_db()
            self._sync_demo_payment(invoice, frontdesk, target_paid)

    def _sync_demo_payment(self, invoice, receiver, target_paid):
        payment = Payment.all_objects.filter(
            invoice=invoice,
            received_by=receiver,
            payment_method='cash',
        ).order_by('pk').first()
        if target_paid is None:
            if payment is not None and payment.deleted_at is None:
                payment.deleted_at = timezone.now()
                payment.save(update_fields=['deleted_at', 'updated_at'])
            return

        other_payments = Payment.all_objects.filter(
            invoice=invoice,
            deleted_at__isnull=True,
        )
        if payment is not None:
            other_payments = other_payments.exclude(pk=payment.pk)
        other_total = other_payments.aggregate(total=Sum('amount'))['total'] or Decimal('0.00')
        desired = min(
            max(target_paid - other_total, Decimal('0.00')),
            max(invoice.total_amount - other_total, Decimal('0.00')),
        )
        if desired == 0:
            if payment is not None and payment.deleted_at is None:
                payment.deleted_at = timezone.now()
                payment.save(update_fields=['deleted_at', 'updated_at'])
            return
        if payment is None:
            Payment.all_objects.create(
                organization=invoice.organization,
                invoice=invoice,
                amount=desired,
                payment_method='cash',
                received_by=receiver,
            )
        else:
            payment.amount = desired
            payment.deleted_at = None
            payment.save(update_fields=['amount', 'deleted_at', 'updated_at'])
