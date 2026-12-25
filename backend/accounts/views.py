from rest_framework import viewsets, status, generics
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from config.pagination import TablePagination
from rest_framework_simplejwt.tokens import RefreshToken
from rest_framework_simplejwt.views import TokenObtainPairView, TokenRefreshView
from django.db import transaction
from django.shortcuts import get_object_or_404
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
    UserOnboardSerializer, UserLookupSerializer, UserStatusSerializer, PermissionCatalogSerializer,
    AdminPasswordResetSerializer
)
from accounts.permissions import IsModuleEnabled, HasOrgPermission
from core.models import Organization, Department
from core.audit_changes import snapshot_fields, changed_fields
from core.context import get_current_tenant_id, get_is_ministry_staff, set_current_tenant_id, set_current_user_id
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
        # Membership discovery during login must use the authenticated identity.
        set_current_user_id(user.pk)
        membership = None
        active_organization_id = user.organization_id
        if not user.is_ministry_staff:
            membership = user.memberships.filter(is_active=True, deleted_at__isnull=True, is_primary=True).first() or user.memberships.filter(is_active=True, deleted_at__isnull=True).first()
            active_organization_id = membership.organization_id if membership else user.organization_id
        set_current_tenant_id(active_organization_id)
        refresh = TokenObtainPairSerializer.get_token(user)
        if active_organization_id is not None and not user.is_ministry_staff:
            refresh['org_id'] = active_organization_id
            refresh['membership_id'] = membership.pk if membership else None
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
            'user': UserSerializer(user).data,
            'active_organization_id': active_organization_id,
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
            'facility_workspace': bool(request.auth and request.auth.get('workspace') == 'facility'),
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
    is_ministry_or_super = user.is_superuser or getattr(user, 'is_ministry_staff', False) or getattr(user, '_ministry_role', False)
    if new_org_id is None:
        if not is_ministry_or_super:
            return Response({'error': 'A ministry or superuser account is required for national context.'}, status=status.HTTP_403_FORBIDDEN)
        set_current_tenant_id(None)
        refresh = RefreshToken.for_user(user)
        add_auth_context_claims(refresh, user, None, organization_id=None)
        refresh['org_id'] = None
        refresh['membership_id'] = None
        refresh['workspace'] = 'ministry'
        access = refresh.access_token
        return Response({'access': str(access), 'refresh': str(refresh), 'active_organization': None, 'workspace': 'ministry'})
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
    if (user.is_ministry_staff or getattr(user, '_ministry_role', False)) and not user.is_superuser and not request.data.get('facility_workspace'):
        from accounts.governorate_access import allowed_governorates
        allowed = allowed_governorates(user, 'facilities.view')
        if organization.governorate not in allowed:
            return Response({'error': 'لا تملك صلاحية هذه المحافظة.'}, status=status.HTTP_403_FORBIDDEN)
    
    # Superusers and ministry staff can switch to any active organization
    # Get the membership for this org
    membership = user.memberships.filter(
        organization_id=new_org_id,
        is_active=True,
        deleted_at__isnull=True,
    ).select_related('organization').first()
    if is_ministry_or_super and not user.is_superuser and not membership:
        raise PermissionDenied('لا توجد عضوية نشطة في المنشأة المحددة.')
    if request.data.get('facility_workspace') and is_ministry_or_super and not membership:
        raise PermissionDenied('لا توجد عضوية نشطة في المنشأة المحددة.')
    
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
    if is_ministry_or_super and membership and not user.is_superuser:
        refresh['workspace'] = 'facility'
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
        'workspace': 'facility' if membership and not user.is_superuser else 'ministry' if is_ministry_or_super else 'facility',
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
    pagination_class = TablePagination
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if self.request.user.is_ministry_staff and not self.request.user.is_superuser:
            from accounts.governorate_access import allowed_governorates
            names = allowed_governorates(self.request.user, 'users.view')
            if not names:
                raise PermissionDenied('تحتاج صلاحية عرض الحسابات ضمن نطاق محافظة.')
            queryset = User.all_objects.filter(
                Q(pk=self.request.user.pk) | Q(organization__governorate__in=names, is_superuser=False, is_ministry_staff=False)
            ) if names else User.all_objects.none()
        elif self.request.user.is_superuser:
            queryset = User.all_objects.all()
        elif tenant_id:
            queryset = User.objects.filter(Q(organization_id=tenant_id) | Q(memberships__organization_id=tenant_id))
        else:
            return User.objects.none()

        search = self.request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(
                Q(full_name__icontains=search) | Q(email__icontains=search)
                | Q(username__icontains=search) | Q(national_id__icontains=search)
            )
        account_status = self.request.query_params.get('status')
        if account_status == 'active': queryset = queryset.filter(is_active=True, deleted_at__isnull=True)
        elif account_status == 'inactive': queryset = queryset.filter(is_active=False, deleted_at__isnull=True)
        elif account_status == 'deleted': queryset = queryset.filter(deleted_at__isnull=False)
        else: queryset = queryset.filter(deleted_at__isnull=True)

        role = self.request.query_params.get('role')
        if role == 'superadmin': queryset = queryset.filter(is_superuser=True)
        elif role == 'ministry': queryset = queryset.filter(is_ministry_staff=True, is_superuser=False)
        elif role == 'facility': queryset = queryset.filter(memberships__deleted_at__isnull=True)
        elif role == 'none': queryset = queryset.filter(memberships__isnull=True, is_ministry_staff=False)
        organization_id = self.request.query_params.get('organization_id')
        department_id = self.request.query_params.get('department_id')
        governorate = self.request.query_params.get('governorate', '').strip()
        membership_filter = Q(memberships__is_active=True, memberships__deleted_at__isnull=True)
        if not (self.request.user.is_ministry_staff or self.request.user.is_superuser):
            membership_filter &= Q(memberships__organization_id=tenant_id)
        if organization_id:
            if not organization_id.isdecimal():
                return queryset.none()
            membership_filter &= Q(memberships__organization_id=organization_id)
        if department_id:
            if not department_id.isdecimal():
                return queryset.none()
            membership_filter &= Q(memberships__department_id=department_id) | Q(memberships__departments__id=department_id)
        if governorate:
            membership_filter &= Q(memberships__organization__governorate=governorate)
        if organization_id or department_id:
            queryset = queryset.filter(membership_filter)
        elif governorate:
            if self.request.user.is_ministry_staff or self.request.user.is_superuser:
                membership_filter |= Q(governorate_scopes__is_active=True, governorate_scopes__governorate__is_active=True,
                                       governorate_scopes__governorate__name=governorate)
            queryset = queryset.filter(membership_filter)
        ordering = self.request.query_params.get('ordering', 'full_name')
        allowed_ordering = {'full_name', 'email', 'username', 'national_id', 'created_at', 'is_active'}
        ordering_field = ordering.lstrip('-')
        if ordering_field not in allowed_ordering:
            ordering = 'full_name'
        queryset = queryset.order_by(ordering, 'id')
        return queryset.select_related('organization', 'default_department').prefetch_related(
            'memberships__organization', 'memberships__departments',
            'memberships__membership_groups__permission_group',
        ).distinct()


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

    def _audit(self, action, license_record):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=license_record.organization_id or get_current_tenant_id(),
            action=action,
            resource='professional_license',
            resource_id=str(license_record.pk),
            metadata={'status': license_record.status, 'department_id': license_record.department_id},
        )

    @transaction.atomic
    def perform_create(self, serializer):
        record = serializer.save()
        self._audit('CREATE', record)

    @transaction.atomic
    def perform_update(self, serializer):
        record = serializer.save()
        self._audit('UPDATE', record)


class PermissionGroupViewSet(viewsets.ModelViewSet):
    """ViewSet for PermissionGroup."""
    
    queryset = PermissionGroup.objects.all()
    serializer_class = PermissionGroupSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    @property
    def required_permission(self):
        return 'permissions.view' if self.action in {'list', 'retrieve'} else 'permissions.manage'

    def get_object(self):
        if self.action in {'update', 'partial_update', 'destroy'}:
            queryset = self.filter_queryset(self.get_queryset()).select_for_update(of=('self',))
            obj = get_object_or_404(queryset, pk=self.kwargs['pk'])
            self.check_object_permissions(self.request, obj)
            return obj
        return super().get_object()
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            return PermissionGroup.all_objects.filter(
                deleted_at__isnull=True,
            ).select_related('organization').prefetch_related('model_users')
        
        if tenant_id:
            groups = PermissionGroup.all_objects.filter(
                Q(organization_id=tenant_id) | Q(organization__isnull=True),
                deleted_at__isnull=True,
            )
            if self.action in {'update', 'partial_update', 'destroy'}:
                groups = groups.filter(organization_id=tenant_id)
            return groups.select_related('organization')
        return PermissionGroup.objects.none()

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        return super().destroy(request, *args, **kwargs)

    def check_group_write(self, group=None):
        user = self.request.user
        if user.is_superuser:
            return
        if user.is_ministry_staff or get_is_ministry_staff():
            raise PermissionDenied('إدارة المجموعات المركزية متاحة للمدير الأعلى فقط.')
        if group and (group.is_system or group.model_users.exists()):
            raise PermissionDenied('تعديل هذه المجموعة متاح للمدير الأعلى فقط.')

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
        self.check_group_write()
        if self.request.user.is_superuser:
            group = serializer.save(is_system=False, is_active=True)
        else:
            tenant_id = get_current_tenant_id()
            if tenant_id is None:
                raise PermissionDenied('An active organization is required.')
            group = serializer.save(organization_id=tenant_id, is_system=False, is_active=True)
        self.audit_group('CREATE', group)

    @transaction.atomic
    def perform_update(self, serializer):
        self.check_group_write(serializer.instance)
        if serializer.instance.is_system:
            if not self.request.user.is_superuser or set(serializer.validated_data) - {'permissions', 'model_users'}:
                raise PermissionDenied('يمكن للمدير الأعلى تعديل صلاحيات مجموعة النظام فقط.')
        instance = serializer.instance
        fields = ('name', 'is_active', 'permissions', 'disabled_permissions')
        before = snapshot_fields(instance, fields)
        before['model_users'] = sorted(instance.model_users.values_list('pk', flat=True))
        active = serializer.validated_data.get('is_active', instance.is_active)
        if not active:
            permissions = serializer.validated_data.get(
                'permissions', instance.permissions if instance.is_active else instance.disabled_permissions,
            )
            group = serializer.save(is_active=False, permissions={}, disabled_permissions=permissions)
        elif not instance.is_active:
            permissions = serializer.validated_data.get('permissions', instance.disabled_permissions)
            group = serializer.save(is_active=True, permissions=permissions, disabled_permissions={})
        else:
            group = serializer.save()
        after = snapshot_fields(group, fields)
        after['model_users'] = sorted(group.model_users.values_list('pk', flat=True))
        AuditLog.objects.create(
            user=self.request.user, organization_id=group.organization_id or get_current_tenant_id(),
            action='UPDATE', resource='permission_group', resource_id=str(group.pk),
            metadata=changed_fields(before, after),
        )

    @transaction.atomic
    def perform_destroy(self, instance):
        self.check_group_write(instance)
        if instance.is_system:
            raise PermissionDenied('لا يمكن حذف مجموعة النظام.')
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit_group('DELETE', instance)


class MembershipViewSet(viewsets.ModelViewSet):
    """ViewSet for Membership."""
    
    queryset = Membership.objects.all()
    serializer_class = MembershipSerializer
    permission_classes = [IsAuthenticated, HasOrgPermission]
    @property
    def required_permission(self):
        return 'memberships.view' if self.action in {'list', 'retrieve'} else 'memberships.manage'
    pagination_class = TablePagination
    
    def get_serializer_class(self):
        if self.action == 'create':
            return MembershipCreateSerializer
        return MembershipSerializer
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser:
            queryset = self._active_queryset()
            user_id = self.request.query_params.get('user_id')
            organization_id = self.request.query_params.get('organization_id')
            if user_id: queryset = queryset.filter(user_id=user_id)
            if organization_id: queryset = queryset.filter(organization_id=organization_id)
            return queryset
        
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
            'departments',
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
            metadata={
                'is_active': membership.is_active,
                'department_ids': list(membership.departments.values_list('id', flat=True)),
                'permission_group_ids': list(membership.membership_groups.values_list('permission_group_id', flat=True)),
                'extra_permissions': membership.extra_permissions,
            },
        )

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = get_current_tenant_id()
        is_global_admin = get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser
        requested_org = serializer.validated_data['organization'].pk
        if tenant_id is None and not is_global_admin:
            raise PermissionDenied('An active organization is required.')
        if not is_global_admin and requested_org != tenant_id:
            raise PermissionDenied('Memberships can only be created for the active organization.')
        membership = serializer.save(organization_id=requested_org if is_global_admin else tenant_id)
        self.audit_membership('CREATE', membership)

    @transaction.atomic
    def perform_update(self, serializer):
        requested_org = serializer.validated_data.get('organization', serializer.instance.organization)
        is_global_admin = get_is_ministry_staff() or self.request.user.is_ministry_staff or self.request.user.is_superuser
        if not is_global_admin and requested_org.pk != get_current_tenant_id():
            raise PermissionDenied('Memberships can only be moved within the active organization.')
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
    pagination_class = TablePagination

    @action(detail=False, methods=['get'])
    def filter_options(self, request):
        rows = self.get_queryset()
        organizations = rows.filter(organization_id__isnull=False).order_by().values(
            'organization_id', 'organization__name'
        ).distinct()
        users = rows.filter(user_id__isnull=False)
        if request.query_params.get('organization'):
            users = users.filter(organization_id=request.query_params['organization'])
        users = users.order_by().values('user_id', 'user__full_name', 'user__email').distinct()
        return Response({
            'organizations': [{'id': row['organization_id'], 'name': row['organization__name']} for row in organizations],
            'users': [{'id': row['user_id'], 'name': row['user__full_name'] or row['user__email']} for row in users],
        })

    def filter_queryset(self, queryset):
        queryset = super().filter_queryset(queryset)
        params = self.request.query_params
        from datetime import date, time
        from rest_framework.exceptions import ValidationError
        for key in ('date_from', 'date_to', 'time_from', 'time_to'):
            value = params.get(key)
            if not value:
                continue
            try:
                parsed = date.fromisoformat(value) if key.startswith('date') else time.fromisoformat(value)
            except ValueError:
                raise ValidationError({key: 'صيغة التاريخ أو الوقت غير صالحة.'})
            field = 'created_at__date' if key.startswith('date') else 'created_at__time'
            lookup = 'gte' if key.endswith('from') else 'lte'
            queryset = queryset.filter(**{field + '__' + lookup: parsed})
        search = params.get('search', '').strip()[:200]
        if search:
            queryset = queryset.filter(
                Q(user__email__icontains=search) |
                Q(user__full_name__icontains=search) |
                Q(organization__name__icontains=search) |
                Q(resource__icontains=search) |
                Q(resource_id__icontains=search)
            )
        if params.get('action'):
            queryset = queryset.filter(action=params['action'])
        if params.get('organization'):
            queryset = queryset.filter(organization_id=params['organization'])
        if params.get('user'):
            queryset = queryset.filter(user_id=params['user'])
        ordering = params.get('ordering', '-created_at')
        if ordering.lstrip('-') not in {'created_at', 'action', 'resource'}:
            ordering = '-created_at'
        return queryset.order_by(ordering, '-id')
    
    def get_queryset(self):
        tenant_id = get_current_tenant_id()
        if self.request.user.is_ministry_staff and not self.request.user.is_superuser:
            from accounts.governorate_access import allowed_governorates
            from rest_framework.exceptions import PermissionDenied
            names = allowed_governorates(self.request.user, 'audit.view')
            if not names:
                raise PermissionDenied('لا تملك صلاحية عرض سجل التدقيق.')
            return AuditLog.objects.filter(organization__governorate__in=names)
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
    
    from accounts.governorate_access import can_manage_user
    if not can_manage_user(request.user, user, 'users.password.reset'):
        raise PermissionDenied('لا تملك صلاحية إعادة تعيين كلمة مرور هذا الحساب.')
    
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
    
    # Exact identity match prevents broad account enumeration.
    users = User.all_objects.filter(
        Q(email__iexact=query) | Q(username__iexact=query) | Q(national_id=query)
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
    from accounts.permission_presets import SYSTEM_PERMISSION_CODES, PERMISSION_GROUP_PRESETS, PERMISSION_REQUIRES
    
    catalog = []
    for code in SYSTEM_PERMISSION_CODES:
        # Find which preset groups contain this permission
        preset_groups = []
        for preset_name, (_, preset_permissions) in PERMISSION_GROUP_PRESETS.items():
            if code in preset_permissions:
                preset_groups.append(preset_name)
        
        catalog.append({
            'code': code,
            'label_ar': code,
            'label_en': code,
            'module': code.split('.', 1)[0],
            'is_preset': True,
            'preset_groups': preset_groups,
            'requires': PERMISSION_REQUIRES.get(code, ()),
        })
    
    serializer = PermissionCatalogSerializer(catalog, many=True)
    return Response(serializer.data)


@api_view(['PATCH'])
@permission_classes([IsAuthenticated])
@transaction.atomic
def user_status_view(request, user_id):
    """
    Update user status (full_name, email, is_active, default_department).
    Requires 'users.manage' permission.
    """
    is_ministry = get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser
    
    try:
        user = User.all_objects.select_for_update().get(pk=user_id)
    except User.DoesNotExist:
        return Response(
            {'error': 'المستخدم غير موجود.'},
            status=status.HTTP_404_NOT_FOUND
        )
    
    from accounts.governorate_access import can_manage_user
    if not can_manage_user(request.user, user, 'users.manage'):
        raise PermissionDenied('لا تملك صلاحية تعديل هذا الحساب.')
    
    serializer = UserStatusSerializer(instance=user, data=request.data, partial=True, context={'request': request})
    serializer.is_valid(raise_exception=True)
    audit_fields = {
        'full_name': 'full_name', 'email': 'email', 'is_active': 'is_active',
        'default_department': 'default_department_id', 'deleted_at': 'deleted_at',
    }

    def audit_values(instance):
        values = {}
        for field, attribute in audit_fields.items():
            value = getattr(instance, attribute)
            values[field] = value.isoformat() if hasattr(value, 'isoformat') else value
        return values

    previous = audit_values(user)
    user = serializer.save()
    current = audit_values(user)
    changed = [field for field in previous if previous[field] != current[field]]
    
    soft_deleted = user.deleted_at is not None and 'deleted_at' in request.data
    # Audit log
    AuditLog.objects.create(
        user=request.user,
        organization_id=get_current_tenant_id() or user.organization_id,
        action='DELETE' if soft_deleted else 'UPDATE',
        resource='user',
        resource_id=str(user.pk),
        metadata={
            'fields_updated': list(request.data.keys()),
            'before': {field: previous[field] for field in changed},
            'after': {field: current[field] for field in changed},
        },
    )
    
    return Response(UserSerializer(user, context={'request': request}).data)

