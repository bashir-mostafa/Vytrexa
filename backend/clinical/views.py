from django.db import transaction
from types import SimpleNamespace
from django.utils import timezone
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from patients.access_history import record_patient_reads, response_patient_ids
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from clinical.serializers import (
    AppointmentEncounterSerializer,
    ClinicalOrderSerializer,
    DiagnosisSerializer,
    EncounterSerializer,
    PrescriptionSerializer,
)
from operations.models import Appointment
from operations.appointment_workflow import transition_appointment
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
        record_patient_reads(request, response_patient_ids(response.data), self.audit_resource, self.patient_scope)
        return response

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self.audit('READ', instance)
        record_patient_reads(request, [instance.patient_id], self.audit_resource, self.patient_scope, 'retrieve')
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
        'from_appointment': 'clinical.create',
    }

    @action(detail=False, methods=['post'], url_path='from-appointment')
    @transaction.atomic
    def from_appointment(self, request):
        for permission in ('clinical.view', 'operations.appointments.view'):
            if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission=permission)):
                raise PermissionDenied('تحتاج صلاحية عرض المواعيد والزيارات السريرية.')
        if not IsModuleEnabled().has_permission(request, SimpleNamespace(required_module='operations')):
            raise PermissionDenied('وحدة التشغيل غير مفعّلة في المنشأة.')
        serializer = AppointmentEncounterSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        tenant = current_tenant_id(request)
        if tenant is None:
            raise PermissionDenied('اختر منشأة نشطة.')
        appointment = Appointment.all_objects.select_for_update().filter(
            pk=serializer.validated_data['appointment'], organization_id=tenant, deleted_at__isnull=True,
        ).first()
        if appointment is None:
            raise PermissionDenied('الموعد غير متاح في المنشأة الحالية.')
        if appointment.provider_id and appointment.provider_id != request.user.pk:
            if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission='operations.appointments.manage')):
                raise PermissionDenied('الموعد مخصص لمقدم رعاية آخر.')
        self.ensure_patient_access(appointment.patient_id, tenant)
        existing = Encounter.all_objects.filter(appointment=appointment, organization_id=tenant, deleted_at__isnull=True).first()
        if existing:
            self.audit('READ', existing)
            record_patient_reads(request, [existing.patient_id], 'encounter', 'encounters', 'retrieve')
            return Response(self.get_serializer(existing).data)
        if appointment.status not in ('checked_in', 'in_progress'):
            raise ValidationError({'appointment': 'سجّل وصول المريض قبل فتح الزيارة.'})
        if appointment.status == 'checked_in':
            previous = transition_appointment(appointment, 'in_progress')
            AuditLog.objects.create(
                user=request.user, organization_id=tenant, action='UPDATE', resource='appointment',
                resource_id=str(appointment.pk), metadata={'previous_status': previous, 'status': 'in_progress'},
            )
        if not appointment.provider_id:
            appointment.provider = request.user
            appointment.save(update_fields=['provider', 'updated_at'])
        encounter = Encounter.all_objects.create(
            organization_id=tenant, appointment=appointment, department_id=appointment.department_id,
            patient_id=appointment.patient_id, provider_id=appointment.provider_id,
            encounter_type=serializer.validated_data['encounter_type'], status='in_progress', started_at=timezone.now(),
        )
        self.audit('CREATE', encounter)
        return Response(self.get_serializer(encounter).data, status=status.HTTP_201_CREATED)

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
        instance = serializer.instance
        if instance.appointment_id:
            appointment = Appointment.all_objects.select_for_update().get(pk=instance.appointment_id)
            instance = Encounter.all_objects.select_for_update().get(pk=instance.pk)
            serializer.instance = instance
            if appointment.organization_id != current_tenant_id(self.request):
                raise PermissionDenied('الموعد تابع لمنشأة أخرى.')
            if any(field in serializer.validated_data for field in ('patient', 'department', 'started_at', 'ended_at')):
                raise ValidationError('بيانات ربط الزيارة بالموعد ثابتة.')
            target = serializer.validated_data.get('status', instance.status)
            if target not in ('in_progress', 'completed', 'cancelled'):
                raise ValidationError({'status': 'حالة الزيارة غير صالحة.'})
        self.ensure_local_write(instance)
        self.ensure_open_encounter(instance)
        patient = serializer.validated_data.get('patient', serializer.instance.patient)
        self.ensure_patient_access(patient.pk, current_tenant_id(self.request))
        if instance.appointment_id and serializer.validated_data.get('status') in ('completed', 'cancelled'):
            encounter = serializer.save(ended_at=timezone.now())
            previous = transition_appointment(appointment, encounter.status, clinical_sync=True)
            AuditLog.objects.create(
                user=self.request.user, organization_id=current_tenant_id(self.request), action='UPDATE',
                resource='appointment', resource_id=str(appointment.pk),
                metadata={'previous_status': previous, 'status': appointment.status, 'encounter_id': encounter.pk},
            )
        else:
            encounter = serializer.save()
        self.audit('UPDATE', encounter)

    def perform_destroy(self, instance):
        if instance.appointment_id:
            raise ValidationError('لا يمكن حذف زيارة مرتبطة بموعد.')
        return super().perform_destroy(instance)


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
        'pharmacy_options': 'clinical.update',
        'route_pharmacy': 'clinical.update',
        'set_quantity': 'clinical.update',
    }

    @action(detail=False, methods=['get'], url_path='pharmacy-options')
    def pharmacy_options(self, request):
        from core.models import Organization
        rows = Organization.objects.filter(is_active=True, deleted_at__isnull=True, enabled_modules__pharmacy=True)
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            rows = rows.filter(name__icontains=search)
        return Response(list(rows.order_by('name', 'id').values('id', 'name', 'governorate')[:50]))

    @action(detail=True, methods=['post'], url_path='route-pharmacy')
    @transaction.atomic
    def route_pharmacy(self, request, pk=None):
        from core.models import Organization
        from pharmacy.models import MedicationDispense
        prescription = self.get_object()
        self.ensure_local_write(prescription)
        prescription = Prescription.all_objects.select_for_update().get(pk=prescription.pk)
        if prescription.status != 'active' or MedicationDispense.all_objects.filter(
            prescription_id=prescription.pk, deleted_at__isnull=True,
        ).exclude(status='cancelled').exists():
            raise ValidationError('يمكن توجيه وصفة نشطة لم يبدأ صرفها فقط.')
        if not prescription.quantity_prescribed:
            raise ValidationError('حدد الكمية الموصوفة أولاً.')
        try:
            target = int(request.data.get('organization'))
        except (TypeError, ValueError):
            raise ValidationError({'organization': 'اختر منشأة صيدلية.'})
        pharmacy = Organization.objects.filter(
            pk=target, is_active=True, deleted_at__isnull=True, enabled_modules__pharmacy=True,
        ).first()
        if pharmacy is None:
            raise ValidationError({'organization': 'الصيدلية غير متاحة.'})
        prescription.assigned_organization = pharmacy
        prescription.save(update_fields=['assigned_organization', 'updated_at'])
        self.audit('UPDATE', prescription, metadata={'assigned_organization': pharmacy.pk})
        return Response(self.get_serializer(prescription).data)

    @action(detail=True, methods=['post'], url_path='set-quantity')
    @transaction.atomic
    def set_quantity(self, request, pk=None):
        from django.db.models import Sum
        from pharmacy.models import MedicationDispense
        prescription = self.get_object()
        self.ensure_local_write(prescription)
        prescription = Prescription.all_objects.select_for_update().get(pk=prescription.pk)
        if prescription.status != 'active' or prescription.quantity_prescribed is not None:
            raise ValidationError('هذا الإجراء مخصص للوصفات القديمة التي لم تحدد كميتها.')
        from rest_framework import serializers
        field = serializers.IntegerField(min_value=1)
        quantity = field.run_validation(request.data.get('quantity_prescribed'))
        already = MedicationDispense.all_objects.filter(
            prescription_id=prescription.pk, deleted_at__isnull=True,
        ).exclude(status='cancelled').aggregate(total=Sum('quantity_dispensed'))['total'] or 0
        if quantity <= already:
            raise ValidationError({'quantity_prescribed': 'يجب أن تتجاوز الكمية ما صُرف لوصفة نشطة.'})
        prescription.quantity_prescribed = quantity
        prescription.save(update_fields=['quantity_prescribed', 'updated_at'])
        self.audit('UPDATE', prescription, metadata={'quantity_prescribed': quantity})
        return Response(self.get_serializer(prescription).data)

    @transaction.atomic
    def perform_update(self, serializer):
        from pharmacy.models import MedicationDispense
        prescription = Prescription.all_objects.select_for_update().get(pk=serializer.instance.pk)
        serializer.instance = prescription
        if MedicationDispense.all_objects.filter(
            prescription_id=prescription.pk, deleted_at__isnull=True,
        ).exclude(status='cancelled').exists() and set(serializer.validated_data) - {'status'}:
            raise ValidationError('لا يمكن تعديل بيانات وصفة بدأ صرفها.')
        return super().perform_update(serializer)

    @transaction.atomic
    def perform_destroy(self, instance):
        from pharmacy.models import MedicationDispense
        instance = Prescription.all_objects.select_for_update().get(pk=instance.pk)
        if MedicationDispense.all_objects.filter(
            prescription_id=instance.pk, deleted_at__isnull=True,
        ).exclude(status='cancelled').exists():
            raise ValidationError('لا يمكن حذف وصفة بدأ صرفها.')
        return super().perform_destroy(instance)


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
        'lab_options': 'clinical.create',
        'route_lab': 'clinical.update',
        'published_results': 'clinical.view',
    }

    @action(detail=False, methods=['get'], url_path='lab-options')
    def lab_options(self, request):
        from core.models import Organization
        rows = Organization.objects.filter(is_active=True, deleted_at__isnull=True)
        rows = rows.filter(enabled_modules__diagnostics=True)
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            rows = rows.filter(name__icontains=search)
        return Response(list(rows.order_by('name', 'id').values('id', 'name', 'governorate')[:50]))

    @action(detail=True, methods=['post'], url_path='route-lab')
    @transaction.atomic
    def route_lab(self, request, pk=None):
        from core.models import Organization
        order = self.get_object()
        self.ensure_local_write(order)
        order = ClinicalOrder.all_objects.select_for_update().get(pk=order.pk)
        if order.order_type != 'lab' or order.status != 'pending':
            raise ValidationError('يمكن توجيه طلب مختبر معلّق فقط.')
        target = request.data.get('organization')
        try:
            target = int(target)
        except (ValueError, TypeError):
            raise ValidationError({'organization': 'اختر منشأة مختبر.'})
        lab = Organization.objects.filter(
            pk=target, is_active=True, deleted_at__isnull=True, enabled_modules__diagnostics=True,
        ).first()
        if not lab:
            raise ValidationError({'organization': 'المختبر غير متاح.'})
        order.assigned_organization = lab
        order.save(update_fields=['assigned_organization', 'updated_at'])
        self.audit('UPDATE', order, metadata={'assigned_organization': lab.pk})
        return Response(self.get_serializer(order).data)

    @action(detail=True, methods=['get'], url_path='published-results')
    def published_results(self, request, pk=None):
        from diagnostics.models import LabResult
        from diagnostics.serializers import LabResultSerializer
        order = self.get_object()
        tenant = current_tenant_id(request)
        if order.order_type != 'lab' or order.patient_id not in accessible_patient_ids(tenant, 'lab_results'):
            raise PermissionDenied('لا يتوفر إذن لعرض نتائج المختبر.')
        results = LabResult.all_objects.filter(
            clinical_order=order, status__in=['final', 'amended'], deleted_at__isnull=True,
        )
        self.audit('READ', order, metadata={'operation': 'published_results'})
        record_patient_reads(request, [order.patient_id], 'lab_result', 'lab_results', 'retrieve')
        return Response(LabResultSerializer(results, many=True).data)
