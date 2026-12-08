from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Membership
from core.context import get_current_tenant_id
from core.models import Department, Organization


class OrganizationListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        if request.user.is_ministry_staff or request.user.is_superuser:
            organizations = Organization.objects.filter(
                is_active=True,
                deleted_at__isnull=True,
            ).order_by('name')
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
        ).select_related('organization').order_by('-is_primary', 'organization__name')

        return Response([
            self.serialize_organization(membership.organization, membership)
            for membership in memberships
        ])

    @staticmethod
    def serialize_organization(organization, membership):
        return {
            'id': organization.pk,
            'name': organization.name,
            'org_type': organization.org_type,
            'enabled_modules': organization.enabled_modules or {},
            'membership_id': membership.pk if membership else None,
            'is_primary': membership.is_primary if membership else False,
            'is_active': organization.pk == get_current_tenant_id(),
        }


class DepartmentListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        departments = Department.objects.filter(
            is_active=True,
            deleted_at__isnull=True,
        ).order_by('name')
        return Response([
            {
                'id': department.pk,
                'name': department.name,
                'code': department.code,
            }
            for department in departments
        ])
