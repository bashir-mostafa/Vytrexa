from decimal import Decimal

from rest_framework import serializers

from clinical.models import Encounter
from core.context import get_current_tenant_id
from operations.models import (
    Appointment,
    Bed,
    BedAdmission,
    Invoice,
    InsuranceClaim,
    BedMovement,
    InpatientNote,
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
            'checked_in_at', 'started_at', 'completed_at', 'cancelled_at', 'no_show_at', 'status_reason',
            'reason',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'queue_number',
            'checked_in_at', 'started_at', 'completed_at', 'cancelled_at', 'no_show_at', 'status_reason',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_department(self, department):
        tenant_id = current_tenant_id(self.context['request'])
        if department.organization_id != tenant_id or not department.is_active or department.deleted_at is not None:
            raise serializers.ValidationError('Department must belong to the active organization.')
        return department

    def validate_patient(self, value):
        from patients.models import PatientLink
        tenant_id = current_tenant_id(self.context['request'])
        if not value.is_active or value.deleted_at or value.merged_into_id or not PatientLink.all_objects.filter(
            patient=value, organization_id=tenant_id, deleted_at__isnull=True,
        ).exists():
            raise serializers.ValidationError('اربط المريض بملف نشط في المنشأة أولًا.')
        return value

    def validate_provider(self, provider):
        tenant_id = current_tenant_id(self.context['request'])
        if provider is not None:
            from accounts.models import Membership
            member = Membership.objects.filter(
                user=provider, organization_id=tenant_id, is_active=True, deleted_at__isnull=True,
            ).first()
            if not provider.is_active or provider.deleted_at or not member or not member.get_effective_permissions().get('clinical.create'):
                raise serializers.ValidationError('اختر مقدم رعاية له عضوية نشطة في المنشأة.')
        return provider

    def validate(self, attrs):
        if self.instance is None and attrs.get('status', 'scheduled') != 'scheduled':
            raise serializers.ValidationError({'status': 'يبدأ الموعد بحالة محجوز.'})
        return attrs


class AppointmentTransitionSerializer(serializers.Serializer):
    status = serializers.ChoiceField(choices=[key for key, _ in Appointment.STATUS_CHOICES])
    reason = serializers.CharField(max_length=500, required=False, allow_blank=True, default='')


class InvoiceSerializer(serializers.ModelSerializer):
    total_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    paid_amount = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True, default=Decimal('0.00'))
    balance = serializers.DecimalField(max_digits=12, decimal_places=2, read_only=True)
    status = serializers.ChoiceField(choices=Invoice.STATUS_CHOICES, read_only=True)

    class Meta:
        model = Invoice
        fields = [
            'id',
            'organization',
            'patient',
            'encounter',
            'total_amount',
            'paid_amount',
            'balance',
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

    def validate(self, attrs):
        attrs = super().validate(attrs)
        from clinical.access import accessible_patient_ids
        if attrs['patient'].pk not in accessible_patient_ids(current_tenant_id(self.context['request']), 'encounters'):
            raise serializers.ValidationError({'patient': 'لا يوجد إذن للوصول إلى المريض.'})
        encounter = attrs.get('encounter')
        if encounter and encounter.patient_id != attrs['patient'].pk:
            raise serializers.ValidationError({'encounter': 'الزيارة لا تخص المريض المحدد.'})
        return attrs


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

    def validate_payment_method(self, value):
        if value == 'insurance':
            raise serializers.ValidationError('سجّل دفعة التأمين من تسوية المطالبة.')
        return value


class InsuranceClaimSerializer(serializers.ModelSerializer):
    invoice = serializers.PrimaryKeyRelatedField(queryset=Invoice.all_objects.all())
    requested_amount = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal('0.01'))

    class Meta:
        model = InsuranceClaim
        fields = ['id', 'organization', 'invoice', 'insurer_name', 'policy_number', 'requested_amount',
                  'approved_amount', 'status', 'payment', 'created_by', 'created_at', 'updated_at']
        read_only_fields = ['id', 'organization', 'approved_amount', 'status', 'payment',
                            'created_by', 'created_at', 'updated_at']

    def validate_invoice(self, invoice):
        if invoice.organization_id != current_tenant_id(self.context['request']) or invoice.deleted_at:
            raise serializers.ValidationError('الفاتورة غير متاحة لهذه المنشأة.')
        return invoice

    def validate(self, attrs):
        if self.instance and 'invoice' in attrs and attrs['invoice'].pk != self.instance.invoice_id:
            raise serializers.ValidationError({'invoice': 'لا يمكن تغيير فاتورة المطالبة.'})
        return attrs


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
            'discharge_summary',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'admitted_at',
            'discharged_at',
            'discharge_summary',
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
        from clinical.access import accessible_patient_ids
        if patient and patient.pk not in accessible_patient_ids(current_tenant_id(self.context['request']), 'encounters'):
            raise serializers.ValidationError({'patient': 'لا يوجد إذن للوصول إلى المريض.'})
        return attrs

    def to_representation(self, instance):
        data = super().to_representation(instance)
        from types import SimpleNamespace
        from accounts.permissions import HasOrgPermission, IsModuleEnabled
        request = self.context.get('request')
        if not request or not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission='clinical.view')) or not IsModuleEnabled().has_permission(request, SimpleNamespace(required_module='clinical')):
            data.pop('discharge_summary', None)
        return data


class BedMovementSerializer(serializers.ModelSerializer):
    class Meta:
        model = BedMovement
        fields = ['id', 'admission', 'from_bed', 'to_bed', 'moved_by', 'reason', 'created_at']
        read_only_fields = fields


class InpatientNoteSerializer(serializers.ModelSerializer):
    class Meta:
        model = InpatientNote
        fields = ['id', 'admission', 'author', 'note_type', 'text', 'measurements', 'created_at']
        read_only_fields = ['id', 'admission', 'author', 'created_at']

    def validate_measurements(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('القياسات يجب أن تكون كائن بيانات.')
        return value
