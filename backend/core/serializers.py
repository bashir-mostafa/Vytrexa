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
    'professional_licenses',
}

MODULES_BY_ORG_TYPE = {
    'hq': {'ministry', 'professional_licenses'},
    'directorate': {'ministry', 'professional_licenses'},
    'district': {'ministry', 'professional_licenses'},
    'hospital': {'patients', 'clinical', 'diagnostics', 'pharmacy', 'operations', 'professional_licenses'},
    'clinic': {'patients', 'clinical', 'diagnostics', 'operations', 'professional_licenses'},
    'lab': {'patients', 'diagnostics', 'professional_licenses'},
    'pharmacy': {'patients', 'pharmacy', 'professional_licenses'},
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
        org_type = attrs.get('org_type', getattr(self.instance, 'org_type', None))
        modules = attrs.get('enabled_modules', getattr(self.instance, 'enabled_modules', {}) or {})
        allowed_modules = MODULES_BY_ORG_TYPE.get(org_type, set())
        invalid_modules = sorted(module for module, enabled in modules.items() if enabled and module not in allowed_modules)
        if invalid_modules:
            raise serializers.ValidationError({
                'enabled_modules': f'Modules are not compatible with {org_type}: {", ".join(invalid_modules)}.'
            })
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
