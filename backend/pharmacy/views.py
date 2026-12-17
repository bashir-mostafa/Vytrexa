from django.db import transaction
from django.db.models import Q, Sum
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.pagination import PageNumberPagination
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import Prescription
from operations.models import MedicationStock
from operations.views import MedicationStockViewSet
from pharmacy.models import MedicationDispense
from pharmacy.serializers import MedicationDispenseSerializer
from patients.access_history import record_patient_reads, response_patient_ids


class PharmacyStockViewSet(MedicationStockViewSet):
    required_module = 'pharmacy'


class MedicationDispenseViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    queryset = MedicationDispense.all_objects.all()
    serializer_class = MedicationDispenseSerializer
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'pharmacy'
    action_permissions = {
        'list': 'pharmacy.view',
        'retrieve': 'pharmacy.view',
        'create': 'pharmacy.dispense',
        'worklist': 'pharmacy.view',
    }

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'pharmacy.view')

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return MedicationDispense.all_objects.none()
        return MedicationDispense.all_objects.filter(
            organization_id=tenant_id,
            patient_id__in=accessible_patient_ids(
                tenant_id,
                ('prescriptions', 'medication_dispenses'),
            ),
            deleted_at__isnull=True,
        ).select_related('prescription')

    def audit(self, action, dispense=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource='medication_dispense',
            resource_id=str(dispense.pk) if dispense is not None else None,
            metadata=metadata,
        )

    @action(detail=False, methods=['get'])
    def worklist(self, request):
        tenant = current_tenant_id(request)
        if tenant is None:
            raise PermissionDenied('اختر منشأة نشطة.')
        rows = Prescription.all_objects.filter(
            Q(assigned_organization_id=tenant) | Q(assigned_organization__isnull=True, organization_id=tenant),
            patient_id__in=accessible_patient_ids(tenant, 'prescriptions'),
            status='active', deleted_at__isnull=True,
        )
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            rows = rows.filter(medication_name__icontains=search)
        paginator = PageNumberPagination()
        paginator.page_size = 25
        page = paginator.paginate_queryset(rows.order_by('-created_at', '-pk'), request)
        totals = dict(MedicationDispense.all_objects.filter(
            prescription_id__in=[row.pk for row in page], deleted_at__isnull=True,
        ).exclude(status='cancelled').values('prescription_id').annotate(
            total=Sum('quantity_dispensed'),
        ).values_list('prescription_id', 'total'))
        data = [{
            'id': row.pk, 'patient': row.patient_id, 'medication_name': row.medication_name,
            'dosage': row.dosage, 'frequency': row.frequency, 'duration_days': row.duration_days,
            'quantity_prescribed': row.quantity_prescribed, 'dispensed_quantity': totals.get(row.pk, 0),
            'remaining_quantity': max(0, row.quantity_prescribed - totals.get(row.pk, 0))
                if row.quantity_prescribed is not None else None,
        } for row in page]
        self.audit('READ', metadata={'operation': 'worklist'})
        record_patient_reads(request, [row.patient_id for row in page], 'prescription', 'prescriptions')
        return paginator.get_paginated_response(data)

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        record_patient_reads(request, response_patient_ids(response.data), 'medication_dispense', 'prescriptions')
        return response

    def retrieve(self, request, *args, **kwargs):
        dispense = self.get_object()
        self.audit('READ', dispense)
        record_patient_reads(request, [dispense.patient_id], 'medication_dispense', 'prescriptions', 'retrieve')
        return Response(self.get_serializer(dispense).data)

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        prescription_id = serializer.validated_data.pop('prescription_id')
        prescription = Prescription.all_objects.select_for_update().filter(
            pk=prescription_id,
            deleted_at__isnull=True,
        ).first()
        if prescription is None:
            raise PermissionDenied(
                'The prescription is unavailable or patient access is not authorized.'
            )
        if prescription.status == 'cancelled':
            raise ValidationError({'prescription': 'Cancelled prescriptions cannot be dispensed.'})
        if prescription.status == 'dispensed':
            raise ValidationError({'prescription': 'This prescription has already been fully dispensed.'})
        if prescription.patient_id not in accessible_patient_ids(tenant_id, 'prescriptions'):
            raise PermissionDenied(
                'Patient access requires an active local link, consent, or emergency access.'
            )
        if (prescription.assigned_organization_id or prescription.organization_id) != tenant_id:
            raise PermissionDenied('الوصفة غير موجهة إلى هذه الصيدلية.')
        if prescription.quantity_prescribed is None:
            raise ValidationError({'prescription': 'يجب أن يحدد الطبيب الكمية الموصوفة أولاً.'})
        quantity = serializer.validated_data['quantity_dispensed']
        already = MedicationDispense.all_objects.filter(
            prescription_id=prescription.pk, deleted_at__isnull=True,
        ).exclude(status='cancelled').aggregate(total=Sum('quantity_dispensed'))['total'] or 0
        remaining = prescription.quantity_prescribed - already
        if quantity > remaining:
            raise ValidationError({'quantity_dispensed': 'الكمية تتجاوز المتبقي من الوصفة.'})
        dispense_status = 'dispensed' if quantity == remaining else 'partially_dispensed'
        stock_records = MedicationStock.all_objects.select_for_update().filter(
            organization_id=tenant_id,
            medication_name__iexact=prescription.medication_name,
            deleted_at__isnull=True,
        )
        batch_number = serializer.validated_data.get('batch_number')
        matching_stock = stock_records
        if batch_number:
            matching_stock = matching_stock.filter(batch_number=batch_number)
        stock = matching_stock.filter(
            expiry_date__gte=timezone.localdate(),
            quantity_available__gte=quantity,
        ).order_by('expiry_date', 'pk').first()
        if stock is None:
            raise ValidationError({'quantity_dispensed': 'لا توجد دفعة صالحة تكفي الكمية المطلوبة.'})
        stock.quantity_available -= quantity
        stock.save(update_fields=['quantity_available', 'updated_at'])
        serializer.validated_data['batch_number'] = stock.batch_number

        dispense = serializer.save(
            organization_id=tenant_id,
            prescription=prescription,
            patient_id=prescription.patient_id,
            dispensed_by=self.request.user,
            status=dispense_status,
        )
        if dispense_status == 'dispensed':
            prescription.status = 'dispensed'
            prescription.save(update_fields=['status', 'updated_at'])
            AuditLog.objects.create(
                user=self.request.user,
                organization_id=tenant_id,
                action='UPDATE',
                resource='prescription',
                resource_id=str(prescription.pk),
                metadata={'change': 'dispensed', 'dispense_id': dispense.pk},
            )
        self.audit(
            'CREATE',
            dispense,
            metadata={
                'prescription_id': prescription.pk,
                'quantity_dispensed': dispense.quantity_dispensed,
                'status': dispense.status,
                'dispensed_at': timezone.now().isoformat(),
            },
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self.perform_create(serializer)
        return Response(
            self.get_serializer(serializer.instance).data,
            status=status.HTTP_201_CREATED,
        )
