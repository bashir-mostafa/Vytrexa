from accounts.models import PermissionGroup


MODEL_PERMISSIONS = ('ai_models.view', 'ai_models.select', 'ai_models.manage')

SYSTEM_PERMISSION_CODES = (
    *MODEL_PERMISSIONS,
    'patients.view',
    'patients.create',
    'patients.manage',
    'patients.matches.resolve',
    'patients.access_requests.view',
    'patients.access_requests.create',
    'patients.access_requests.approve',
    'patients.consents.view',
    'patients.consents.manage',
    'patients.emergency_access',
    'patients.emergency_access.view',
    'patients.emergency_card.scan',
    'clinical.view',
    'clinical.create',
    'clinical.update',
    'lab.view',
    'lab.create',
    'lab.verify',
    'pharmacy.view',
    'pharmacy.dispense',
    'operations.stock.view',
    'operations.stock.manage',
    'operations.appointments.view',
    'operations.appointments.manage',
    'operations.billing.view',
    'operations.billing.manage',
    'workforce.view',
    'workforce.manage',
    'workforce.approve',
    'workforce.attend',
    'supply.view',
    'supply.manage',
    'supply.approve',
    'operations.beds.view',
    'operations.beds.manage',
    'users.view',
    'users.manage',
    'users.password.reset',
    'memberships.view',
    'memberships.manage',
    'permissions.view',
    'permissions.manage',
    'organizations.manage',
    'facility_types.view',
    'facility_types.create',
    'facility_types.update',
    'facility_types.delete',
    'departments.manage',
    'licenses.manage',
    'sessions.view',
    'audit.view',
    'ai_assistant.summarize',
    'ministry.view',
    'statistics.view',
    'specialties.view',
    'specialties.create',
    'specialties.update',
)

PERMISSION_REQUIRES = {
    'specialties.create': ('specialties.view',),
    'specialties.update': ('specialties.view',),
    'ai_models.select': ('ai_models.view',),
    'ai_models.manage': ('ai_models.view',),
    'users.manage': ('users.view',),
    'users.password.reset': ('users.manage',),
    'memberships.manage': ('memberships.view', 'permissions.view', 'users.view'),
    'permissions.manage': ('permissions.view',),
    'facility_types.create': ('facility_types.view',),
    'facility_types.update': ('facility_types.view',),
    'facility_types.delete': ('facility_types.view',),
    'operations.stock.manage': ('operations.stock.view',),
    'operations.appointments.manage': ('operations.appointments.view',),
    'operations.billing.manage': ('operations.billing.view',),
    'operations.beds.manage': ('operations.beds.view',),
    'workforce.manage': ('workforce.view',),
    'workforce.approve': ('workforce.view',),
    'supply.manage': ('supply.view',),
    'supply.approve': ('supply.view',),
    'clinical.create': ('clinical.view',),
    'clinical.update': ('clinical.view',),
    'lab.create': ('lab.view',),
    'lab.verify': ('lab.view',),
    'pharmacy.dispense': ('pharmacy.view',),
}


def missing_permission_requirements(permissions):
    return {code: [required for required in requirements if not permissions.get(required)]
            for code, requirements in PERMISSION_REQUIRES.items()
            if permissions.get(code) and any(not permissions.get(required) for required in requirements)}

_FACILITY_ADMIN = frozenset(SYSTEM_PERMISSION_CODES).difference(MODEL_PERMISSIONS)

PERMISSION_GROUP_PRESETS = {
    'facility_admin': (
        'مسؤول المنشأة',
        _FACILITY_ADMIN,
    ),
    'physician': (
        'طبيب وممارس سريري',
        frozenset({
            'workforce.attend',
            'patients.view',
            'patients.emergency_card.scan',
            'patients.create',
            'patients.access_requests.view',
            'patients.access_requests.create',
            'patients.consents.view',
            'clinical.view',
            'clinical.create',
            'clinical.update',
            'lab.view',
            'pharmacy.view',
            'operations.appointments.view',
            'ai_assistant.summarize',
        }),
    ),
    'nursing': (
        'التمريض والفرز',
        frozenset({
            'workforce.attend',
            'patients.view',
            'patients.emergency_card.scan',
            'patients.create',
            'clinical.view',
            'clinical.create',
            'clinical.update',
            'operations.appointments.view',
            'operations.appointments.manage',
        }),
    ),
    'pharmacist': (
        'صيدلي',
        frozenset({
            'workforce.attend',
            'patients.view',
            'clinical.view',
            'pharmacy.view',
            'pharmacy.dispense',
            'operations.stock.view',
            'operations.stock.manage',
        }),
    ),
    'lab_specialist': (
        'اختصاصي المختبر',
        frozenset({
            'workforce.attend',
            'patients.view',
            'clinical.view',
            'lab.view',
            'lab.create',
            'lab.verify',
        }),
    ),
    'frontdesk_billing': (
        'الاستقبال والفوترة',
        frozenset({
            'workforce.attend',
            'patients.view',
            'patients.create',
            'operations.appointments.view',
            'operations.appointments.manage',
            'operations.billing.view',
            'operations.billing.manage',
        }),
    ),
    'ministry_auditor': (
        'مدقق الوزارة',
        frozenset({
            'audit.view',
        }),
    ),
    'ministry_admin': (
        'مدير بوابة الوزارة',
        frozenset({'ministry.view', 'statistics.view', 'patients.view', 'patients.create', 'patients.manage', 'organizations.manage', 'facility_types.view', 'facility_types.create', 'facility_types.update', 'facility_types.delete', 'departments.manage', 'memberships.manage', 'permissions.manage', 'licenses.manage', 'audit.view'}),
    ),
    'ministry_registry_clerk': (
        'موظف الهوية الوطنية',
        frozenset({'ministry.view', 'patients.view', 'patients.create', 'patients.manage'}),
    ),
    'ministry_professional_licensing': (
        'موظف الكوادر والتراخيص',
        frozenset({'ministry.view', 'users.view', 'licenses.manage', 'memberships.manage'}),
    ),
    'ministry_analytics': (
        'محلل إحصائيات الوزارة',
        frozenset({'ministry.view', 'statistics.view', 'audit.view'}),
    ),
}


def seed_permission_groups():
    """Create missing presets and preserve administrator edits."""
    groups = {}
    for key, (name, permission_codes) in PERMISSION_GROUP_PRESETS.items():
        group = PermissionGroup.all_objects.filter(
            organization__isnull=True,
            name=name,
        ).order_by('pk').first()
        defaults = {
            'permissions': {code: True for code in sorted(permission_codes)},
            'is_system': True,
            'deleted_at': None,
        }
        if group is None:
            for code, required in PERMISSION_REQUIRES.items():
                if code in permission_codes:
                    defaults['permissions'].update(dict.fromkeys(required, True))
            group = PermissionGroup.all_objects.create(
                organization=None,
                name=name,
                **defaults,
            )

        groups[key] = group
    return groups
