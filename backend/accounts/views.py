from rest_framework import viewsets, status, generics
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from django.db import transaction
from django.db.models import Prefetch, Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied
from accounts.models import User, ProfessionalLicense, PermissionGroup, Membership, MembershipGroup, Session, AuditLog
from accounts.serializers import (
    UserSerializer, UserCreateSerializer, UserLoginSerializer,
    TokenObtainPairSerializer, RefreshTokenSerializer, MeSerializer,
    ChangePasswordSerializer,
    add_auth_context_claims, ProfessionalLicenseSerializer,
    PermissionGroupSerializer, MembershipSerializer, MembershipCreateSerializer,
    SessionSerializer, AuditLogSerializer, SwitchOrgSerializer,
    UserOnboardSerializer, UserLookupSerializer, PermissionCatalogSerializer,
    AdminPasswordResetSerializer
)
from accounts.permissions import IsModuleEnabled, HasOrgPermission
from core.models import Organization, Department
from core.context import get_current_tenant_id, get_is_ministry_staff, set_current_tenant_id
import hashlib
import secrets
import string


class CustomTokenObtainPairView(TokenObtainPairView):
    """Authenticate users, issue tenant-aware JWTs, and audit successful logins."""

    serializer_class = TokenObtainPairSerializer
    
    def post(self, request, *args, **kwargs):
        serializer = UserLoginSerializer(data=request.data, context={'request': request})
        serializer.is_valid(raise_exception=True)
        user = serializer.validated_data['user']
        set_current_tenant_id(user.organization_id)
        refresh = TokenObtainPairSerializer.get_token(user)
        access = refresh.access_token

        with transaction.atomic():
            AuditLog.objects.create(
                user=user,
                organization_id=refresh.get('org_id'),
                action='LOGIN',
                resource='auth',
                metadata={'email': user.email},
            )

        return Response({
            'access': str(access),
            'refresh': str(refresh),
            'user': UserSerializer(user).data
        })


class CustomTokenRefreshView(TokenRefreshView):
    """Refresh JWTs using SimpleJWT's rotation and validation behavior."""

    serializer_class = RefreshTokenSerializer


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def me_view(request):
    """Get current user info with active organization context."""
    tenant_id = get_current_tenant_id()
    serializer = MeSerializer(
        request.user,
        context={
            'request': request,
            'active_organization_id': tenant_id,
            'is_ministry_staff': get_is_ministry_staff(),
        },
    )
    return Response(serializer.data)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def change_password_view(request):
    serializer = ChangePasswordSerializer(
        data=request.data,
        context={'request': request},
    )
    serializer.is_valid(raise_exception=True)
    with transaction.atomic():
        user = serializer.save()
        AuditLog.objects.create(
            user=user,
            organization_id=get_current_tenant_id() or user.organization_id,
            action='UPDATE',
            resource='auth',
            resource_id=str(user.pk),
            metadata={'action': 'change_password'},
        )
    return Response({'detail': 'تم تغيير كلمة المرور بنجاح.'})


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def switch_org_view(request):
    """
    Switch active organization context.
    Returns new JWT with updated org_id claim.
    Superusers and ministry staff can switch to any active organization.
    """
    serializer = SwitchOrgSerializer(data=request.data, context={'request': request})
    serializer.is_valid(raise_exception=True)
    
    new_org_id = serializer.validated_data['organization_id']
    user = request.user
    set_current_tenant_id(new_org_id)

    organization = Organization.objects.filter(
        id=new_org_id,
        is_active=True,
        deleted_at__isnull=True,
    ).first()
    if not organization:
        return Response(
            {'error': 'Organization not found or inactive'},
            status=status.HTTP_400_BAD_REQUEST
        )
    
    # Superusers and ministry staff can switch to any active organization
    is_ministry_or_super = user.is_superuser or getattr(user, 'is_ministry_staff', False)
    
    # Get the membership for this org
    membership = user.memberships.filter(
        organization_id=new_org_id,
        is_active=True,
        deleted_at__isnull=True,
    ).select_related('organization').first()
    
    if not membership and not is_ministry_or_super:
        return Response(
            {'error': 'User is not a member of this organization'},
            status=status.HTTP_403_FORBIDDEN
        )
    
    # For ministry/super users without membership, create a temporary membership-like object
    # or use the organization directly for claims
    if not membership and is_ministry_or_super:
        # Create a pseudo-membership for token claims
        from types import SimpleNamespace
        membership = SimpleNamespace(
            id=None,
            organization=organization,
            permission_groups=[],
            extra_permissions={},
            is_active=True,
            is_primary=False,
            get_effective_permissions=lambda: {},
        )
    
    refresh = RefreshToken.for_user(user)
    add_auth_context_claims(
        refresh,
        user,
        membership,
        organization_id=new_org_id,
    )
    access = refresh.access_token

    with transaction.atomic():
        AuditLog.objects.create(
            user=user,
            organization_id=new_org_id,
            action='UPDATE',
            resource='auth',
            resource_id=str(user.id),
            metadata={'action': 'switch_org', 'new_org_id': new_org_id},
        )

        active_session = user.sessions.filter(revoked_at__isnull=True).first()
        if active_session:
            active_session.active_org_id = new_org_id
            active_session.save(update_fields=['active_org'])

    return Response({
        'access': str(access),
        'refresh': str(refresh),
        'active_organization': {
            'id': new_org_id,
            'name': organization.name
        }
    })


class UserViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for User model (read-only for listing)."""
    
    queryset = User.objects.all()
    serializer_class = UserSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    required_permission = 'users.view'
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return User.all_objects.all()
        
        if tenant_id:
            return User.objects.filter(organization_id=tenant_id)
        return User.objects.none()


class ProfessionalLicenseViewSet(viewsets.ModelViewSet):
    """ViewSet for ProfessionalLicense."""
    
    queryset = ProfessionalLicense.objects.all()
    serializer_class = ProfessionalLicenseSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission, IsModuleEnabled]
    required_module = 'professional_licenses'
    required_permission = 'licenses.manage'
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return ProfessionalLicense.objects.all()
        
        if tenant_id:
            return ProfessionalLicense.objects.filter(user__organization_id=tenant_id)
        return ProfessionalLicense.objects.none()


class PermissionGroupViewSet(viewsets.ModelViewSet):
    """ViewSet for PermissionGroup."""
    
    queryset = PermissionGroup.objects.all()
    serializer_class = PermissionGroupSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    required_permission = 'permissions.manage'
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return PermissionGroup.all_objects.filter(
                deleted_at__isnull=True,
            ).select_related('organization')
        
        if tenant_id:
            return PermissionGroup.all_objects.filter(
                Q(organization_id=tenant_id) | Q(organization__isnull=True),
                deleted_at__isnull=True,
            ).select_related('organization')
        return PermissionGroup.objects.none()

    def audit_group(self, action, group):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=group.organization_id or get_current_tenant_id(),
            action=action,
            resource='permission_group',
            resource_id=str(group.pk),
            metadata={'name': group.name, 'is_system': group.is_system},
        )

    @transaction.atomic
    def perform_create(self, serializer):
        # Allow ministry/superusers to specify organization (or None for global)
        if get_is_ministry_staff() or self.request.user.is_superuser:
            group = serializer.save(is_system=False)
        else:
            tenant_id = get_current_tenant_id()
            if tenant_id is None:
                raise PermissionDenied('An active organization is required.')
            group = serializer.save(organization_id=tenant_id, is_system=False)
        self.audit_group('CREATE', group)

    @transaction.atomic
    def perform_update(self, serializer):
        if serializer.instance.is_system:
            raise PermissionDenied('System permission presets cannot be modified.')
        group = serializer.save()
        self.audit_group('UPDATE', group)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.is_system:
            raise PermissionDenied('System permission presets cannot be deleted.')
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit_group('DELETE', instance)


class MembershipViewSet(viewsets.ModelViewSet):
    """ViewSet for Membership."""
    
    queryset = Membership.objects.all()
    serializer_class = MembershipSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    required_permission = 'memberships.manage'
    
    def get_serializer_class(self):
        if self.action == 'create':
            return MembershipCreateSerializer
        return MembershipSerializer
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return self._active_queryset()
        
        if tenant_id:
            return self._active_queryset().filter(organization_id=tenant_id)
        return Membership.objects.none()

    @staticmethod
    def _active_queryset():
        return Membership.objects.filter(
            deleted_at__isnull=True,
        ).select_related(
            'user',
            'organization',
        ).prefetch_related(
            Prefetch(
                'membership_groups',
                queryset=MembershipGroup.objects.select_related(
                    'permission_group',
                ).filter(permission_group__deleted_at__isnull=True),
            ),
        )

    def audit_membership(self, action, membership):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=membership.organization_id,
            action=action,
            resource='membership',
            resource_id=str(membership.pk),
            metadata={'is_active': membership.is_active},
        )

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = get_current_tenant_id()
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')
        if serializer.validated_data['organization'].pk != tenant_id:
            raise PermissionDenied('Memberships can only be created for the active organization.')
        membership = serializer.save(organization_id=tenant_id)
        self.audit_membership('CREATE', membership)

    @transaction.atomic
    def perform_update(self, serializer):
        membership = serializer.save()
        self.audit_membership('UPDATE', membership)

    @transaction.atomic
    def perform_destroy(self, instance):
        instance.is_active = False
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['is_active', 'deleted_at', 'updated_at'])
        self.audit_membership('DELETE', instance)
    
    @action(detail=True, methods=['post'])
    def set_primary(self, request, pk=None):
        """Set this membership as primary for the user."""
        membership = self.get_object()
        
        # Unset other primary memberships for this user
        Membership.objects.filter(
            user=membership.user,
            is_primary=True
        ).update(is_primary=False)
        
        membership.is_primary = True
        membership.save(update_fields=['is_primary', 'updated_at'])
        self.audit_membership('UPDATE', membership)
        return Response({'status': 'ok'})


class SessionViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for Session (read-only)."""
    
    queryset = Session.objects.all()
    serializer_class = SessionSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    required_permission = 'sessions.view'
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        user = self.request.user
        
        if get_is_ministry_staff() or user.is_ministry_staff or user.is_superuser:
            return Session.objects.all()
        
        # Users can only see their own sessions
        return Session.objects.filter(user=user)
    
    @action(detail=True, methods=['post'])
    def revoke(self, request, pk=None):
        """Revoke a session."""
        session = self.get_object()
        session.revoked_at = timezone.now()
        session.save(update_fields=['revoked_at'])
        return Response({'status': 'revoked'})


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    """ViewSet for AuditLog (read-only, append-only at DB level)."""
    
    queryset = AuditLog.objects.all()
    serializer_class = AuditLogSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    required_permission = 'audit.view'
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return AuditLog.objects.all()
        
        if tenant_id:
            return AuditLog.objects.filter(organization_id=tenant_id)
        return AuditLog.objects.none()


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_onboard_view(request):
    """
    Unified user onboarding endpoint.
    Creates a new user + membership in one transaction, or links an existing user.
    Requires 'users.manage' permission for facility admins, or ministry staff.
    """
    is_ministry = get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser
    
    # Check permission
    if not is_ministry:
        # For facility admins, check org permission
        from accounts.permissions import HasOrgPermission
        perm_check = HasOrgPermission()
        perm_check.required_permission = 'users.manage'
        if not perm_check.has_permission(request, None):
            return Response(
                {'error': 'ليس لديك صلاحية لإدارة المستخدمين.'},
                status=status.HTTP_403_FORBIDDEN
            )
    
    serializer = UserOnboardSerializer(data=request.data, context={'request': request})
    serializer.is_valid(raise_exception=True)
    result = serializer.save()
    
    return Response(result, status=status.HTTP_201_CREATED)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def user_reset_password_view(request, user_id):
    """
    Admin password reset for a user.
    Requires 'users.manage' permission.
    """
    is_ministry = get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser
    
    try:
        user = User.all_objects.get(pk=user_id)
    except User.DoesNotExist:
        return Response(
            {'error': 'المستخدم غير موجود.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    # Check tenant isolation
    tenant_id = get_current_tenant_id()
    if not is_ministry:
        if user.organization_id != tenant_id:
            return Response(
                {'error': 'ليس لديك صلاحية للوصول لهذا المستخدم.'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Check permission
        from accounts.permissions import HasOrgPermission
        perm_check = HasOrgPermission()
        perm_check.required_permission = 'users.manage'
        if not perm_check.has_permission(request, None):
            return Response(
                {'error': 'ليس لديك صلاحية لإدارة المستخدمين.'},
                status=status.HTTP_403_FORBIDDEN
            )
    
    serializer = AdminPasswordResetSerializer(instance=user, data=request.data, context={'request': request})
    serializer.is_valid(raise_exception=True)
    result = serializer.save()
    
    return Response(result)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def user_lookup_view(request):
    """
    Secure user lookup by email or national ID.
    Returns minimal user info for linking memberships.
    Requires 'users.view' permission.
    """
    is_ministry = get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser
    
    # Check permission
    if not is_ministry:
        from accounts.permissions import HasOrgPermission
        perm_check = HasOrgPermission()
        perm_check.required_permission = 'users.view'
        if not perm_check.has_permission(request, None):
            return Response(
                {'error': 'ليس لديك صلاحية لعرض المستخدمين.'},
                status=status.HTTP_403_FORBIDDEN
            )
    
    query = request.query_params.get('query', '').strip()
    if not query:
        return Response(
            {'error': 'معامل البحث مطلوب.'},
            status=status.HTTP_400_BAD_REQUEST
        )
    
    # Exact match on email or national_id
    users = User.all_objects.filter(
        Q(email__iexact=query) | Q(national_id=query)
    )
    
    if not is_ministry:
        tenant_id = get_current_tenant_id()
        if tenant_id:
            users = users.filter(organization_id=tenant_id)
    
    users = users[:10]  # Limit results
    
    serializer = UserLookupSerializer(users, many=True, context={'request': request})
    return Response(serializer.data)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def permission_catalog_view(request):
    """
    Returns the full permission catalog with labels and preset groups.
    Available to all authenticated users for UI building.
    """
    from accounts.permission_presets import SYSTEM_PERMISSION_CODES, PRESET_GROUPS
    
    catalog = []
    for perm in SYSTEM_PERMISSION_CODES:
        code = perm['code']
        # Find which preset groups contain this permission
        preset_groups = []
        for preset_name, preset_data in PRESET_GROUPS.items():
            if code in preset_data.get('permissions', []):
                preset_groups.append(preset_name)
        
        catalog.append({
            'code': code,
            'label_ar': perm.get('label_ar', code),
            'label_en': perm.get('label_en', code),
            'module': perm.get('module', ''),
            'is_preset': True,
            'preset_groups': preset_groups,
        })
    
    serializer = PermissionCatalogSerializer(catalog, many=True)
    return Response(serializer.data)


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
def user_status_view(request, user_id):
    """
    Update user status (full_name, email, is_active, default_department).
    Requires 'users.manage' permission.
    """
    is_ministry = get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser
    
    try:
        user = User.all_objects.get(pk=user_id)
    except User.DoesNotExist:
        return Response(
            {'error': 'المستخدم غير موجود.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    # Check tenant isolation
    tenant_id = get_current_tenant_id()
    if not is_ministry:
        if user.organization_id != tenant_id:
            return Response(
                {'error': 'ليس لديك صلاحية للوصول لهذا المستخدم.'},
                status=status.HTTP_403_FORBIDDEN
            )
        
        # Check permission
        from accounts.permissions import HasOrgPermission
        perm_check = HasOrgPermission()
        perm_check.required_permission = 'users.manage'
        if not perm_check.has_permission(request, None):
            return Response(
                {'error': 'ليس لديك صلاحية لإدارة المستخدمين.'},
                status=status.HTTP_403_FORBIDDEN
            )
    
    serializer = UserStatusSerializer(instance=user, data=request.data, partial=True, context={'request': request})
    serializer.is_valid(raise_exception=True)
    user = serializer.save()
    
    # Audit log
    AuditLog.objects.create(
        user=request.user,
        organization_id=tenant_id or user.organization_id,
        action='UPDATE',
        resource='user',
        resource_id=str(user.pk),
        metadata={'fields_updated': list(request.data.keys())},
    )
    
    return Response(UserSerializer(user, context={'request': request}).data)

