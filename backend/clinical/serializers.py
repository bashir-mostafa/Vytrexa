from rest_framework import serializers

from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from core.context import get_current_tenant_id


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


class EncounterSerializer(serializers.ModelSerializer):
    class Meta:
        model = Encounter
        fields = [
            'id',
            'organization',
            'department',
            'patient',
            'provider',
            'encounter_type',
            'status',
            'chief_complaint',
            'vital_signs',
            'clinical_notes',
            'started_at',
            'ended_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'provider',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_department(self, value):
        tenant_id = current_tenant_id(self.context['request'])
        if value.organization_id != tenant_id or not value.is_active or value.deleted_at is not None:
            raise serializers.ValidationError('Department must be active in the current organization.')
        return value

    def validate_patient(self, value):
        if not value.is_active or value.deleted_at is not None or value.merged_into_id is not None:
            raise serializers.ValidationError('Patient identity is inactive or merged.')
        return value

    def validate_vital_signs(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Vital signs must be a JSON object.')
        return value

    def validate(self, attrs):
        started_at = attrs.get('started_at', getattr(self.instance, 'started_at', None))
        ended_at = attrs.get('ended_at', getattr(self.instance, 'ended_at', None))
        if started_at and ended_at and ended_at < started_at:
            raise serializers.ValidationError({'ended_at': 'End time cannot precede start time.'})
        return attrs


class EncounterChildSerializer(serializers.ModelSerializer):
    def validate_encounter(self, value):
        tenant_id = current_tenant_id(self.context['request'])
        if value.organization_id != tenant_id or value.deleted_at is not None:
            raise serializers.ValidationError('Encounter must be active in the current organization.')
        return value


class DiagnosisSerializer(EncounterChildSerializer):
    class Meta:
        model = Diagnosis
        fields = [
            'id',
            'organization',
            'encounter',
            'patient',
            'icd10_code',
            'description',
            'diagnosis_type',
            'recorded_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'patient',
            'recorded_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]


class PrescriptionSerializer(EncounterChildSerializer):
    class Meta:
        model = Prescription
        fields = [
            'id',
            'organization',
            'encounter',
            'patient',
            'prescribed_by',
            'medication_name',
            'dosage',
            'frequency',
            'duration_days',
            'instructions',
            'status',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'patient',
            'prescribed_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]


class ClinicalOrderSerializer(EncounterChildSerializer):
    class Meta:
        model = ClinicalOrder
        fields = [
            'id',
            'organization',
            'encounter',
            'patient',
            'ordered_by',
            'order_type',
            'loinc_code',
            'test_name',
            'priority',
            'status',
            'notes',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'patient',
            'ordered_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        order_type = attrs.get('order_type', getattr(self.instance, 'order_type', None))
        loinc_code = attrs.get('loinc_code', getattr(self.instance, 'loinc_code', None))
        if order_type == 'lab' and not loinc_code:
            raise serializers.ValidationError({'loinc_code': 'A LOINC code is required for lab orders.'})
        return attrs
