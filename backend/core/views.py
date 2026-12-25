from django.db import transaction
from rest_framework.exceptions import NotFound, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from django.db.models import Count, Sum
from django.utils import timezone

from operations.models import Appointment, Bed, BedAdmission, Invoice, MedicationStock
from patients.models import MasterPatient
from clinical.models import Encounter
from diagnostics.models import LabResult
from rest_framework.views import APIView
from config.pagination import TablePagination

from accounts.models import AuditLog, Membership
from accounts.governorate_access import require_governorate
from accounts.permissions import HasOrgPermission
from core.context import get_current_tenant_id, get_is_ministry_staff
from core.models import Department, Organization, FacilityType
from core.serializers import DepartmentWriteSerializer, OrganizationWriteSerializer, FacilityTypeSerializer
from core.audit_changes import snapshot_fields, changed_fields, ORGANIZATION_AUDIT_FIELDS


class FacilityTypeCatalogView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        types = FacilityType.objects.filter(is_active=True)
        return Response(FacilityTypeSerializer(types, many=True).data)


def _paginate_if_requested(request, rows, serializer):
    """Keep legacy array responses unless the caller explicitly requests a page."""
    if 'page' not in request.query_params and 'page_size' not in request.query_params:
        return Response([serializer(row) for row in rows])
    paginator = TablePagination()
    page = paginator.paginate_queryset(rows, request)
    return paginator.get_paginated_response([serializer(row) for row in page])


def _audit(request, action, resource, instance, organization_id, metadata=None):
    AuditLog.objects.create(
        user=request.user,
        organization_id=organization_id,
        action=action,
        resource=resource,
        resource_id=str(instance.pk),
        metadata=metadata if metadata is not None else {'name': instance.name},
    )


class FacilityDashboardView(APIView):
    permission_classes = [IsAuthenticated, HasOrgPermission]

    def get(self, request):
        organization_id = get_current_tenant_id()
        if organization_id is None:
            return Response({'detail': 'Select an active facility first.'}, status=400)
        today = timezone.localdate()
        appointments = Appointment.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True)
        invoices = Invoice.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True)
        beds = Bed.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True)
        return Response({
            'date': today,
            'patients': MasterPatient.objects.count(),
            'appointments_today': appointments.filter(appointment_date__date=today).count(),
            'appointments_pending': appointments.filter(status__in=['scheduled', 'checked_in', 'in_progress']).count(),
            'encounters_active': Encounter.all_objects.filter(organization_id=organization_id, status='in_progress', deleted_at__isnull=True).count(),
            'lab_pending': LabResult.all_objects.filter(organization_id=organization_id, status='preliminary', deleted_at__isnull=True).count(),
            'beds_available': beds.filter(status='available').count(),
            'beds_occupied': beds.filter(status='occupied').count(),
            'inventory_low': MedicationStock.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True, quantity_available__lte=10).count(),
            'unpaid_total': invoices.filter(status__in=['unpaid', 'partial']).aggregate(total=Sum('total_amount'))['total'] or 0,
        })


class FacilityReportView(APIView):
    permission_classes = [IsAuthenticated, HasOrgPermission]

    def get(self, request):
        organization_id = get_current_tenant_id()
        if organization_id is None:
            return Response({'detail': 'Select an active facility first.'}, status=400)
        start = request.query_params.get('start')
        end = request.query_params.get('end')
        appointments = Appointment.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True)
        if start:
            appointments = appointments.filter(appointment_date__date__gte=start)
        if end:
            appointments = appointments.filter(appointment_date__date__lte=end)
        return Response({
            'period': {'start': start, 'end': end},
            'appointments_by_status': list(appointments.values('status').annotate(count=Count('id')).order_by('status')),
            'appointments_by_department': list(appointments.values('department__name').annotate(count=Count('id')).order_by('-count')),
            'billing': list(Invoice.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True).values('status').annotate(total=Sum('total_amount'), count=Count('id')).order_by('status')),
            'beds': list(Bed.all_objects.filter(organization_id=organization_id, deleted_at__isnull=True).values('status').annotate(count=Count('id')).order_by('status')),
        })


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
        if request.user.is_ministry_staff and not request.user.is_superuser:
            from accounts.governorate_access import allowed_governorates
            from django.db.models import Q

            memberships = Membership.objects.filter(
                user=request.user, is_active=True, deleted_at__isnull=True,
                organization__is_active=True, organization__deleted_at__isnull=True,
            )
            membership_by_org = {m.organization_id: m for m in memberships}
            allowed = allowed_governorates(request.user, 'facilities.view') or []
            organizations = Organization.objects.filter(
                Q(pk__in=membership_by_org) | Q(governorate__in=allowed),
                is_active=True, deleted_at__isnull=True,
            ).select_related('parent').order_by('name')
            search = request.query_params.get('search', '').strip()
            if search:
                organizations = organizations.filter(name__icontains=search)
            org_type = request.query_params.get('org_type')
            if org_type:
                organizations = organizations.filter(org_type=org_type)
            ordering = request.query_params.get('ordering', 'name')
            if ordering.lstrip('-') not in {'name', 'org_type', 'created_at'}:
                ordering = 'name'
            return _paginate_if_requested(request, organizations.order_by(ordering, 'id'),
                lambda row: self.serialize_organization(row, membership_by_org.get(row.pk)))
        if self._is_ministry_user(request):
            organizations = Organization.objects.filter(
                is_active=True,
                deleted_at__isnull=True,
            ).select_related('parent').order_by('name')
            search = request.query_params.get('search', '').strip()
            if search:
                organizations = organizations.filter(name__icontains=search)
            org_type = request.query_params.get('org_type')
            if org_type:
                organizations = organizations.filter(org_type=org_type)
            ordering = request.query_params.get('ordering', 'name')
            if ordering.lstrip('-') not in {'name', 'org_type', 'created_at'}:
                ordering = 'name'
            organizations = organizations.order_by(ordering, 'id')
            return _paginate_if_requested(request, organizations, lambda row: self.serialize_organization(row, None))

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

        search = request.query_params.get('search', '').strip()
        if search:
            memberships = memberships.filter(organization__name__icontains=search)
        return _paginate_if_requested(request, memberships, lambda row: self.serialize_organization(row.organization, row))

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
            before = snapshot_fields(organization, ORGANIZATION_AUDIT_FIELDS)
            instance = serializer.save()
            audit_organization_id = (
                None if OrganizationListView._is_ministry_user(request) else instance.pk
            )
            _audit(request, 'UPDATE', 'organization', instance, audit_organization_id,
                   changed_fields(before, snapshot_fields(instance, ORGANIZATION_AUDIT_FIELDS)))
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
        search = request.query_params.get('search', '').strip()
        if search:
            departments = departments.filter(name__icontains=search)
        ordering = request.query_params.get('ordering', 'name')
        if ordering.lstrip('-') not in {'name', 'code', 'created_at'}:
            ordering = 'name'
        departments = departments.order_by(ordering, 'id')
        return _paginate_if_requested(request, departments, lambda department: {
            'id': department.pk,
            'name': department.name,
            'code': department.code,
            'organization_id': department.organization_id,
            'organization_name': department.organization.name,
            'is_active': department.is_active,
        })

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
        if DepartmentListView._is_ministry_user(request):
            require_governorate(request.user, 'facilities.update', organization.governorate)
        else:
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

    def get_department(self, request, pk):
        if DepartmentListView._is_ministry_user(request):
            departments = Department.all_objects.all()
        else:
            tenant_id = get_current_tenant_id() or request.user.organization_id
            departments = Department.objects.filter(organization_id=tenant_id)
        try:
            department = departments.get(pk=pk, deleted_at__isnull=True)
        except Department.DoesNotExist:
            raise NotFound()
        DepartmentListView._validate_department_organization(request, department.organization)
        return department

    def patch(self, request, pk):
        department = self.get_department(request, pk)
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

    @transaction.atomic
    def delete(self, request, pk):
        department = self.get_department(request, pk)
        department.is_active = False
        department.deleted_at = timezone.now()
        department.save(update_fields=['is_active', 'deleted_at', 'updated_at'])
        _audit(request, 'DELETE', 'department', department, department.organization_id)
        return Response(status=204)
