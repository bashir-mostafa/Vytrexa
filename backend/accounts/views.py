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
    SessionSerializer, AuditLogSerializer, SwitchOrgSerializer
)
from accounts.permissions import IsModuleEnabled, HasOrgPermission
from core.models import Organization, Department
from core.context import get_current_tenant_id, get_is_ministry_staff, set_current_tenant_id
import hashlib
import secrets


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
    
    # Get the membership for this org
    membership = user.memberships.filter(
        organization_id=new_org_id,
        is_active=True,
        deleted_at__isnull=True,
    ).select_related('organization').first()
    
    if not membership:
        return Response(
            {'error': 'User is not a member of this organization'},
            status=status.HTTP_403_FORBIDDEN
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

