from django.db.models import Q
from django.db import transaction
from django.utils import timezone

from core.context import get_current_tenant_id
from core.models import Organization
from patients.models import Consent, EmergencyAccess, PatientAccessEvent, PatientAccessNotification, PatientLink

CLINICAL_ACCESS_RESOURCES = (
    'encounter', 'diagnosis', 'prescription', 'clinical_order',
    'lab_result', 'medication_dispense', 'ai_summary',
)


def response_patient_ids(data, field='patient'):
    rows = data.get('results', []) if isinstance(data, dict) else data
    if not isinstance(rows, (list, tuple)):
        rows = [rows]
    return {
        row[field] for row in rows
        if isinstance(row, dict) and isinstance(row.get(field), int)
    }


@transaction.atomic
def record_patient_reads(request, patient_ids, resource, scopes=None, operation='list', basis_override=None):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    if not tenant_id or not request.user.is_authenticated or not patient_ids:
        return
    patient_ids = set(patient_ids)
    new_patient_ids = set()
    if resource in CLINICAL_ACCESS_RESOURCES and scopes is not None:
        previous = PatientAccessEvent.objects.filter(
            organization_id=tenant_id, patient_id__in=patient_ids,
            resource__in=CLINICAL_ACCESS_RESOURCES,
        ).values_list('patient_id', flat=True).distinct()
        new_patient_ids = patient_ids.difference(previous)
    organization_name = Organization.objects.filter(pk=tenant_id).values_list('name', flat=True).first() or f'منشأة رقم {tenant_id}'
    now = timezone.now()
    basis = {}
    if scopes is None:
        basis = {patient_id: (basis_override or 'identity', '') for patient_id in patient_ids}
    else:
        scopes = (scopes,) if isinstance(scopes, str) else tuple(scopes)
        linked = PatientLink.all_objects.filter(
            organization_id=tenant_id, patient_id__in=patient_ids, deleted_at__isnull=True,
        ).values_list('patient_id', flat=True)
        basis.update({patient_id: ('local', '') for patient_id in linked})
        consents = Consent.all_objects.filter(
            granted_to_org_id=tenant_id, patient_id__in=patient_ids, status=Consent.STATUS_ACTIVE,
            revoked_at__isnull=True,
        ).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now)).select_related('access_request').order_by('-granted_at')
        for consent in consents:
            if consent.patient_id in basis:
                continue
            scope = consent.scope if isinstance(consent.scope, dict) else {}
            if scope.get('all') is True or any(scope.get(item) is True for item in scopes):
                reason = consent.access_request.reason if consent.access_request_id and consent.access_request else ''
                basis[consent.patient_id] = ('consent', reason)
        emergencies = EmergencyAccess.all_objects.filter(
            organization_id=tenant_id, patient_id__in=patient_ids, revoked_at__isnull=True, expires_at__gt=now,
        ).order_by('-created_at')
        for emergency in emergencies:
            basis.setdefault(emergency.patient_id, ('emergency', emergency.reason))
    events = [
        PatientAccessEvent(
            patient_id=patient_id, organization_id=tenant_id, organization_name=organization_name,
            actor=request.user, resource=resource, operation=operation,
            access_basis=basis.get(patient_id, ('unknown', ''))[0],
            reason=basis.get(patient_id, ('unknown', ''))[1], occurred_at=now,
        )
        for patient_id in patient_ids
    ]
    PatientAccessEvent.objects.bulk_create(events, batch_size=500)
    if new_patient_ids:
        PatientAccessNotification.objects.bulk_create([
            PatientAccessNotification(
                patient_id=event.patient_id, organization_id=tenant_id,
                first_event=event, created_at=now,
            ) for event in events if event.patient_id in new_patient_ids
        ], batch_size=500, ignore_conflicts=True)
