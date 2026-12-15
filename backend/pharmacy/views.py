from django.db import transaction
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import Prescription
from operations.models import MedicationStock
from pharmacy.models import MedicationDispense
from pharmacy.serializers import MedicationDispenseSerializer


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
    }

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'pharmacy.view')

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return MedicationDispense.all_objects.none()
        return MedicationDispense.all_objects.filter(
            patient_id__in=accessible_patient_ids(
                tenant_id,
                ('prescriptions', 'medication_dispenses'),
            ),
            deleted_at__isnull=True,
        )

    def audit(self, action, dispense=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource='medication_dispense',
            resource_id=str(dispense.pk) if dispense is not None else None,
            metadata=metadata,
        )

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        return response

    def retrieve(self, request, *args, **kwargs):
        dispense = self.get_object()
        self.audit('READ', dispense)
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

        dispense_status = serializer.validated_data.get('status', 'dispensed')
        if dispense_status == 'cancelled':
            raise ValidationError({'status': 'A new dispense cannot be created as cancelled.'})
        quantity = serializer.validated_data['quantity_dispensed']
        stock_records = MedicationStock.all_objects.select_for_update().filter(
            organization_id=tenant_id,
            medication_name__iexact=prescription.medication_name,
            deleted_at__isnull=True,
        )
        batch_number = serializer.validated_data.get('batch_number')
        matching_stock = stock_records
        if batch_number:
            matching_stock = matching_stock.filter(batch_number=batch_number)
        if stock_records.exists():
            stock = matching_stock.filter(
                expiry_date__gte=timezone.localdate(),
                quantity_available__gte=quantity,
            ).order_by('expiry_date', 'pk').first()
            if stock is None:
                raise ValidationError({
                    'quantity_dispensed': (
                        'No unexpired stock batch has enough quantity for this dispense.'
                    )
                })
            stock.quantity_available -= quantity
            stock.save(update_fields=['quantity_available', 'updated_at'])
            if not batch_number:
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
