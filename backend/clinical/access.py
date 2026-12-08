from django.db.models import Q
from django.utils import timezone

from core.context import get_current_tenant_id
from patients.models import Consent, EmergencyAccess, PatientLink


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


def accessible_patient_ids(tenant_id, scope):
    if tenant_id is None:
        return set()
    scopes = (scope,) if isinstance(scope, str) else tuple(scope)

    patient_ids = set(
        PatientLink.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).values_list('patient_id', flat=True)
    )
    consents = Consent.all_objects.filter(
        granted_to_org_id=tenant_id,
        status=Consent.STATUS_ACTIVE,
        revoked_at__isnull=True,
    ).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()))
    for patient_id, consent_scope in consents.values_list('patient_id', 'scope'):
        if isinstance(consent_scope, dict) and (
            consent_scope.get('all') is True
            or any(consent_scope.get(item) is True for item in scopes)
        ):
            patient_ids.add(patient_id)

    patient_ids.update(
        EmergencyAccess.all_objects.filter(
            organization_id=tenant_id,
            revoked_at__isnull=True,
            expires_at__gt=timezone.now(),
        ).values_list('patient_id', flat=True)
    )
    return patient_ids
