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


class UserSerializer(serializers.ModelSerializer):
    """Serializer for User model."""
    
    organization_name = serializers.CharField(source='organization.name', read_only=True)
    default_department_name = serializers.CharField(source='default_department.name', read_only=True)
    memberships = serializers.SerializerMethodField()
    
    class Meta:
        model = User
        fields = [
            'id', 'username', 'email', 'full_name', 'is_ministry_staff',
            'is_active', 'organization', 'organization_name',
            'default_department', 'default_department_name',
            'memberships', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at', 'memberships']
    
    def get_memberships(self, obj):
        active_memberships = obj.memberships.filter(is_active=True, deleted_at__isnull=True)
        return MembershipSerializer(active_memberships, many=True, context=self.context).data


class UserCreateSerializer(serializers.ModelSerializer):
    """Serializer for creating users."""
    
    password = serializers.CharField(write_only=True, min_length=8)
    
    class Meta:
        model = User
        fields = [
            'username', 'email', 'full_name', 'password',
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
        user.save(update_fields=['password', 'updated_at'])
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
    return memberships.first()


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
    membership_id = serializers.SerializerMethodField()
    roles = serializers.SerializerMethodField()
    permissions = serializers.SerializerMethodField()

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
        return bool(
            self.context.get('is_ministry_staff', False)
            or obj.is_ministry_staff
        )

    def get_membership_id(self, obj):
        membership = self._active_membership(obj)
        return membership.id if membership else None

    def get_roles(self, obj):
        membership = self._active_membership(obj)
        if not membership:
            return []
        return list(membership.membership_groups.values_list('permission_group__name', flat=True))

    def get_permissions(self, obj):
        membership = self._active_membership(obj)
        return membership.get_effective_permissions() if membership else {}


class ProfessionalLicenseSerializer(serializers.ModelSerializer):
    """Serializer for ProfessionalLicense."""
    
    user_name = serializers.CharField(source='user.full_name', read_only=True)
    
    class Meta:
        model = ProfessionalLicense
        fields = [
            'id', 'user', 'user_name', 'license_number', 'specialty',
            'status', 'expires_at', 'issuing_authority',
            'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'created_at', 'updated_at']


class PermissionGroupSerializer(serializers.ModelSerializer):
    """Serializer for PermissionGroup."""
    
    organization_name = serializers.CharField(
        source='organization.name',
        read_only=True,
        allow_null=True,
        default=None,
    )
    
    class Meta:
        model = PermissionGroup
        fields = [
            'id', 'organization', 'organization_name', 'name', 'permissions',
            'is_system', 'deleted_at', 'created_at', 'updated_at'
        ]
        read_only_fields = [
            'id', 'is_system', 'deleted_at', 'created_at', 'updated_at'
        ]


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
    permission_groups = MembershipGroupSerializer(source='membership_groups', many=True, read_only=True)
    effective_permissions = serializers.SerializerMethodField()
    permission_group_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        write_only=True,
        required=False,
    )
    
    class Meta:
        model = Membership
        fields = [
            'id', 'user', 'user_email', 'user_name', 'organization',
            'organization_name', 'extra_permissions', 'is_active',
            'is_primary', 'permission_groups', 'effective_permissions',
            'permission_group_ids', 'deleted_at', 'created_at', 'updated_at'
        ]
        read_only_fields = ['id', 'user', 'organization', 'created_at', 'updated_at']
    
    def get_effective_permissions(self, obj):
        return obj.get_effective_permissions()

    def validate_permission_group_ids(self, values):
        if len(values) != len(set(values)):
            raise serializers.ValidationError('Permission group IDs must be unique.')
        organization_id = self.instance.organization_id if self.instance else None
        groups = PermissionGroup.objects.filter(
            pk__in=values,
            deleted_at__isnull=True,
        )
        if organization_id is not None:
            groups = groups.filter(
                Q(organization_id=organization_id) | Q(organization__isnull=True)
            )
        if groups.count() != len(values):
            raise serializers.ValidationError(
                'Each permission group must be active and belong to this organization or be global.'
            )
        return values

    @transaction.atomic
    def update(self, instance, validated_data):
        permission_group_ids = validated_data.pop('permission_group_ids', None)
        membership = super().update(instance, validated_data)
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
    
    class Meta:
        model = Membership
        fields = [
            'user', 'organization', 'extra_permissions',
            'is_active', 'is_primary', 'permission_group_ids'
        ]
    
    def validate(self, attrs):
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
            ).filter(
                Q(organization=organization) | Q(organization__isnull=True)
            )
            if groups.count() != len(group_ids):
                raise serializers.ValidationError({
                    'permission_group_ids':
                        'Each permission group must be active and belong to this organization or be global.'
                })
        return attrs

    @transaction.atomic
    def create(self, validated_data):
        permission_group_ids = validated_data.pop('permission_group_ids', [])
        membership = Membership.objects.create(**validated_data)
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
    
    organization_id = serializers.IntegerField()


class UserOnboardSerializer(serializers.Serializer):
    """Serializer for unified user onboarding (create user + membership)."""
    
    full_name = serializers.CharField(max_length=255)
    email = serializers.EmailField()
    password = serializers.CharField(write_only=True, min_length=8, required=False, allow_blank=True)
    organization_id = serializers.IntegerField(required=False, allow_null=True)
    permission_group_ids = serializers.ListField(
        child=serializers.IntegerField(min_value=1),
        required=False,
        default=list,
    )
    department_id = serializers.IntegerField(required=False, allow_null=True)
    is_primary = serializers.BooleanField(default=True)
    must_change_password = serializers.BooleanField(default=True)
    link_existing = serializers.BooleanField(default=False)
    
    def validate(self, attrs):
        request = self.context.get('request')
        is_ministry = getattr(request.user, 'is_ministry_staff', False) or getattr(request.user, 'is_superuser', False)
        
        # Check if user is trying to assign to a different organization
        organization_id = attrs.get('organization_id')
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
        
        # Check if email exists
        email = attrs.get('email')
        existing_user = User.objects.filter(email=email).first()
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
        department_id = validated_data.get('department_id')
        is_primary = validated_data.get('is_primary', True)
        must_change_password = validated_data.get('must_change_password', True)
        link_existing = validated_data.get('link_existing', False)
        
        # Generate username from email
        base_username = email.split('@')[0]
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
        existing_user = User.objects.filter(email=email).first()
        if existing_user and link_existing:
            user = existing_user
        else:
            # Create new user
            user = User.objects.create(
                username=username,
                email=email,
                full_name=full_name,
                is_ministry_staff=bool(organization_id is None and is_ministry),
                organization_id=organization_id,
                default_department_id=department_id,
                is_active=True,
            )
            user.set_password(password)
            user.save(update_fields=['password'])
        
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
                    is_active=True,
                    is_primary=is_primary,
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
        
        # Audit log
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
            },
        )
        
        if membership:
            AuditLog.objects.create(
                user=request.user,
                organization_id=organization_id,
                action='CREATE',
                resource='membership',
                resource_id=str(membership.pk),
                metadata={'is_primary': is_primary},
            )
        
        # Return user with temp password if generated
        result = {
            'user': UserSerializer(user, context=self.context).data,
            'membership': MembershipSerializer(membership, context=self.context).data if membership else None,
            'temp_password': temp_password,
        }
        
        return result


class UserLookupSerializer(serializers.Serializer):
    """Serializer for user lookup by email or national ID."""
    
    query = serializers.CharField(max_length=255)
    
    def validate_query(self, value):
        # Exact match only
        return value.strip()


class UserStatusSerializer(serializers.ModelSerializer):
    """Serializer for updating user status (admin only)."""
    
    class Meta:
        model = User
        fields = ['full_name', 'email', 'is_active', 'default_department']
    
    def validate_email(self, value):
        if User.objects.filter(email=value).exclude(pk=self.instance.pk).exists():
            raise serializers.ValidationError('هذا البريد الإلكتروني مستخدم بالفعل.')
        return value


class AdminPasswordResetSerializer(serializers.Serializer):
    """Serializer for admin password reset."""
    
    new_password = serializers.CharField(write_only=True, min_length=8, required=False, allow_blank=True)
    must_change_password = serializers.BooleanField(default=True)
    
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