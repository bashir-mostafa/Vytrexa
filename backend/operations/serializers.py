from decimal import Decimal

from rest_framework import serializers

from clinical.models import Encounter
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


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


class MedicationStockSerializer(serializers.ModelSerializer):
    quantity_available = serializers.IntegerField(min_value=0)
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal('0.00'))

    class Meta:
        model = MedicationStock
        fields = [
            'id',
            'organization',
            'medication_name',
            'batch_number',
            'quantity_available',
            'unit_price',
            'expiry_date',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'organization', 'deleted_at', 'created_at', 'updated_at']


class AppointmentSerializer(serializers.ModelSerializer):
    queue_number = serializers.IntegerField(read_only=True)

    class Meta:
        model = Appointment
        fields = [
            'id',
            'organization',
            'department',
            'patient',
            'provider',
            'appointment_date',
            'queue_number',
            'status',
            'reason',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'queue_number',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_department(self, department):
        tenant_id = current_tenant_id(self.context['request'])
        if department.organization_id != tenant_id:
            raise serializers.ValidationError('Department must belong to the active organization.')
        return department

    def validate_provider(self, provider):
        tenant_id = current_tenant_id(self.context['request'])
        if provider is not None and provider.organization_id not in (None, tenant_id):
            raise serializers.ValidationError('Provider must belong to the active organization.')
        return provider


class InvoiceSerializer(serializers.ModelSerializer):
    total_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    status = serializers.ChoiceField(choices=Invoice.STATUS_CHOICES, read_only=True)

    class Meta:
        model = Invoice
        fields = [
            'id',
            'organization',
            'patient',
            'encounter',
            'total_amount',
            'status',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'organization', 'deleted_at', 'created_at', 'updated_at']

    def validate_encounter(self, encounter):
        tenant_id = current_tenant_id(self.context['request'])
        if encounter is not None and encounter.organization_id != tenant_id:
            raise serializers.ValidationError('Encounter must belong to the active organization.')
        return encounter


class InvoiceItemSerializer(serializers.ModelSerializer):
    invoice = serializers.PrimaryKeyRelatedField(queryset=Invoice.all_objects.all())
    quantity = serializers.IntegerField(min_value=1)
    unit_price = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal('0.00'))
    total_price = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)

    class Meta:
        model = InvoiceItem
        fields = [
            'id',
            'organization',
            'invoice',
            'item_type',
            'reference_id',
            'description',
            'quantity',
            'unit_price',
            'total_price',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'organization', 'deleted_at', 'created_at', 'updated_at']

    def validate_invoice(self, invoice):
        tenant_id = current_tenant_id(self.context['request'])
        if invoice.organization_id != tenant_id:
            raise serializers.ValidationError('Invoice must belong to the active organization.')
        return invoice


class PaymentSerializer(serializers.ModelSerializer):
    invoice = serializers.PrimaryKeyRelatedField(queryset=Invoice.all_objects.all())
    amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal('0.01'))

    class Meta:
        model = Payment
        fields = [
            'id',
            'organization',
            'invoice',
            'amount',
            'payment_method',
            'paid_at',
            'received_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'paid_at',
            'received_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_invoice(self, invoice):
        tenant_id = current_tenant_id(self.context['request'])
        if invoice.organization_id != tenant_id:
            raise serializers.ValidationError('Invoice must belong to the active organization.')
        return invoice


class WardSerializer(serializers.ModelSerializer):
    class Meta:
        model = Ward
        fields = [
            'id',
            'organization',
            'department',
            'name',
            'floor',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'organization', 'deleted_at', 'created_at', 'updated_at']

    def validate_department(self, department):
        tenant_id = current_tenant_id(self.context['request'])
        if department.organization_id != tenant_id:
            raise serializers.ValidationError('Department must belong to the active organization.')
        return department


class BedSerializer(serializers.ModelSerializer):
    class Meta:
        model = Bed
        fields = [
            'id',
            'organization',
            'ward',
            'bed_number',
            'status',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'organization', 'deleted_at', 'created_at', 'updated_at']

    def validate_ward(self, ward):
        tenant_id = current_tenant_id(self.context['request'])
        if ward.organization_id != tenant_id:
            raise serializers.ValidationError('Ward must belong to the active organization.')
        return ward

    def validate_status(self, status):
        if status == 'occupied' and (
            self.instance is None or self.instance.status != 'occupied'
        ):
            raise serializers.ValidationError('Use a bed admission to mark a bed occupied.')
        return status


class BedAdmissionSerializer(serializers.ModelSerializer):
    bed = serializers.PrimaryKeyRelatedField(queryset=Bed.all_objects.all())
    encounter = serializers.PrimaryKeyRelatedField(queryset=Encounter.all_objects.all())

    class Meta:
        model = BedAdmission
        fields = [
            'id',
            'organization',
            'bed',
            'patient',
            'encounter',
            'admitted_at',
            'discharged_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'admitted_at',
            'discharged_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_bed(self, bed):
        tenant_id = current_tenant_id(self.context['request'])
        if bed.organization_id != tenant_id:
            raise serializers.ValidationError('Bed must belong to the active organization.')
        return bed

    def validate_encounter(self, encounter):
        tenant_id = current_tenant_id(self.context['request'])
        if encounter.organization_id != tenant_id:
            raise serializers.ValidationError('Encounter must belong to the active organization.')
        return encounter

    def validate(self, attrs):
        patient = attrs.get('patient', getattr(self.instance, 'patient', None))
        encounter = attrs.get('encounter', getattr(self.instance, 'encounter', None))
        if encounter is not None and patient is not None and encounter.patient_id != patient.pk:
            raise serializers.ValidationError('Encounter must belong to the admitted patient.')
        return attrs
