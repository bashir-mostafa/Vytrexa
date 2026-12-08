from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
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
from operations.serializers import (
    AppointmentSerializer,
    BedAdmissionSerializer,
    BedSerializer,
    InvoiceItemSerializer,
    InvoiceSerializer,
    MedicationStockSerializer,
    PaymentSerializer,
    WardSerializer,
)


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


def save_with_validation(serializer, **kwargs):
    try:
        return serializer.save(**kwargs)
    except DjangoValidationError as error:
        if hasattr(error, 'message_dict'):
            raise ValidationError(error.message_dict) from error
        raise ValidationError(error.messages) from error


class OperationsViewSetMixin:
    permission_classes = [IsAuthenticated, IsModuleEnabled, HasOrgPermission]
    action_permissions = {}
    audit_resource = 'operations'
    required_module = 'operations'

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'operations.view')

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

    def perform_update(self, serializer):
        instance = save_with_validation(serializer)
        self.audit('UPDATE', instance)

    def perform_destroy(self, instance):
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit('DELETE', instance)


class MedicationStockViewSet(
    OperationsViewSetMixin,
    viewsets.ModelViewSet,
):
    serializer_class = MedicationStockSerializer
    audit_resource = 'medication_stock'
    action_permissions = {
        'list': 'operations.stock.view',
        'retrieve': 'operations.stock.view',
        'create': 'operations.stock.manage',
        'update': 'operations.stock.manage',
        'partial_update': 'operations.stock.manage',
        'destroy': 'operations.stock.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return MedicationStock.all_objects.none()
        return MedicationStock.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        )

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)


class AppointmentViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    serializer_class = AppointmentSerializer
    audit_resource = 'appointment'
    action_permissions = {
        'list': 'operations.appointments.view',
        'retrieve': 'operations.appointments.view',
        'create': 'operations.appointments.manage',
        'update': 'operations.appointments.manage',
        'partial_update': 'operations.appointments.manage',
        'destroy': 'operations.appointments.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Appointment.all_objects.none()
        return Appointment.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('department', 'patient', 'provider')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit(
            'CREATE',
            instance,
            metadata={'queue_number': instance.queue_number},
        )


class InvoiceViewSet(OperationsViewSetMixin, mixins.ListModelMixin, mixins.CreateModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    serializer_class = InvoiceSerializer
    audit_resource = 'invoice'
    action_permissions = {
        'list': 'operations.billing.view',
        'retrieve': 'operations.billing.view',
        'create': 'operations.billing.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Invoice.all_objects.none()
        return Invoice.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('patient', 'encounter')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)


class InvoiceItemViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = InvoiceItemSerializer
    audit_resource = 'invoice_item'
    action_permissions = {
        'list': 'operations.billing.view',
        'create': 'operations.billing.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return InvoiceItem.all_objects.none()
        return InvoiceItem.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('invoice')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit(
            'CREATE',
            instance,
            metadata={'invoice_id': instance.invoice_id, 'total_price': str(instance.total_price)},
        )


class PaymentViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = PaymentSerializer
    audit_resource = 'payment'
    action_permissions = {
        'list': 'operations.billing.view',
        'create': 'operations.billing.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Payment.all_objects.none()
        return Payment.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('invoice', 'received_by')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
            received_by=self.request.user,
        )
        self.audit(
            'CREATE',
            instance,
            metadata={
                'invoice_id': instance.invoice_id,
                'amount': str(instance.amount),
                'payment_method': instance.payment_method,
            },
        )


class WardViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    serializer_class = WardSerializer
    audit_resource = 'ward'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'update': 'operations.beds.manage',
        'partial_update': 'operations.beds.manage',
        'destroy': 'operations.beds.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Ward.all_objects.none()
        return Ward.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('department')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)


class BedViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    serializer_class = BedSerializer
    audit_resource = 'bed'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'update': 'operations.beds.manage',
        'partial_update': 'operations.beds.manage',
        'destroy': 'operations.beds.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Bed.all_objects.none()
        return Bed.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('ward')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)


class BedAdmissionViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = BedAdmissionSerializer
    audit_resource = 'bed_admission'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'discharge': 'operations.beds.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return BedAdmission.all_objects.none()
        return BedAdmission.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('bed', 'patient', 'encounter')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance, metadata={'bed_id': instance.bed_id})

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def discharge(self, request, pk=None):
        admission = self.get_object()
        if admission.discharged_at is not None:
            raise ValidationError({'discharged_at': 'This admission has already been discharged.'})
        admission.discharge()
        self.audit('UPDATE', admission, metadata={'operation': 'discharge'})
        return Response(self.get_serializer(admission).data, status=status.HTTP_200_OK)
