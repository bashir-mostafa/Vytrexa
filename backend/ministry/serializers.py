from rest_framework import serializers

from accounts.models import ProfessionalLicense
from core.models import Organization


class OrganizationSummarySerializer(serializers.ModelSerializer):
    parent_id = serializers.IntegerField(read_only=True)
    status = serializers.SerializerMethodField()

    class Meta:
        model = Organization
        fields = [
            'id',
            'name',
            'org_type',
            'parent_id',
            'status',
            'enabled_modules',
        ]

    def get_status(self, organization):
        return 'active' if organization.is_active and organization.deleted_at is None else 'inactive'


class ProfessionalLicenseSerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(read_only=True)
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    user_email = serializers.EmailField(source='user.email', read_only=True)
    organization_id = serializers.IntegerField(source='user.organization_id', read_only=True)
    organization_name = serializers.CharField(
        source='user.organization.name',
        read_only=True,
        allow_null=True,
    )

    class Meta:
        model = ProfessionalLicense
        fields = [
            'id',
            'user_id',
            'user_name',
            'user_email',
            'organization_id',
            'organization_name',
            'license_number',
            'specialty',
            'status',
            'expires_at',
            'issuing_authority',
            'created_at',
            'updated_at',
        ]
        read_only_fields = [
            'id',
            'user_id',
            'user_name',
            'user_email',
            'organization_id',
            'organization_name',
            'license_number',
            'created_at',
            'updated_at',
        ]
