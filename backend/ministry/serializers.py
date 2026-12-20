from rest_framework import serializers
from django.utils import timezone

from accounts.models import Membership, MembershipGroup, PermissionGroup, ProfessionalLicense
from core.models import Department, Organization


class DepartmentSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = Department
        fields = ['id', 'name', 'code', 'is_active', 'template_id']
        read_only_fields = fields


class StaffPermissionGroupSerializer(serializers.ModelSerializer):
    class Meta:
        model = PermissionGroup
        fields = ['id', 'name', 'is_system']


class StaffLicenseSummarySerializer(serializers.ModelSerializer):
    class Meta:
        model = ProfessionalLicense
        fields = [
            'id',
            'license_number',
            'specialty',
            'status',
            'expires_at',
            'issuing_authority',
        ]


class FacilityMembershipSummarySerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(read_only=True)
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    user_email = serializers.EmailField(source='user.email', read_only=True)
    permission_groups = serializers.SerializerMethodField()
    licenses = StaffLicenseSummarySerializer(
        source='user.professional_licenses',
        many=True,
        read_only=True,
    )

    class Meta:
        model = Membership
        fields = [
            'id',
            'user_id',
            'user_name',
            'user_email',
            'is_active',
            'is_primary',
            'permission_groups',
            'licenses',
        ]

    def get_permission_groups(self, membership):
        groups = [
            membership_group.permission_group
            for membership_group in membership.membership_groups.all()
            if membership_group.permission_group.deleted_at is None
        ]
        return StaffPermissionGroupSerializer(groups, many=True).data


class OrganizationSummarySerializer(serializers.ModelSerializer):
    parent_id = serializers.IntegerField(read_only=True)
    parent_name = serializers.CharField(
        source='parent.name',
        read_only=True,
        allow_null=True,
        default=None,
    )
    parent_type = serializers.CharField(
        source='parent.org_type',
        read_only=True,
        allow_null=True,
        default=None,
    )
    status = serializers.SerializerMethodField()
    departments = DepartmentSummarySerializer(many=True, read_only=True)
    memberships = FacilityMembershipSummarySerializer(many=True, read_only=True)

    class Meta:
        model = Organization
        fields = [
            'id',
            'name',
            'governorate',
            'org_type',
            'parent_id',
            'parent_name',
            'parent_type',
            'status',
            'enabled_modules', 'latitude', 'longitude',
            'departments',
            'memberships',
        ]

    def get_status(self, organization):
        return 'active' if organization.is_active and organization.deleted_at is None else 'inactive'


class ProfessionalLicenseSerializer(serializers.ModelSerializer):
    user_id = serializers.IntegerField(read_only=True)
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    user_email = serializers.EmailField(source='user.email', read_only=True)
    organization_id = serializers.SerializerMethodField()
    organization_name = serializers.SerializerMethodField()
    governorate = serializers.SerializerMethodField()
    department_id = serializers.IntegerField(read_only=True, allow_null=True)
    department_name = serializers.CharField(source='department.name', read_only=True, allow_null=True)
    status = serializers.SerializerMethodField()
    is_valid = serializers.SerializerMethodField()
    days_until_expiry = serializers.SerializerMethodField()

    class Meta:
        model = ProfessionalLicense
        fields = [
            'id',
            'user_id',
            'user_name',
            'user_email',
            'organization_id',
            'organization_name',
            'governorate',
            'department_id',
            'department_name',
            'license_number',
            'specialty',
            'status',
            'is_valid',
            'days_until_expiry',
            'expires_at',
            'issuing_authority',
            'created_at',
            'updated_at',
        ]

    def get_organization_id(self, license_record):
        return license_record.organization_id or license_record.user.organization_id

    def get_organization_name(self, license_record):
        organization = license_record.organization or license_record.user.organization
        return organization.name if organization else None

    def get_governorate(self, license_record):
        organization = license_record.organization or license_record.user.organization
        return organization.governorate if organization else ''

    def get_status(self, license_record):
        if license_record.expires_at < timezone.localdate() and license_record.status == 'active':
            return 'expired'
        return license_record.status

    def get_is_valid(self, license_record):
        return self.get_status(license_record) == 'active'

    def get_days_until_expiry(self, license_record):
        return (license_record.expires_at - timezone.localdate()).days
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
