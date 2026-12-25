from rest_framework import serializers
from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Q
from rest_framework_simplejwt.serializers import (
    TokenObtainPairSerializer as SimpleJWTTokenObtainPairSerializer,
    TokenRefreshSerializer as SimpleJWTTokenRefreshSerializer,
)
from accounts.models import User, ProfessionalLicense, PermissionGroup, Membership, MembershipGroup, Session, AuditLog
from core.models import Organization, Department
from core.context import get_current_tenant_id
import secrets
import string


def validate_membership_requirements(attrs, instance=None):
    from accounts.permission_presets import missing_permission_requirements
    group_ids = attrs.get('permission_group_ids')
    if group_ids is None and instance:
        group_ids = instance.membership_groups.values_list('permission_group_id', flat=True)
    permissions = dict(attrs.get('extra_permissions', instance.extra_permissions if instance else {}) or {})
    for group_permissions in PermissionGroup.all_objects.filter(
        pk__in=group_ids or [], is_active=True, deleted_at__isnull=True,
    ).values_list('permissions', flat=True):
        permissions.update({key: True for key, enabled in (group_permissions or {}).items() if enabled is True})
    missing = missing_permission_requirements(permissions)
    if missing:
        raise serializers.ValidationError({'extra_permissions': f'فعّل الصلاحيات المطلوبة أولًا: {missing}.'})


class UserSerializer(serializers.ModelSerializer):
    """Serializer for User model."""
    
    organization_name = serializers.CharField(source='organization.name', read_only=True)
    organization_governorate = serializers.CharField(source='organization.governorate', read_only=True)
    default_department_name = serializers.CharField(source='default_department.name', read_only=True)
    memberships = serializers.SerializerMethodField()
    governorate_scopes = serializers.SerializerMethodField()

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if getattr(instance, '_ministry_role', False):
            data['is_ministry_staff'] = True
        return data
    
    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'full_name', 'national_id', 'is_ministry_staff',
            'is_superuser',
            'is_active', 'must_change_password', 'organization', 'organization_name', 'organization_governorate',
            'default_department', 'default_department_name',
            'memberships', 'governorate_scopes', 'deleted_at', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at', 'memberships', 'must_change_password']
    
    def get_memberships(self, obj):
        active_memberships = obj.memberships.filter(is_active=True, deleted_at__isnull=True)
        request = self.context.get('request')
        actor = getattr(request, 'user', None)
        if actor and actor.pk == obj.pk:
            pass
        elif actor and not (actor.is_superuser or actor.is_ministry_staff):
            active_memberships = active_memberships.filter(organization_id=get_current_tenant_id())
        elif actor and actor.is_ministry_staff and not actor.is_superuser:
            from accounts.governorate_access import allowed_governorates
            active_memberships = active_memberships.filter(organization__governorate__in=allowed_governorates(actor, 'users.view'))
        return MembershipSerializer(active_memberships, many=True, context=self.context).data

    def get_governorate_scopes(self, obj):
        actor = getattr(self.context.get('request'), 'user', None)
        if not obj.is_ministry_staff or not actor or not (actor.is_superuser or actor.is_ministry_staff):
            return []
        return list(obj.governorate_scopes.filter(is_active=True, governorate__is_active=True)
                    .order_by('governorate__name').values_list('governorate__name', flat=True))


class UserCreateSerializer(serializers.ModelSerializer):
    """Serializer for creating users."""
    
    password = serializers.CharField(write_only=True, min_length=8)
    
    class Meta:
        model = User
        fields = [
            'username', 'email', 'full_name', 'national_id', 'password',
            'organization', 'default_department', 'is_ministry_staff'
        ]
    
    def create(self, validated_data):
        password = validated_data.pop('password')
        user = User.objects.create(**validated_data)
        user.set_password(password)
        user.save()
        return user


class UserLoginSerializer(serializers.Serializer):
    """Serializer for user login."""
    
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True)
    
    def validate(self, attrs):
        email = attrs.get('email')
        password = attrs.get('password')
        
        if email and password:
            user = authenticate(request=self.context.get('request'), email=email, password=password)
            if not user:
                raise serializers.ValidationError('Invalid credentials')
            if not user.is_active or user.deleted_at is not None:
                raise serializers.ValidationError('User account is disabled')
            attrs['user'] = user
        else:
            raise serializers.ValidationError('Email and password are required')
        return attrs


class ChangePasswordSerializer(serializers.Serializer):
    current_password = serializers.CharField(write_only=True, trim_whitespace=False)
    new_password = serializers.CharField(
        write_only=True,
        min_length=8,
        trim_whitespace=False,
        error_messages={'min_length': 'يجب أن تتكون كلمة المرور من 8 أحرف على الأقل.'},
    )
    confirm_password = serializers.CharField(write_only=True, trim_whitespace=False)

    def validate(self, attrs):
        user = self.context['request'].user
        if not user.check_password(attrs['current_password']):
            raise serializers.ValidationError({
                'current_password': 'كلمة المرور الحالية غير صحيحة.'
            })
        if attrs['new_password'] != attrs['confirm_password']:
            raise serializers.ValidationError({
                'confirm_password': 'تأكيد كلمة المرور لا يطابق كلمة المرور الجديدة.'
            })
        if attrs['current_password'] == attrs['new_password']:
            raise serializers.ValidationError({
                'new_password': 'اختر كلمة مرور جديدة تختلف عن كلمة المرور الحالية.'
            })
        try:
            validate_password(attrs['new_password'], user=user)
        except DjangoValidationError as error:
            raise serializers.ValidationError({
                'new_password': 'كلمة المرور الجديدة لا تستوفي متطلبات الأمان. اختر كلمة مرور أقوى.'
            }) from error
        return attrs

    def save(self, **kwargs):
        user = self.context['request'].user
        user.set_password(self.validated_data['new_password'])
        user.must_change_password = False
        user.save(update_fields=['password', 'must_change_password', 'updated_at'])
        return user


class TokenObtainPairSerializer(SimpleJWTTokenObtainPairSerializer):
    """Custom JWT token serializer with additional claims."""
    
    @classmethod
    def get_token(cls, user):
        token = super().get_token(user)
        membership = get_active_membership(user)
        add_auth_context_claims(token, user, membership)
        return token


def get_active_membership(user, organization_id=None):
    memberships = user.memberships.filter(
        is_active=True,
        deleted_at__isnull=True,
    ).select_related('organization').prefetch_related(
        'membership_groups__permission_group'
    )
    if organization_id is not None:
        return memberships.filter(organization_id=organization_id).first()
    return memberships.filter(is_primary=True).first() or memberships.first()


def add_auth_context_claims(token, user, membership=None, organization_id=None):
    if organization_id is not None:
        active_org_id = organization_id
    elif membership and hasattr(membership, 'organization_id'):
        active_org_id = membership.organization_id
    else:
        active_org_id = user.organization_id
    roles = []
    permissions = {}
    if membership and hasattr(membership, 'membership_groups'):
        roles = list(
            membership.membership_groups.values_list('permission_group__name', flat=True)
        )
        permissions = membership.get_effective_permissions()

    token['user_id'] = user.id
    token['email'] = user.email
    token['username'] = user.username
    token['full_name'] = user.full_name
    token['is_ministry_staff'] = user.is_ministry_staff
    token['is_superuser'] = user.is_superuser
    token['org_id'] = active_org_id
    token['membership_id'] = membership.id if membership and hasattr(membership, 'id') else None
    token['department_ids'] = (
        list(membership.departments.values_list('id', flat=True))
        if membership and hasattr(membership, 'departments') else []
    )
    token['roles'] = roles
    token['permissions'] = permissions
    return token


class RefreshTokenSerializer(SimpleJWTTokenRefreshSerializer):
    """Validate refresh tokens and issue claims-preserving replacement tokens."""


class MeSerializer(serializers.Serializer):
    """Serialize the authenticated user's active organization context."""

    user = serializers.SerializerMethodField()
    active_organization_id = serializers.SerializerMethodField()
    is_ministry_staff = serializers.SerializerMethodField()
    is_superuser = serializers.SerializerMethodField()
    membership_id = serializers.SerializerMethodField()
    roles = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()
    governorate_permissions = serializers.SerializerMethodField()
    is_patient_portal = serializers.SerializerMethodField()

    def get_is_patient_portal(self, obj):
        from patients.models import MasterPatient
        return MasterPatient.objects.filter(
            portal_user=obj, is_active=True, deleted_at__isnull=True, merged_into__isnull=True,
        ).exists()

    def get_governorate_permissions(self, obj):
        if not obj.is_ministry_staff or obj.is_superuser:
            return {}
        from accounts.models import MinistryGovernorateScope
        return {
            name: permissions for name, permissions in MinistryGovernorateScope.objects.filter(
                user=obj, is_active=True, governorate__is_active=True,
            ).values_list('governorate__name', 'permissions')
        }

    def get_user(self, obj):
        return UserSerializer(obj, context=self.context).data

    def _active_membership(self, obj):
        org_id = self.context.get('active_organization_id')
        return get_active_membership(obj, organization_id=org_id) if org_id else get_active_membership(obj)

    def get_active_organization_id(self, obj):
        membership = self._active_membership(obj)
        if membership:
            return membership.organization_id
        if self.get_is_ministry_staff(obj):
            return self.context.get('active_organization_id')
        return obj.organization_id

    def get_is_ministry_staff(self, obj):
        if self.context.get('facility_workspace'):
            return False
        return bool(
            self.context.get('is_ministry_staff', False)
            or obj.is_ministry_staff
            or obj.is_superuser
        )

    def get_is_superuser(self, obj):
        if obj.is_superuser:
            return True
        token_user = (self.context.get('request').user if self.context.get('request') else None)
        return bool(token_user and getattr(token_user, 'is_superuser', False))

    def get_membership_id(self, obj):
        membership = self._active_membership(obj)
        return membership.id if membership else None

    def get_roles(self, obj):
        membership = self._active_membership(obj)
        if not membership:
            return []
        return list(membership.membership_groups.values_list('permission_group__name', flat=True))

    def get_permissions(self, obj):
        # Superusers bypass membership-permission resolution entirely, even with
        # no active organization/membership (see IsModuleEnabled/HasOrgPermission).
        if obj.is_superuser:
            from accounts.permission_presets import SYSTEM_PERMISSION_CODES

            return {code: True for code in SYSTEM_PERMISSION_CODES}
        if obj.is_ministry_staff and not self.context.get('facility_workspace'):
            from accounts.models import MinistryGovernorateScope
            from ai_assistant.model_service import model_permissions
            scopes = MinistryGovernorateScope.objects.filter(user=obj, is_active=True, governorate__is_active=True)
            permissions = {'ministry.view': True} if scopes.exists() else {}
            model_access = model_permissions(obj)
            for code, enabled in model_access.items():
                if enabled is True:
                    permissions[code] = True
                    permissions['ministry.view'] = True
            for values in scopes.values_list('permissions', flat=True):
                for code, enabled in values.items():
                    if enabled is True:
                        permissions[code] = True
            return permissions
        if self.get_is_ministry_staff(obj):
            membership = obj.memberships.filter(
                is_active=True,
                deleted_at__isnull=True,
                membership_groups__permission_group__organization__isnull=True,
                membership_groups__permission_group__deleted_at__isnull=True,
            ).distinct().first()
            return membership.get_effective_permissions() if membership else {}
        membership = self._active_membership(obj)
        return membership.get_effective_permissions() if membership else {}


class ProfessionalLicenseSerializer(serializers.ModelSerializer):
    """Serializer for ProfessionalLicense."""
    
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    organization_name = serializers.CharField(source='organization.name', read_only=True, allow_null=True, default=None)
    department_name = serializers.CharField(source='department.name', read_only=True, allow_null=True, default=None)
    
    class Meta:
        model = ProfessionalLicense
        fields = [
            'id', 'user', 'user_name', 'organization', 'organization_name',
            'department', 'department_name', 'license_number', 'specialty',
            'status', 'expires_at', 'issuing_authority',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']

    def validate(self, attrs):
        organization = attrs.get('organization', getattr(self.instance, 'organization', None))
        department = attrs.get('department', getattr(self.instance, 'department', None))
        if department and organization and department.organization_id != organization.id:
            raise serializers.ValidationError({'department': 'The department must belong to the selected organization.'})
        user = attrs.get('user', getattr(self.instance, 'user', None))
        if user and (not user.is_active or user.deleted_at is not None):
            raise serializers.ValidationError({'user': 'A license cannot be assigned to an inactive or deleted user.'})
        if user and organization and not (
            user.organization_id == organization.id
            or user.memberships.filter(organization=organization, is_active=True, deleted_at__isnull=True).exists()
        ):
            raise serializers.ValidationError({'organization': 'The user must have an active membership in the selected organization.'})
        return attrs


class PermissionGroupSerializer(serializers.ModelSerializer):
    """Serializer for PermissionGroup."""
    
    organization_name = serializers.CharField(
        source='organization.name',
        read_only=True,
        allow_null=True,
        default=None,
    )
    
    model_users = serializers.PrimaryKeyRelatedField(
        many=True, required=False, queryset=User.all_objects.filter(is_ministry_staff=True, is_superuser=False, deleted_at__isnull=True),
    )

    def get_fields(self):
        fields = super().get_fields()
        if not getattr(getattr(self.context.get('request'), 'user', None), 'is_superuser', False):
            fields.pop('model_users')
        return fields

    def to_representation(self, instance):
        data = super().to_representation(instance)
        if not instance.is_active:
            data['permissions'] = instance.disabled_permissions
        return data

    class Meta:
        model = PermissionGroup
        fields = [
            'id', 'organization', 'organization_name', 'name', 'permissions', 'model_users',
            'is_system', 'is_active', 'deleted_at', 'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'is_system', 'deleted_at', 'created_at', 'updated_at'
        ]

    def validate(self, attrs):
        if 'permissions' in attrs:
            from accounts.permission_presets import missing_permission_requirements, MODEL_PERMISSIONS
            values = attrs['permissions']
            if not isinstance(values, dict) or any(type(v) is not bool for v in values.values()):
                raise serializers.ValidationError('قيم الصلاحيات غير صالحة.')
            if any(values.get(key) for key in MODEL_PERMISSIONS) and not getattr(getattr(self.context.get('request'), 'user', None), 'is_superuser', False):
                raise serializers.ValidationError('منح صلاحيات النماذج متاح للمدير الأعلى فقط.')
            attrs['permissions'] = {key: True for key, enabled in values.items() if enabled}
            missing = missing_permission_requirements(attrs['permissions'])
            if missing:
                raise serializers.ValidationError({'permissions': f'فعّل الصلاحيات المطلوبة أولًا: {missing}.'})
        request = self.context.get('request')
        actor = getattr(request, 'user', None)
        if not actor or actor.is_superuser or actor.is_ministry_staff:
            return attrs
        tenant_id = get_current_tenant_id()
        organization = attrs.get('organization', self.instance.organization if self.instance else None)
        if not tenant_id or (organization and organization.pk != tenant_id):
            raise serializers.ValidationError('يمكن إدارة مجموعات المنشأة النشطة فقط.')
        if organization is None:
            organization = Organization.objects.get(pk=tenant_id)
        actor_membership = Membership.objects.filter(
            user=actor, organization=organization, is_active=True, deleted_at__isnull=True,
        ).first()
        if not actor_membership:
            raise serializers.ValidationError('لا توجد عضوية فعّالة للمستخدم المنفّذ في هذه المنشأة.')
        existing_permissions = (self.instance.permissions if self.instance.is_active else self.instance.disabled_permissions) if self.instance else {}
        permissions = attrs.get('permissions', existing_permissions) or {}
        forbidden = sorted(code for code, enabled in permissions.items() if enabled and not actor_membership.get_effective_permissions().get(code, False))
        if forbidden:
            raise serializers.ValidationError({'permissions': f'لا يمكن إنشاء أو تعديل مجموعة بصلاحيات أعلى منك: {", ".join(forbidden)}.'})
        if self.instance and self.instance.is_system:
            raise serializers.ValidationError('مجموعات النظام غير قابلة للتعديل.')
        return attrs


class MembershipGroupSerializer(serializers.ModelSerializer):
    """Serializer for MembershipGroup."""
    
    permission_group_name = serializers.CharField(source='permission_group.name', read_only=True)
    permission_group_permissions = serializers.JSONField(source='permission_group.permissions', read_only=True)
    permission_group_organization_id = serializers.IntegerField(
        source='permission_group.organization_id',
        read_only=True,
        allow_null=True,
    )
    permission_group_organization_name = serializers.CharField(
        source='permission_group.organization.name',
        read_only=True,
        allow_null=True,
        default=None,
    )
    permission_group_is_system = serializers.BooleanField(
        source='permission_group.is_system',
        read_only=True,
    )
    
    class Meta:
        model = MembershipGroup
        fields = [
            'membership', 'permission_group', 'permission_group_name',
            'permission_group_permissions', 'permission_group_organization_id',
            'permission_group_organization_name', 'permission_group_is_system',
            'assigned_at'
        ]
        read_only_fields = ['assigned_at']


class MembershipSerializer(serializers.ModelSerializer):
    """Serializer for Membership."""
    
    user_email = serializers.CharField(source='user.email', read_only=True)
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    organization_name = serializers.CharField(source='organization.name', read_only=True)
    organization_governorate = serializers.CharField(source='organization.governorate', read_only=True)
    permission_groups = MembershipGroupSerializer(source='membership_groups', many=True, read_only=True)
    effective_permissions = serializers.SerializerMethodField()
    permission_group_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        write_only=True,
        required=False,
    )
    department_ids = serializers.PrimaryKeyRelatedField(
        source='departments',
        queryset=Department.all_objects.filter(deleted_at__isnull=True, is_active=True),
        many=True,
        required=False,
    )
    department_names = serializers.SerializerMethodField()
    
    class Meta:
        model = Membership
        fields = [
            'id', 'user', 'user_email', 'user_name', 'organization',
            'organization_name', 'organization_governorate', 'department', 'department_ids', 'department_names',
            'extra_permissions', 'is_active',
            'is_primary', 'permission_groups', 'effective_permissions',
            'permission_group_ids', 'deleted_at', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'created_at', 'updated_at']
    
    def get_effective_permissions(self, obj):
        return obj.get_effective_permissions()

    def get_department_names(self, obj):
        return list(obj.departments.values_list('name', flat=True))

    def validate_department_ids(self, departments):
        return departments

    def validate_permission_group_ids(self, values):
        if len(values) != len(set(values)):
            raise serializers.ValidationError('Permission group IDs must be unique.')
        return values

    def validate(self, attrs):
        self._validate_no_privilege_escalation(attrs)
        organization = attrs.get('organization', self.instance.organization if self.instance else None)
        departments = attrs.get('departments', list(self.instance.departments.all()) if self.instance else [])
        if organization and any(department.organization_id != organization.id for department in departments):
            raise serializers.ValidationError({'department_ids': 'All departments must belong to the membership organization.'})
        group_ids = attrs.get('permission_group_ids')
        if group_ids is not None and organization:
            existing_ids = set(self.instance.membership_groups.values_list('permission_group_id', flat=True)) if self.instance else set()
            groups = PermissionGroup.all_objects.filter(pk__in=group_ids, deleted_at__isnull=True).filter(
                Q(organization=organization) | Q(organization__isnull=True)
            ).filter(
                Q(is_active=True) | Q(pk__in=existing_ids)
            )
            if groups.count() != len(group_ids):
                raise serializers.ValidationError({'permission_group_ids': 'اختر مجموعات نشطة تابعة للمنشأة أو مجموعات عامة.'})
        if self.instance and organization and Membership.objects.filter(
            user=self.instance.user, organization=organization, deleted_at__isnull=True,
        ).exclude(pk=self.instance.pk).exists():
            raise serializers.ValidationError({'organization': 'This user already has a membership in the selected organization.'})
        validate_membership_requirements(attrs, self.instance)
        return attrs

    def _validate_no_privilege_escalation(self, attrs):
        request = self.context.get('request')
        actor = getattr(request, 'user', None)
        if not actor or actor.is_superuser or actor.is_ministry_staff:
            return
        organization = attrs.get('organization', self.instance.organization if self.instance else None)
        actor_membership = Membership.objects.filter(
            user=actor, organization=organization, is_active=True, deleted_at__isnull=True,
        ).first()
        if not actor_membership:
            raise serializers.ValidationError('لا توجد عضوية فعّالة للمستخدم المنفّذ في هذه المنشأة.')
        actor_permissions = actor_membership.get_effective_permissions()
        requested = dict(attrs.get('extra_permissions', self.instance.extra_permissions if self.instance else {}) or {})
        group_ids = attrs.get('permission_group_ids')
        if group_ids is None and self.instance:
            group_ids = list(self.instance.membership_groups.values_list('permission_group_id', flat=True))
        if group_ids:
            for permissions in PermissionGroup.all_objects.filter(pk__in=group_ids, deleted_at__isnull=True, is_active=True).values_list('permissions', flat=True):
                requested.update(permissions or {})
        forbidden = sorted(code for code, enabled in requested.items() if enabled and not actor_permissions.get(code, False))
        if forbidden:
            raise serializers.ValidationError({'permission_group_ids': f'لا يمكن منح صلاحيات أعلى من صلاحياتك: {", ".join(forbidden)}.'})
        if self.instance:
            current = self.instance.get_effective_permissions()
            if any(enabled and not actor_permissions.get(code, False) for code, enabled in current.items()):
                raise serializers.ValidationError('لا يمكنك تعديل عضوية تملك صلاحيات أعلى منك.')

    @transaction.atomic
    def update(self, instance, validated_data):
        permission_group_ids = validated_data.pop('permission_group_ids', None)
        departments = validated_data.pop('departments', None)
        membership = super().update(instance, validated_data)
        if departments is not None:
            membership.departments.set(departments)
            membership.department = departments[0] if departments else None
            membership.save(update_fields=['department', 'updated_at'])
        if permission_group_ids is not None:
            groups = PermissionGroup.objects.filter(pk__in=permission_group_ids)
            MembershipGroup.objects.filter(membership=membership).delete()
            MembershipGroup.objects.bulk_create([
                MembershipGroup(membership=membership, permission_group=group)
                for group in groups
            ])
        return membership


class MembershipCreateSerializer(serializers.ModelSerializer):
    """Serializer for creating membership with permission groups."""
    
    permission_group_ids = serializers.ListField(
        child=serializers.IntegerField(),
        write_only=True,
        required=False
    )
    department_ids = serializers.PrimaryKeyRelatedField(
        source='departments',
        queryset=Department.all_objects.filter(deleted_at__isnull=True, is_active=True),
        many=True,
        required=False,
    )
    
    class Meta:
        model = Membership
        fields = [
            'user', 'organization', 'department', 'department_ids', 'extra_permissions',
            'is_active', 'is_primary', 'permission_group_ids'
        ]
    
    def validate(self, attrs):
        request = self.context.get('request')
        actor = getattr(request, 'user', None)
        if actor and not actor.is_superuser and not actor.is_ministry_staff:
            organization = attrs.get('organization')
            actor_membership = Membership.objects.filter(
                user=actor, organization=organization, is_active=True, deleted_at__isnull=True,
            ).first()
            if not actor_membership:
                raise serializers.ValidationError('لا توجد عضوية فعّالة للمستخدم المنفّذ في هذه المنشأة.')
            requested = dict(attrs.get('extra_permissions') or {})
            for permissions in PermissionGroup.all_objects.filter(
                pk__in=attrs.get('permission_group_ids', []), deleted_at__isnull=True,
            ).values_list('permissions', flat=True):
                requested.update(permissions or {})
            forbidden = sorted(code for code, enabled in requested.items() if enabled and not actor_membership.get_effective_permissions().get(code, False))
            if forbidden:
                raise serializers.ValidationError({'permission_group_ids': f'لا يمكن منح صلاحيات أعلى من صلاحياتك: {", ".join(forbidden)}.'})
        group_ids = attrs.get('permission_group_ids', [])
        if len(group_ids) != len(set(group_ids)):
            raise serializers.ValidationError({
                'permission_group_ids': 'Permission group IDs must be unique.'
            })
        if group_ids:
            organization = attrs.get('organization')
            groups = PermissionGroup.all_objects.filter(
                pk__in=group_ids,
                deleted_at__isnull=True,
                is_active=True,
            ).filter(
                Q(organization=organization) | Q(organization__isnull=True)
            )
            if groups.count() != len(group_ids):
                raise serializers.ValidationError({
                    'permission_group_ids':
                        'Each permission group must be active and belong to this organization or be global.'
                })
        organization = attrs.get('organization')
        departments = attrs.get('departments', [])
        if any(department.organization_id != organization.id for department in departments):
            raise serializers.ValidationError({'department_ids': 'All departments must belong to the selected organization.'})
        validate_membership_requirements(attrs)
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        permission_group_ids = validated_data.pop('permission_group_ids', [])
        departments = validated_data.pop('departments', [])
        if departments and not validated_data.get('department'):
            validated_data['department'] = departments[0]
        membership = Membership.objects.create(**validated_data)
        membership.departments.set(departments)
        groups = PermissionGroup.all_objects.filter(
            pk__in=permission_group_ids,
            deleted_at__isnull=True,
        )
        MembershipGroup.objects.bulk_create([
            MembershipGroup(membership=membership, permission_group=group)
            for group in groups
        ])
        return membership


class SessionSerializer(serializers.ModelSerializer):
    """Serializer for Session."""
    
    user_email = serializers.CharField(source='user.email', read_only=True)
    active_org_name = serializers.CharField(source='active_org.name', read_only=True)
    is_valid = serializers.BooleanField(read_only=True)
    
    class Meta:
        model = Session
        fields = [
            'id', 'user', 'user_email', 'active_org', 'active_org_name',
            'refresh_token_hash', 'expires_at', 'revoked_at', 'is_valid',
            'created_at'
        ]
        read_only_fields = ['id', 'created_at', 'refresh_token_hash']


class AuditLogSerializer(serializers.ModelSerializer):
    """Serializer for AuditLog (read-only)."""
    
    user_email = serializers.CharField(source='user.email', read_only=True)
    organization_name = serializers.CharField(source='organization.name', read_only=True)
    
    class Meta:
        model = AuditLog
        fields = [
            'id', 'user', 'user_email', 'organization', 'organization_name',
            'action', 'resource', 'resource_id', 'metadata', 'created_at'
        ]
        read_only_fields = fields


class SwitchOrgSerializer(serializers.Serializer):
    """Serializer for organization switching."""
    
    organization_id = serializers.IntegerField(required=False, allow_null=True)


class UserOnboardSerializer(serializers.Serializer):
    """Serializer for unified user onboarding (create user + membership)."""
    
    full_name = serializers.CharField(max_length=255)
    email = serializers.EmailField()
    username = serializers.CharField(max_length=100, required=False, allow_blank=True)
    national_id = serializers.CharField(max_length=50, required=False, allow_blank=True, allow_null=True)
    password = serializers.CharField(write_only=True, min_length=8, required=False, allow_blank=True)
    organization_id = serializers.IntegerField(required=False, allow_null=True)
    ministry_account = serializers.BooleanField(required=False, default=False)
    permission_group_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    department_id = serializers.IntegerField(required=False, allow_null=True)
    department_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1), required=False, default=list,
    )
    extra_permissions = serializers.DictField(child=serializers.BooleanField(), required=False, default=dict)
    professional_license = serializers.DictField(required=False, allow_null=True)
    is_primary = serializers.BooleanField(default=True)
    must_change_password = serializers.BooleanField(default=True)
    link_existing = serializers.BooleanField(default=False)
    
    def validate(self, attrs):
        request = self.context.get('request')
        is_ministry = getattr(request.user, 'is_ministry_staff', False) or getattr(request.user, 'is_superuser', False)
        
        # Check if user is trying to assign to a different organization
        organization_id = attrs.get('organization_id')
        if attrs.get('ministry_account') and not request.user.is_superuser:
            raise serializers.ValidationError({'ministry_account': 'تحديد الصفة الوزارية متاح للمدير الأعلى.'})
        if not is_ministry and organization_id is not None:
            tenant_id = get_current_tenant_id()
            if tenant_id and organization_id != tenant_id:
                raise serializers.ValidationError({
                    'organization_id': 'يمكنك فقط إنشاء مستخدمين في منشأتك النشطة.'
                })
        
        # Ministry staff can create users without organization (for ministry staff)
        if is_ministry and organization_id is None:
            # Allow, this creates a ministry staff user
            pass
        elif organization_id is None:
            raise serializers.ValidationError({
                'organization_id': 'يجب تحديد منشأة للمستخدم.'
            })
        
        national_id = (attrs.get('national_id') or '').strip() or None
        attrs['national_id'] = national_id
        username = (attrs.get('username') or '').strip()
        if username and User.all_objects.filter(username__iexact=username).exists():
            raise serializers.ValidationError({'username': 'اسم المستخدم مستخدم بالفعل.'})
        if national_id and User.all_objects.filter(national_id=national_id).exists() and not attrs.get('link_existing'):
            raise serializers.ValidationError({'national_id': 'الرقم الوطني مستخدم بالفعل.'})

        department_ids = list(dict.fromkeys(attrs.get('department_ids') or []))
        if attrs.get('department_id') and attrs['department_id'] not in department_ids:
            department_ids.insert(0, attrs['department_id'])
        attrs['department_ids'] = department_ids
        if organization_id and department_ids:
            valid_department_count = Department.all_objects.filter(
                id__in=department_ids,
                organization_id=organization_id,
                is_active=True,
                deleted_at__isnull=True,
            ).count()
            if valid_department_count != len(department_ids):
                raise serializers.ValidationError({'department_ids': 'يجب أن تتبع جميع الأقسام للمنشأة المحددة.'})

        group_ids = attrs.get('permission_group_ids', [])
        if organization_id is None and group_ids:
            raise serializers.ValidationError({'permission_group_ids': 'صلاحيات الوزارة تُمنح عبر نطاقات المحافظات دون عضوية منشأة.'})
        if organization_id and group_ids:
            valid_group_count = PermissionGroup.all_objects.filter(
                pk__in=group_ids, deleted_at__isnull=True, is_active=True,
            ).filter(Q(organization_id=organization_id) | Q(organization__isnull=True)).count()
            if valid_group_count != len(set(group_ids)):
                raise serializers.ValidationError({'permission_group_ids': 'توجد مجموعة صلاحيات غير صالحة لهذه المنشأة.'})
        validate_membership_requirements(attrs)

        # Check if user exists
        email = attrs.get('email')
        existing_user = User.all_objects.filter(
            Q(email__iexact=email) | Q(username__iexact=username) | (Q(national_id=national_id) if national_id else Q(pk__isnull=True))
        ).first()
        if existing_user and not attrs.get('link_existing'):
            raise serializers.ValidationError({
                'email': 'هذا البريد الإلكتروني مسجل مسبقاً. استخدم خيار "ربط مستخدم موجود" أو مرر link_existing=true.'
            })
        
        return attrs
    
    @transaction.atomic
    def create(self, validated_data):
        request = self.context.get('request')
        is_ministry = getattr(request.user, 'is_ministry_staff', False) or getattr(request.user, 'is_superuser', False)
        
        email = validated_data['email']
        full_name = validated_data['full_name']
        password = validated_data.get('password')
        organization_id = validated_data.get('organization_id')
        permission_group_ids = validated_data.get('permission_group_ids', [])
        department_ids = validated_data.get('department_ids', [])
        department_id = department_ids[0] if department_ids else validated_data.get('department_id')
        extra_permissions = validated_data.get('extra_permissions', {})
        national_id = validated_data.get('national_id')
        is_primary = validated_data.get('is_primary', True)
        must_change_password = validated_data.get('must_change_password', True)
        link_existing = validated_data.get('link_existing', False)
        
        # Generate username from email
        base_username = validated_data.get('username') or email.split('@')[0]
        username = base_username
        counter = 1
        while User.objects.filter(username=username).exists():
            username = f"{base_username}{counter}"
            counter += 1
        
        # Generate temporary password if not provided
        temp_password = None
        if not password:
            temp_password = ''.join(secrets.choice(string.ascii_letters + string.digits + '!@#$%') for _ in range(12))
            password = temp_password
        
        # Check if user exists (for linking)
        existing_user = User.all_objects.filter(
            Q(email__iexact=email)
            | Q(username__iexact=validated_data.get('username', ''))
            | (Q(national_id=national_id) if national_id else Q(pk__isnull=True))
        ).first()
        if existing_user and link_existing:
            user = existing_user
            if user.deleted_at is not None:
                raise serializers.ValidationError({'email': 'لا يمكن ربط حساب محذوف ناعماً قبل استعادته.'})
        else:
            # Create new user
            user = User.objects.create(
                username=username,
                email=email,
                full_name=full_name,
                national_id=national_id,
                is_ministry_staff=bool(validated_data.get('ministry_account') or (organization_id is None and is_ministry)),
                organization_id=organization_id,
                default_department_id=department_id,
                is_active=True,
            )
            user.set_password(password)
            user.must_change_password = must_change_password
            user.save(update_fields=['password', 'must_change_password'])
        
        # Create membership if organization specified
        membership = None
        if organization_id:
            organization = Organization.objects.filter(id=organization_id).first()
            if not organization:
                raise Exception(f"Organization not found with ID: {organization_id}")
            
            # Check for existing active membership
            existing_membership = Membership.objects.filter(
                user=user,
                organization_id=organization_id,
                is_active=True,
                deleted_at__isnull=True,
            ).first()
            
            if existing_membership:
                membership = existing_membership
                membership.department_id = department_id
                membership.extra_permissions = extra_permissions
                membership.is_active = True
                membership.deleted_at = None
                membership.save(update_fields=['department', 'extra_permissions', 'is_active', 'deleted_at', 'updated_at'])
                # Update permission groups if provided
                if permission_group_ids:
                    groups = PermissionGroup.all_objects.filter(
                        pk__in=permission_group_ids,
                        deleted_at__isnull=True,
                    ).filter(
                        Q(organization=organization) | Q(organization__isnull=True)
                    )
                    MembershipGroup.objects.filter(membership=membership).delete()
                    MembershipGroup.objects.bulk_create([
                        MembershipGroup(membership=membership, permission_group=group)
                        for group in groups
                    ])
            else:
                membership = Membership.objects.create(
                    user=user,
                    organization=organization,
                    department_id=department_id,
                    is_active=True,
                    is_primary=is_primary,
                    extra_permissions=extra_permissions,
                )
                if permission_group_ids:
                    groups = PermissionGroup.all_objects.filter(
                        pk__in=permission_group_ids,
                        deleted_at__isnull=True,
                    ).filter(
                        Q(organization=organization) | Q(organization__isnull=True)
                    )
                    MembershipGroup.objects.bulk_create([
                        MembershipGroup(membership=membership, permission_group=group)
                        for group in groups
                    ])
            membership.departments.set(Department.all_objects.filter(id__in=department_ids))

            if department_id and user.default_department_id is None:
                user.default_department_id = department_id
                user.save(update_fields=['default_department', 'updated_at'])

        license_data = validated_data.get('professional_license')
        professional_license = None
        if license_data:
            professional_license = ProfessionalLicense.objects.create(
                user=user,
                organization_id=organization_id,
                department_id=department_id,
                **license_data,
            )
        
        # Audit log for user
        AuditLog.objects.create(
            user=request.user,
            organization_id=organization_id,
            action='CREATE',
            resource='user',
            resource_id=str(user.pk),
            metadata={
                'email': user.email,
                'full_name': user.full_name,
                'is_ministry_staff': user.is_ministry_staff,
                'temp_password_generated': temp_password is not None,
                'linked_existing': existing_user is not None,
            },
        )
        
        # Audit log for membership
        if membership:
            AuditLog.objects.create(
                user=request.user,
                organization_id=organization_id,
                action='CREATE',
                resource='membership',
                resource_id=str(membership.pk),
                metadata={'is_primary': is_primary, 'department_id': str(department_id) if department_id else None},
            )
        if professional_license:
            AuditLog.objects.create(
                user=request.user, organization_id=organization_id, action='CREATE',
                resource='professional_license', resource_id=str(professional_license.pk),
                metadata={'license_number': professional_license.license_number},
            )
        
        # Return user with temp password if generated
        result = {
            'user': UserSerializer(user, context=self.context).data,
            'membership': MembershipSerializer(membership, context=self.context).data if membership else None,
            'temp_password': temp_password,
        }
        
        return result


class UserLookupSerializer(serializers.ModelSerializer):
    """Minimal safe identity payload used before linking a membership."""

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'full_name', 'national_id', 'is_active', 'deleted_at']
        read_only_fields = fields


class UserStatusSerializer(serializers.ModelSerializer):
    """Serializer for updating user status (admin only)."""
    
    class Meta:
        model = User
        fields = ['full_name', 'email', 'is_active', 'default_department', 'national_id', 'deleted_at']

    def validate_national_id(self, value):
        value = (value or '').strip() or None
        if value and User.all_objects.filter(national_id=value).exclude(pk=self.instance.pk).exists():
            raise serializers.ValidationError('الرقم الوطني مستخدم بالفعل.')
        return value

    def update(self, instance, validated_data):
        if validated_data.get('deleted_at') is not None:
            validated_data['is_active'] = False
        return super().update(instance, validated_data)
    
    def validate_email(self, value):
        if User.objects.filter(email=value).exclude(pk=self.instance.pk).exists():
            raise serializers.ValidationError('هذا البريد الإلكتروني مستخدم بالفعل.')
        return value


class AdminPasswordResetSerializer(serializers.Serializer):
    """Serializer for admin password reset."""
    
    new_password = serializers.CharField(write_only=True, min_length=8, required=False, allow_blank=True)
    must_change_password = serializers.BooleanField(default=True)

    def validate_new_password(self, value):
        if value:
            try:
                validate_password(value, user=self.instance)
            except DjangoValidationError as error:
                raise serializers.ValidationError(error.messages)
        return value
    
    @transaction.atomic
    def save(self, **kwargs):
        user = self.instance
        new_password = self.validated_data.get('new_password')
        must_change_password = self.validated_data.get('must_change_password', True)
        
        # Generate temporary password if not provided
        temp_password = None
        if not new_password:
            temp_password = ''.join(secrets.choice(string.ascii_letters + string.digits + '!@#$%') for _ in range(12))
            new_password = temp_password
        
        user.set_password(new_password)
        user.must_change_password = must_change_password
        user.save(update_fields=['password', 'must_change_password', 'updated_at'])
        
        # Audit log
        request = self.context.get('request')
        AuditLog.objects.create(
            user=request.user,
            organization_id=get_current_tenant_id() or user.organization_id,
            action='UPDATE',
            resource='user',
            resource_id=str(user.pk),
            metadata={'action': 'admin_password_reset', 'temp_password_generated': temp_password is not None},
        )
        
        return {
            'detail': 'تم إعادة تعيين كلمة المرور بنجاح.',
            'temp_password': temp_password,
        }


class PermissionCatalogSerializer(serializers.Serializer):
    """Serializer for permission catalog endpoint."""
    
    code = serializers.CharField()
    label_ar = serializers.CharField()
    label_en = serializers.CharField()
    module = serializers.CharField()
    is_preset = serializers.BooleanField()
    preset_groups = serializers.ListField(child=serializers.CharField())
    requires = serializers.ListField(child=serializers.CharField())
