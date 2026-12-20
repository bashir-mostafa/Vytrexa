from rest_framework import serializers

from core.models import Department, Organization, FacilityType, Governorate


class GovernorateSerializer(serializers.ModelSerializer):
    class Meta:
        model = Governorate
        fields = ['id', 'name', 'is_active']
        read_only_fields = ['id']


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
        fields = ['id', 'name', 'governorate', 'latitude', 'longitude', 'org_type', 'parent_id', 'enabled_modules', 'is_active']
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
        lat = attrs.get('latitude', getattr(self.instance, 'latitude', None))
        lon = attrs.get('longitude', getattr(self.instance, 'longitude', None))
        if (lat is None) != (lon is None):
            raise serializers.ValidationError('أدخل خط الطول ودائرة العرض معًا.')
        if lat is not None and not (32 <= lat <= 37.5 and 35.5 <= lon <= 42.5):
            raise serializers.ValidationError('الإحداثيات خارج نطاق الخريطة.')
        if self.instance and self.partial and set(attrs) in ({'latitude'}, {'longitude'}, {'latitude', 'longitude'}):
            return attrs
        org_type = attrs.get('org_type', getattr(self.instance, 'org_type', None))
        modules = attrs.get('enabled_modules', getattr(self.instance, 'enabled_modules', {}) or {})
        facility_type = FacilityType.objects.filter(code=org_type).first()
        if facility_type is None:
            raise serializers.ValidationError({'org_type': 'Choose a registered facility type.'})
        allowed_modules = set(facility_type.allowed_modules)
        if self.instance is None and 'enabled_modules' not in attrs:
            modules = dict(facility_type.default_modules)
            attrs['enabled_modules'] = modules
        invalid_modules = sorted(module for module, enabled in modules.items() if enabled and module not in allowed_modules)
        if invalid_modules:
            raise serializers.ValidationError({
                'enabled_modules': f'Modules are not compatible with {org_type}: {", ".join(invalid_modules)}.'
            })
        type_query = FacilityType.objects.filter(code=org_type)
        if not type_query.filter(is_active=True).exists() and (
            self.instance is None or self.instance.org_type != org_type
        ):
            raise serializers.ValidationError({'org_type': 'Choose an active facility type.'})
        parent = attrs.get('parent', getattr(self.instance, 'parent', None))
        geography_changed = self.instance is None or any(
            key in attrs for key in ('parent', 'governorate', 'org_type')
        )
        if geography_changed:
            governorate = attrs.get('governorate', getattr(self.instance, 'governorate', '') or '').strip()
            if parent and parent.org_type in {'directorate', 'district'} and parent.governorate:
                if governorate and governorate != parent.governorate:
                    raise serializers.ValidationError({'governorate': 'يجب أن تتطابق المحافظة مع محافظة الجهة الأم.'})
                governorate = parent.governorate
            if org_type == 'district' and not parent:
                raise serializers.ValidationError({'parent_id': 'اختر مديرية أو منطقة أم للمنطقة الصحية.'})
            if org_type == 'district' and parent and parent.org_type in {'hospital', 'clinic', 'lab', 'pharmacy'}:
                raise serializers.ValidationError({'parent_id': 'اختر جهة إدارية أم للمنطقة الصحية.'})
            if org_type in {'directorate', 'district'} and not governorate:
                raise serializers.ValidationError({'governorate': 'حدد محافظة الجهة الإدارية.'})
            if governorate and not Governorate.objects.filter(name=governorate).exists():
                raise serializers.ValidationError({'governorate': 'اختر محافظة مسجلة.'})
            if self.instance and governorate != self.instance.governorate and self.instance.children.exclude(
                governorate__in=['', governorate]
            ).filter(deleted_at__isnull=True).exists():
                raise serializers.ValidationError({'governorate': 'توجد جهات تابعة في محافظة مختلفة. حدّث ارتباطاتها أولًا.'})
            attrs['governorate'] = governorate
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


class FacilityTypeSerializer(serializers.ModelSerializer):
    class Meta:
        model = FacilityType
        fields = ['id', 'code', 'name', 'description', 'default_modules', 'allowed_modules', 'is_active', 'is_system']
        read_only_fields = ['id', 'is_system']

    def validate_code(self, value):
        if self.instance and value.lower() != self.instance.code:
            raise serializers.ValidationError('The type code cannot be changed.')
        if not value.replace('_', '').isalnum():
            raise serializers.ValidationError('Use letters, numbers, and underscores only.')
        return value.lower()

    def validate(self, attrs):
        defaults = attrs.get('default_modules', getattr(self.instance, 'default_modules', {}))
        allowed = attrs.get('allowed_modules', getattr(self.instance, 'allowed_modules', []))
        if any(enabled and key not in allowed for key, enabled in defaults.items()):
            raise serializers.ValidationError({'default_modules': 'Default modules must be allowed.'})
        return attrs

    def validate_default_modules(self, value):
        if not isinstance(value, dict) or any(not isinstance(enabled, bool) for enabled in value.values()):
            raise serializers.ValidationError('Modules must be an object of boolean values.')
        unknown = set(value) - ENABLED_MODULES
        if unknown:
            raise serializers.ValidationError(f'Unsupported modules: {", ".join(sorted(unknown))}.')
        return value

    def validate_allowed_modules(self, value):
        if not isinstance(value, list) or any(not isinstance(item, str) for item in value):
            raise serializers.ValidationError('Allowed modules must be a list of module keys.')
        unknown = set(value) - ENABLED_MODULES
        if unknown:
            raise serializers.ValidationError(f'Unsupported modules: {", ".join(sorted(unknown))}.')
        return value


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

    def validate(self, attrs):
        from core.department_templates import department_name_key
        from core.models import Department, DepartmentTemplate
        organization = attrs.get('organization', getattr(self.instance, 'organization', None))
        name = attrs.get('name', getattr(self.instance, 'name', ''))
        template = DepartmentTemplate.objects.filter(normalized_name=department_name_key(name), is_active=True, deleted_at__isnull=True).first()
        if organization and template:
            existing = Department.all_objects.filter(
                organization=organization, template=template, deleted_at__isnull=True,
            )
            if self.instance:
                existing = existing.exclude(pk=self.instance.pk)
            if existing.exists():
                raise serializers.ValidationError({'name': 'هذا القسم مرتبط بالمنشأة مسبقًا.'})
        return attrs

    def create(self, validated_data):
        from core.department_templates import department_name_key
        from core.models import DepartmentTemplate
        validated_data['template'] = DepartmentTemplate.objects.filter(
            normalized_name=department_name_key(validated_data['name']), is_active=True, deleted_at__isnull=True,
        ).first()
        return super().create(validated_data)

    def update(self, instance, validated_data):
        from core.department_templates import department_name_key
        from core.models import DepartmentTemplate
        if 'name' in validated_data and validated_data['name'] != instance.name:
            validated_data['template'] = DepartmentTemplate.objects.filter(
                normalized_name=department_name_key(validated_data['name']), is_active=True, deleted_at__isnull=True,
            ).first()
        return super().update(instance, validated_data)
