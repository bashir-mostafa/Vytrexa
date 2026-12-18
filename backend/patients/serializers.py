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

ACCESS_SCOPES = frozenset({'encounters', 'diagnoses', 'prescriptions', 'clinical_orders', 'lab_results'})


def validate_access_scope(value):
    if not isinstance(value, dict) or not value or any(
        key not in ACCESS_SCOPES or enabled is not True for key, enabled in value.items()
    ):
        raise serializers.ValidationError('اختر نطاق وصول واحدًا على الأقل من النطاقات المتاحة.')
    return value


class MasterPatientSerializer(serializers.ModelSerializer):
    has_portal_account = serializers.SerializerMethodField()
    class Meta:
        model = MasterPatient
        fields = [
            'id',
            'has_portal_account',
            'has_photo',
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
        read_only_fields = ['id', 'has_photo', 'is_active', 'merged_into', 'created_at', 'updated_at']

    has_photo = serializers.SerializerMethodField()

    def get_has_photo(self, patient):
        return False

    def get_has_portal_account(self, patient):
        return patient.portal_user_id is not None

    def to_representation(self, instance):
        data = super().to_representation(instance)
        request = self.context.get('request')
        if request and request.method in ('GET', 'HEAD'):
            from core.context import get_current_tenant_id
            tenant_id = get_current_tenant_id() or getattr(request.user, 'organization_id', None)
            cache_name = '_linked_patient_identity_ids'
            if not hasattr(request, cache_name):
                ids = PatientLink.all_objects.filter(
                    organization_id=tenant_id, deleted_at__isnull=True,
                ).values_list('patient_id', flat=True) if tenant_id else []
                setattr(request, cache_name, set(ids))
            if instance.pk not in getattr(request, cache_name):
                data.update(blood_type='', allergies=[], chronic_conditions=[])
            else:
                from patients.models import PatientIdentityPhoto
                data['has_photo'] = PatientIdentityPhoto.objects.filter(patient_id=instance.pk).exists()
        return data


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
            'requested_scope',
            'requested_expires_at',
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

    def validate_requested_scope(self, value):
        return validate_access_scope(value)

    def validate_requested_expires_at(self, value):
        if value is not None and value <= timezone.now():
            raise serializers.ValidationError('Access expiry must be in the future.')
        return value

    def validate(self, attrs):
        if not attrs.get('requested_scope'):
            raise serializers.ValidationError({'requested_scope': 'اختر نطاق وصول واحدًا على الأقل.'})
        return attrs


class AccessRequestApprovalSerializer(serializers.Serializer):
    scope = serializers.JSONField(required=False, default=dict)
    expires_at = serializers.DateTimeField(required=False, allow_null=True)
    authorization_reference = serializers.CharField(max_length=255)

    def validate_scope(self, value):
        return validate_access_scope(value)

    def validate_patient(self, value):
        if not value.is_active or value.deleted_at is not None or value.merged_into_id is not None:
            raise serializers.ValidationError('The patient identity is inactive or merged.')
        return value


class ConsentSerializer(serializers.ModelSerializer):
    authorization_reference = serializers.CharField(max_length=255, write_only=True, required=True)

    class Meta:
        model = Consent
        fields = [
            'id',
            'patient',
            'granted_by_org',
            'granted_to_org',
            'granted_by_user',
            'scope',
            'authorization_method',
            'authorization_reference',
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
            'authorization_method',
            'status',
            'granted_at',
            'revoked_at',
            'created_at',
            'updated_at',
        ]

    def validate_scope(self, value):
        return validate_access_scope(value)

    def validate(self, attrs):
        if not attrs.get('scope') or not attrs.get('authorization_reference', '').strip():
            raise serializers.ValidationError('Scope and a reference to the recorded patient authorization are required.')
        return attrs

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
