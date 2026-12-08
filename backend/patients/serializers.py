from rest_framework import serializers
from django.utils import timezone

from patients.models import (
    AccessRequest,
    Consent,
    EmergencyAccess,
    MasterPatient,
    MatchCandidate,
    PatientLink,
)


class MasterPatientSerializer(serializers.ModelSerializer):
    class Meta:
        model = MasterPatient
        fields = [
            'id',
            'vytrexa_uid',
            'full_name',
            'date_of_birth',
            'gender',
            'phone',
            'blood_type',
            'allergies',
            'chronic_conditions',
            'is_active',
            'merged_into',
            'created_at',
            'updated_at',
        ]
        read_only_fields = ['id', 'is_active', 'merged_into', 'created_at', 'updated_at']


class PatientLinkSerializer(serializers.ModelSerializer):
    patient_summary = MasterPatientSerializer(source='patient', read_only=True)

    class Meta:
        model = PatientLink
        fields = [
            'id',
            'patient',
            'patient_summary',
            'organization',
            'local_mrn',
            'is_primary',
            'linked_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'linked_by',
            'deleted_at',
            'created_at',
            'updated_at',
        ]

    def validate_patient(self, value):
        if not value.is_active or value.deleted_at is not None or value.merged_into_id is not None:
            raise serializers.ValidationError('The patient identity is inactive or merged.')
        return value


class MatchCandidateSerializer(serializers.ModelSerializer):
    class Meta:
        model = MatchCandidate
        fields = [
            'id',
            'source_patient',
            'target_patient',
            'similarity_score',
            'match_reasons',
            'status',
            'reviewed_by',
            'created_at',
            'updated_at',
        ]
        read_only_fields = fields


class MatchResolutionSerializer(serializers.Serializer):
    canonical_patient_id = serializers.IntegerField(required=False)


class AccessRequestSerializer(serializers.ModelSerializer):
    class Meta:
        model = AccessRequest
        fields = [
            'id',
            'patient',
            'requesting_org',
            'requested_by',
            'reason',
            'status',
            'expires_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'requesting_org',
            'requested_by',
            'status',
            'expires_at',
            'created_at',
            'updated_at',
        ]

    def validate_patient(self, value):
        if not value.is_active or value.deleted_at is not None or value.merged_into_id is not None:
            raise serializers.ValidationError('The patient identity is inactive or merged.')
        return value

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError('A reason is required.')
        return value


class AccessRequestApprovalSerializer(serializers.Serializer):
    scope = serializers.JSONField(required=False, default=dict)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)

    def validate_scope(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Consent scope must be a JSON object.')
        return value

    def validate_patient(self, value):
        if not value.is_active or value.deleted_at is not None or value.merged_into_id is not None:
            raise serializers.ValidationError('The patient identity is inactive or merged.')
        return value


class ConsentSerializer(serializers.ModelSerializer):
    class Meta:
        model = Consent
        fields = [
            'id',
            'patient',
            'granted_by_org',
            'granted_to_org',
            'granted_by_user',
            'scope',
            'status',
            'granted_at',
            'expires_at',
            'revoked_at',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'granted_by_org',
            'granted_by_user',
            'status',
            'granted_at',
            'revoked_at',
            'created_at',
            'updated_at',
        ]

    def validate_scope(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Consent scope must be a JSON object.')
        return value

    def validate_expires_at(self, value):
        if value is not None and value <= timezone.now():
            raise serializers.ValidationError('Consent expiry must be in the future.')
        return value


class EmergencyAccessSerializer(serializers.ModelSerializer):
    class Meta:
        model = EmergencyAccess
        fields = [
            'id',
            'patient',
            'organization',
            'accessed_by',
            'reason',
            'justification_code',
            'expires_at',
            'revoked_at',
            'created_at',
        ]
        read_only_fields = [
            'id',
            'organization',
            'accessed_by',
            'expires_at',
            'revoked_at',
            'created_at',
        ]

    def validate_reason(self, value):
        if not value.strip():
            raise serializers.ValidationError('A clinical reason is required.')
        return value

    def validate_justification_code(self, value):
        if not value.strip():
            raise serializers.ValidationError('A justification code is required.')
        return value
