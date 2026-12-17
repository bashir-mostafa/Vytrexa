from rest_framework import serializers

from pharmacy.models import MedicationDispense


class MedicationDispenseSerializer(serializers.ModelSerializer):
    prescription = serializers.IntegerField(source='prescription_id')
    medication_name = serializers.CharField(source='prescription.medication_name', read_only=True)
    quantity_dispensed = serializers.IntegerField(min_value=1)

    class Meta:
        model = MedicationDispense
        fields = [
            'id',
            'organization',
            'prescription',
            'medication_name',
            'patient',
            'dispensed_by',
            'quantity_dispensed',
            'batch_number',
            'notes',
            'status',
            'dispensed_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'patient',
            'dispensed_by',
            'status',
            'dispensed_at',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

