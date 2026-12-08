from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import HasOrgPermission
from core.context import get_current_tenant_id
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from clinical.serializers import (
    ClinicalOrderSerializer,
    DiagnosisSerializer,
    EncounterSerializer,
    PrescriptionSerializer,
)
from patients.models import Consent, EmergencyAccess, PatientLink


CONSENT_SCOPES = {
    'encounters': 'encounters',
    'diagnoses': 'diagnoses',
    'prescriptions': 'prescriptions',
    'clinical_orders': 'clinical_orders',
}


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


def accessible_patient_ids(tenant_id, scope):
    if tenant_id is None:
        return set()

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
            consent_scope.get('all') is True or consent_scope.get(scope) is True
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


class ClinicalAuditMixin:
    audit_resource = ''
    patient_scope = ''
    action_permissions = {}

    permission_classes = [IsAuthenticated, HasOrgPermission]

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'clinical.view')

    def audit(self, action, instance=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource=self.audit_resource,
            resource_id=str(instance.pk) if instance is not None else None,
            metadata=metadata,
        )

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        return response

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self.audit('READ', instance)
        return Response(self.get_serializer(instance).data)

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return self.model.all_objects.none()
        return self.model.all_objects.filter(
            patient_id__in=accessible_patient_ids(tenant_id, self.patient_scope),
            deleted_at__isnull=True,
        )

    def ensure_patient_access(self, patient_id, tenant_id):
        if patient_id not in accessible_patient_ids(tenant_id, self.patient_scope):
            raise PermissionDenied(
                'Patient access requires an active local link, consent, or emergency access.'
            )

    def ensure_local_write(self, instance):
        if instance.organization_id != current_tenant_id(self.request):
            raise PermissionDenied('Clinical records can only be modified by their owning organization.')

    @transaction.atomic
    def perform_destroy(self, instance):
        self.ensure_local_write(instance)
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit('DELETE', instance)


class EncounterViewSet(ClinicalAuditMixin, viewsets.ModelViewSet):
    queryset = Encounter.all_objects.all()
    serializer_class = EncounterSerializer
    model = Encounter
    audit_resource = 'encounter'
    patient_scope = 'encounters'
    action_permissions = {
        'list': 'clinical.view',
        'retrieve': 'clinical.view',
        'create': 'clinical.create',
        'update': 'clinical.update',
        'partial_update': 'clinical.update',
        'destroy': 'clinical.update',
    }

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        patient = serializer.validated_data['patient']
        self.ensure_patient_access(patient.pk, tenant_id)
        encounter = serializer.save(
            organization_id=tenant_id,
            provider=self.request.user,
        )
        self.audit('CREATE', encounter)

    @transaction.atomic
    def perform_update(self, serializer):
        self.ensure_local_write(serializer.instance)
        patient = serializer.validated_data.get('patient', serializer.instance.patient)
        self.ensure_patient_access(patient.pk, current_tenant_id(self.request))
        encounter = serializer.save()
        self.audit('UPDATE', encounter)


class ClinicalChildViewSet(ClinicalAuditMixin, viewsets.ModelViewSet):
    model = None

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        encounter = serializer.validated_data['encounter']
        self.ensure_patient_access(encounter.patient_id, tenant_id)
        child = serializer.save(
            organization_id=tenant_id,
            patient_id=encounter.patient_id,
            **{self.actor_field: self.request.user},
        )
        self.audit('CREATE', child)

    @transaction.atomic
    def perform_update(self, serializer):
        self.ensure_local_write(serializer.instance)
        encounter = serializer.validated_data.get('encounter', serializer.instance.encounter)
        if encounter.organization_id != current_tenant_id(self.request):
            raise PermissionDenied('Encounter must belong to the current organization.')
        self.ensure_patient_access(encounter.patient_id, current_tenant_id(self.request))
        child = serializer.save(
            patient_id=encounter.patient_id,
        )
        self.audit('UPDATE', child)


class DiagnosisViewSet(ClinicalChildViewSet):
    queryset = Diagnosis.all_objects.all()
    serializer_class = DiagnosisSerializer
    model = Diagnosis
    audit_resource = 'diagnosis'
    patient_scope = 'diagnoses'
    actor_field = 'recorded_by'
    action_permissions = {
        'list': 'clinical.view',
        'retrieve': 'clinical.view',
        'create': 'clinical.create',
        'update': 'clinical.update',
        'partial_update': 'clinical.update',
        'destroy': 'clinical.update',
    }


class PrescriptionViewSet(ClinicalChildViewSet):
    queryset = Prescription.all_objects.all()
    serializer_class = PrescriptionSerializer
    model = Prescription
    audit_resource = 'prescription'
    patient_scope = 'prescriptions'
    actor_field = 'prescribed_by'
    action_permissions = {
        'list': 'clinical.view',
        'retrieve': 'clinical.view',
        'create': 'clinical.create',
        'update': 'clinical.update',
        'partial_update': 'clinical.update',
        'destroy': 'clinical.update',
    }


class ClinicalOrderViewSet(ClinicalChildViewSet):
    queryset = ClinicalOrder.all_objects.all()
    serializer_class = ClinicalOrderSerializer
    model = ClinicalOrder
    audit_resource = 'clinical_order'
    patient_scope = 'clinical_orders'
    actor_field = 'ordered_by'
    action_permissions = {
        'list': 'clinical.view',
        'retrieve': 'clinical.view',
        'create': 'clinical.create',
        'update': 'clinical.update',
        'partial_update': 'clinical.update',
        'destroy': 'clinical.update',
    }
