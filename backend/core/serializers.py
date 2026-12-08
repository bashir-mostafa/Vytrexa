from rest_framework import serializers

from core.models import Department, Organization


ENABLED_MODULES = {
    'patients',
    'clinical',
    'diagnostics',
    'pharmacy',
    'operations',
    'ministry',
    'ai_assistant',
}


class OrganizationWriteSerializer(serializers.ModelSerializer):
    parent_id = serializers.PrimaryKeyRelatedField(
        source='parent',
        queryset=Organization.objects.all(),
        required=False,
        allow_null=True,
    )

    class Meta:
        model = Organization
        fields = ['id', 'name', 'org_type', 'parent_id', 'enabled_modules', 'is_active']
        read_only_fields = ['id']

    def validate_enabled_modules(self, value):
        if not isinstance(value, dict):
            raise serializers.ValidationError('Enabled modules must be an object of boolean values.')
        if any(not isinstance(enabled, bool) for enabled in value.values()):
            raise serializers.ValidationError('Enabled module values must be booleans.')
        unknown_modules = set(value) - ENABLED_MODULES
        if unknown_modules:
            raise serializers.ValidationError(
                f'Unsupported module keys: {", ".join(sorted(unknown_modules))}.'
            )
        return value

    def validate(self, attrs):
        parent = attrs.get('parent', getattr(self.instance, 'parent', None))
        if self.instance and parent:
            if parent.pk == self.instance.pk:
                raise serializers.ValidationError({'parent_id': 'A facility cannot be its own parent.'})
            ancestor = parent
            while ancestor is not None:
                if ancestor.pk == self.instance.pk:
                    raise serializers.ValidationError({'parent_id': 'Facility hierarchy cannot contain a cycle.'})
                ancestor = ancestor.parent
        if parent and (not parent.is_active or parent.deleted_at is not None):
            raise serializers.ValidationError({'parent_id': 'The parent facility must be active.'})
        return attrs


class DepartmentWriteSerializer(serializers.ModelSerializer):
    organization_id = serializers.PrimaryKeyRelatedField(
        source='organization',
        queryset=Organization.objects.all(),
    )

    class Meta:
        model = Department
        fields = ['id', 'organization_id', 'name', 'code', 'is_active']
        read_only_fields = ['id']

    def validate_organization_id(self, organization):
        if not organization.is_active or organization.deleted_at is not None:
            raise serializers.ValidationError('The organization must be active.')
        return organization
