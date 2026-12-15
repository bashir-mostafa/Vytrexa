from django.db import transaction
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from clinical.serializers import (
    ClinicalOrderSerializer,
    DiagnosisSerializer,
    EncounterSerializer,
    PrescriptionSerializer,
)
class ClinicalAuditMixin:
    audit_resource = ''
    patient_scope = ''
    action_permissions = {}

    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'clinical'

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

    def ensure_open_encounter(self, encounter):
        if encounter.status in ('completed', 'cancelled'):
            raise ValidationError('Finalized or cancelled encounters cannot be changed.')

    @transaction.atomic
    def perform_destroy(self, instance):
        self.ensure_local_write(instance)
        if instance.status in ('completed', 'cancelled'):
            raise ValidationError('Finalized or cancelled encounters cannot be deleted.')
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
        self.ensure_open_encounter(serializer.instance)
        patient = serializer.validated_data.get('patient', serializer.instance.patient)
        self.ensure_patient_access(patient.pk, current_tenant_id(self.request))
        encounter = serializer.save()
        self.audit('UPDATE', encounter)


class ClinicalChildViewSet(ClinicalAuditMixin, viewsets.ModelViewSet):
    model = None

    def ensure_child_mutable(self, instance, validated_data=None):
        self.ensure_open_encounter(instance.encounter)
        validated_data = validated_data or {}
        if isinstance(instance, Prescription):
            if instance.status != 'active':
                raise ValidationError('Only active, undispensed prescriptions can be changed.')
            if validated_data.get('status', 'active') not in ('active', 'cancelled'):
                raise ValidationError({'status': 'Prescription status can only be cancelled here; dispensing updates it.'})
        elif isinstance(instance, ClinicalOrder):
            if instance.status != 'pending':
                raise ValidationError('Only pending clinical orders can be changed.')
            if validated_data.get('status', 'pending') not in ('pending', 'cancelled'):
                raise ValidationError({'status': 'Clinical order status is managed by its fulfillment workflow.'})

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        encounter = serializer.validated_data['encounter']
        self.ensure_open_encounter(encounter)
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
        self.ensure_child_mutable(serializer.instance, serializer.validated_data)
        encounter = serializer.validated_data.get('encounter', serializer.instance.encounter)
        self.ensure_open_encounter(encounter)
        if encounter.organization_id != current_tenant_id(self.request):
            raise PermissionDenied('Encounter must belong to the current organization.')
        self.ensure_patient_access(encounter.patient_id, current_tenant_id(self.request))
        child = serializer.save(
            patient_id=encounter.patient_id,
        )
        self.audit('UPDATE', child)

    @transaction.atomic
    def perform_destroy(self, instance):
        self.ensure_local_write(instance)
        self.ensure_child_mutable(instance)
        super().perform_destroy(instance)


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
