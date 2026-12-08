from rest_framework import serializers

from diagnostics.models import LabResult


class LabResultSerializer(serializers.ModelSerializer):
    clinical_order = serializers.IntegerField(source='clinical_order_id')

    class Meta:
        model = LabResult
        fields = [
            'id',
            'organization',
            'clinical_order',
            'patient',
            'performed_by',
            'verified_by',
            'loinc_code',
            'result_value',
            'unit',
            'reference_range',
            'is_abnormal',
            'is_critical',
            'interpretation',
            'status',
            'reported_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'patient',
            'performed_by',
            'verified_by',
            'loinc_code',
            'status',
            'reported_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate(self, attrs):
        if attrs.get('is_critical') and not attrs.get('is_abnormal', False):
            raise serializers.ValidationError({
                'is_critical': 'A critical result must also be marked abnormal.'
            })
        return attrs

    def validate_clinical_order(self, value):
        if self.instance and value != self.instance.clinical_order_id:
            raise serializers.ValidationError('A result cannot be moved to another clinical order.')
        return value
