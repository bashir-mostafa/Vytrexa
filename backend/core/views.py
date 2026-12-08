from django.db import transaction
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog, Membership
from accounts.permissions import HasOrgPermission
from core.context import get_current_tenant_id, get_is_ministry_staff
from core.models import Department, Organization
from core.serializers import DepartmentWriteSerializer, OrganizationWriteSerializer


def _audit(request, action, resource, instance, organization_id):
    AuditLog.objects.create(
        user=request.user,
        organization_id=organization_id,
        action=action,
        resource=resource,
        resource_id=str(instance.pk),
        metadata={'name': instance.name},
    )


class WritePermissionMixin:
    required_permission = None

    def get_permissions(self):
        if self.request.method == 'GET':
            return [IsAuthenticated()]
        return [IsAuthenticated(), HasOrgPermission()]


class OrganizationListView(WritePermissionMixin, APIView):
    required_permission = 'organizations.manage'

    def post(self, request):
        serializer = OrganizationWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        organization = serializer.validated_data.get('parent')
        tenant_id = get_current_tenant_id() or request.user.organization_id
        if not self._is_ministry_user(request):
            if not tenant_id or organization is None or organization.pk != tenant_id:
                raise PermissionDenied('You may only create a child facility under your active organization.')
        with transaction.atomic():
            instance = serializer.save()
            audit_organization_id = (
                None if self._is_ministry_user(request) else instance.parent_id
            )
            _audit(request, 'CREATE', 'organization', instance, audit_organization_id)
        return Response(OrganizationWriteSerializer(instance).data, status=201)

    def get(self, request):
        if self._is_ministry_user(request):
            organizations = Organization.objects.filter(
                is_active=True,
                deleted_at__isnull=True,
            ).select_related('parent').order_by('name')
            return Response([
                self.serialize_organization(organization, None)
                for organization in organizations
            ])

        memberships = Membership.objects.filter(
            user=request.user,
            is_active=True,
            deleted_at__isnull=True,
            organization__is_active=True,
            organization__deleted_at__isnull=True,
        ).select_related(
            'organization',
            'organization__parent',
        ).order_by('-is_primary', 'organization__name')

        return Response([
            self.serialize_organization(membership.organization, membership)
            for membership in memberships
        ])

    @staticmethod
    def _is_ministry_user(request):
        return (
            get_is_ministry_staff()
            or request.user.is_ministry_staff
            or request.user.is_superuser
        )

    @staticmethod
    def serialize_organization(organization, membership):
        return {
            'id': organization.pk,
            'name': organization.name,
            'org_type': organization.org_type,
            'parent_id': organization.parent_id,
            'parent_name': organization.parent.name if organization.parent_id else None,
            'parent_type': organization.parent.org_type if organization.parent_id else None,
            'enabled_modules': organization.enabled_modules or {},
            'membership_id': membership.pk if membership else None,
            'is_primary': membership.is_primary if membership else False,
            'is_active': organization.pk == get_current_tenant_id(),
            'organization_is_active': organization.is_active,
        }


class OrganizationDetailView(WritePermissionMixin, APIView):
    required_permission = 'organizations.manage'

    def patch(self, request, pk):
        organization = self._get_organization(pk, request)
        serializer = OrganizationWriteSerializer(organization, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        if not OrganizationListView._is_ministry_user(request):
            requested_parent = serializer.validated_data.get('parent', organization.parent)
            if requested_parent != organization.parent:
                raise PermissionDenied('Only ministry staff may change an organization parent.')
        with transaction.atomic():
            instance = serializer.save()
            audit_organization_id = (
                None if OrganizationListView._is_ministry_user(request) else instance.pk
            )
            _audit(request, 'UPDATE', 'organization', instance, audit_organization_id)
        return Response(OrganizationWriteSerializer(instance).data)

    def _get_organization(self, pk, request):
        organizations = Organization.objects.filter(deleted_at__isnull=True)
        if not (get_is_ministry_staff() or request.user.is_ministry_staff or request.user.is_superuser):
            tenant_id = get_current_tenant_id() or request.user.organization_id
            organizations = organizations.filter(pk=tenant_id)
        try:
            return organizations.get(pk=pk)
        except Organization.DoesNotExist:
            raise NotFound()

    @staticmethod
    def _is_ministry_user(request):
        return (
            get_is_ministry_staff()
            or request.user.is_ministry_staff
            or request.user.is_superuser
        )


class DepartmentListView(WritePermissionMixin, APIView):
    required_permission = 'departments.manage'

    def get(self, request):
        if self._is_ministry_user(request):
            departments = Department.all_objects.filter(
                organization__is_active=True,
                organization__deleted_at__isnull=True,
            )
            organization_id = request.query_params.get('organization_id')
            if organization_id:
                departments = departments.filter(organization_id=organization_id)
        else:
            departments = Department.objects.all()
        departments = departments.filter(
            deleted_at__isnull=True,
        )
        include_inactive = request.query_params.get('include_inactive') == 'true'
        if include_inactive:
            if not self._is_ministry_user(request) and not HasOrgPermission().has_permission(request, self):
                raise PermissionDenied('The departments.manage permission is required.')
        else:
            departments = departments.filter(is_active=True)
        departments = departments.select_related('organization').order_by('name')
        return Response([
            {
                'id': department.pk,
                'name': department.name,
                'code': department.code,
                'organization_id': department.organization_id,
                'organization_name': department.organization.name,
                'is_active': department.is_active,
            }
            for department in departments
        ])

    def post(self, request):
        serializer = DepartmentWriteSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        self._validate_department_organization(request, serializer.validated_data['organization'])
        with transaction.atomic():
            department = serializer.save()
            _audit(
                request,
                'CREATE',
                'department',
                department,
                department.organization_id,
            )
        return Response(self._serialize_department(department), status=201)

    @staticmethod
    def _is_ministry_user(request):
        return (
            get_is_ministry_staff()
            or request.user.is_ministry_staff
            or request.user.is_superuser
        )

    @staticmethod
    def _validate_department_organization(request, organization):
        if not DepartmentListView._is_ministry_user(request):
            tenant_id = get_current_tenant_id() or request.user.organization_id
            if not tenant_id or organization.pk != tenant_id:
                raise PermissionDenied('You may only manage departments in your active organization.')

    @staticmethod
    def _serialize_department(department):
        return {
            'id': department.pk,
            'name': department.name,
            'code': department.code,
            'organization_id': department.organization_id,
            'organization_name': department.organization.name,
            'is_active': department.is_active,
        }


class DepartmentDetailView(WritePermissionMixin, APIView):
    required_permission = 'departments.manage'

    def patch(self, request, pk):
        if DepartmentListView._is_ministry_user(request):
            departments = Department.all_objects.all()
        else:
            tenant_id = get_current_tenant_id() or request.user.organization_id
            departments = Department.objects.filter(organization_id=tenant_id)
        try:
            department = departments.get(pk=pk, deleted_at__isnull=True)
        except Department.DoesNotExist:
            raise NotFound()
        serializer = DepartmentWriteSerializer(department, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        DepartmentListView._validate_department_organization(
            request,
            serializer.validated_data.get('organization', department.organization),
        )
        with transaction.atomic():
            department = serializer.save()
            _audit(
                request,
                'UPDATE',
                'department',
                department,
                department.organization_id,
            )
        return Response(DepartmentListView._serialize_department(department))
