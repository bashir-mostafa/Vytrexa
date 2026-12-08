from django.db import transaction
from django.db.models import Count, Prefetch
from django.db.models.functions import Substr
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import MethodNotAllowed, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog, Membership, MembershipGroup, ProfessionalLicense
from clinical.models import ClinicalOrder, Diagnosis, Encounter
from core.context import set_current_user_id, set_is_ministry_staff
from core.models import Department, Organization
from ministry.permissions import IsMinistryStaff
from ministry.serializers import (
    OrganizationSummarySerializer,
    ProfessionalLicenseSerializer,
)
from core.serializers import OrganizationWriteSerializer
from operations.models import BedAdmission


class MinistryViewMixin:
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        set_current_user_id(request.user.pk)
        set_is_ministry_staff(True)

    def audit(self, action, resource, instance=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=None,
            action=action,
            resource=resource,
            resource_id=str(instance.pk) if instance is not None else None,
            metadata=metadata,
        )


class FacilityViewSet(
    MinistryViewMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    viewsets.GenericViewSet,
):
    queryset = Organization.objects.all()
    serializer_class = OrganizationSummarySerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def get_serializer_class(self):
        if self.action in {'create', 'update', 'partial_update'}:
            return OrganizationWriteSerializer
        return self.serializer_class

    @transaction.atomic
    def perform_create(self, serializer):
        organization = serializer.save()
        self.audit(
            'CREATE',
            'organization',
            organization,
            {'name': organization.name, 'org_type': organization.org_type},
        )

    @transaction.atomic
    def perform_update(self, serializer):
        organization = serializer.save()
        self.audit(
            'UPDATE',
            'organization',
            organization,
            {'name': organization.name, 'org_type': organization.org_type},
        )

    def list(self, request, *args, **kwargs):
        active_memberships = Membership.objects.filter(
            is_active=True,
            deleted_at__isnull=True,
            user__is_active=True,
            user__deleted_at__isnull=True,
        ).select_related(
            'user',
        ).prefetch_related(
            Prefetch(
                'membership_groups',
                queryset=MembershipGroup.objects.select_related(
                    'permission_group',
                ).filter(permission_group__deleted_at__isnull=True),
            ),
            Prefetch(
                'user__professional_licenses',
                queryset=ProfessionalLicense.objects.all().order_by(
                    'specialty',
                    'license_number',
                ),
            ),
        )
        organizations = list(
            Organization.objects.filter(
                deleted_at__isnull=True,
            ).select_related(
                'parent',
            ).prefetch_related(
                Prefetch(
                    'departments',
                    queryset=Department.all_objects.filter(
                        is_active=True,
                        deleted_at__isnull=True,
                    ).order_by('name', 'id'),
                ),
                Prefetch('memberships', queryset=active_memberships),
            ).order_by('name', 'id')
        )
        serializer = self.get_serializer(organizations, many=True)
        nodes = {item['id']: {**item, 'children': []} for item in serializer.data}
        roots = []
        for organization in organizations:
            node = nodes[organization.pk]
            if organization.parent_id in nodes:
                nodes[organization.parent_id]['children'].append(node)
            else:
                roots.append(node)
        self.audit('READ', 'ministry_facility_tree')
        return Response(roots)


class ProfessionalLicenseViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = ProfessionalLicense.objects.select_related('user', 'user__organization').all()
    serializer_class = ProfessionalLicenseSerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    def create(self, request, *args, **kwargs):
        raise MethodNotAllowed(request.method)

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', 'ministry_professional_licenses')
        return response

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self.audit('READ', 'professional_license', instance)
        return Response(self.get_serializer(instance).data)

    @transaction.atomic
    def perform_update(self, serializer):
        license_record = serializer.save()
        self.audit(
            'UPDATE',
            'professional_license',
            license_record,
            metadata={'status': license_record.status},
        )

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def verify(self, request, pk=None):
        license_record = self.get_object()
        license_record.status = 'active'
        license_record.save(update_fields=['status', 'updated_at'])
        self.audit('UPDATE', 'professional_license', license_record, {'status': 'active'})
        return Response(self.get_serializer(license_record).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def suspend(self, request, pk=None):
        license_record = self.get_object()
        license_record.status = 'suspended'
        license_record.save(update_fields=['status', 'updated_at'])
        self.audit('UPDATE', 'professional_license', license_record, {'status': 'suspended'})
        return Response(self.get_serializer(license_record).data, status=status.HTTP_200_OK)


def protected_count(count):
    suppressed = 0 < count < 5
    return {'value': '<5' if suppressed else count, 'suppressed': suppressed}


class MinistryStatisticsView(MinistryViewMixin, viewsets.ViewSet):
    def list(self, request):
        facility_counts = Organization.objects.filter(
            deleted_at__isnull=True,
        ).values('org_type').annotate(count=Count('pk'))
        facilities_by_type = {
            entry['org_type']: protected_count(entry['count'])
            for entry in facility_counts
        }

        diagnosis_counts = Diagnosis.all_objects.filter(
            deleted_at__isnull=True,
        ).annotate(
            category=Substr('icd10_code', 1, 3),
        ).values('category').annotate(count=Count('pk'))
        diagnoses_by_category = {
            entry['category']: protected_count(entry['count'])
            for entry in diagnosis_counts
        }
        counts = {
            'encounters': protected_count(
                Encounter.all_objects.filter(deleted_at__isnull=True).count()
            ),
            'lab_orders': protected_count(
                ClinicalOrder.all_objects.filter(
                    order_type='lab',
                    deleted_at__isnull=True,
                ).count()
            ),
            'admissions': protected_count(
                BedAdmission.all_objects.filter(deleted_at__isnull=True).count()
            ),
        }
        self.audit('READ', 'ministry_aggregated_statistics')
        return Response({
            'facilities_by_type': facilities_by_type,
            'encounters': counts['encounters'],
            'diagnoses_by_icd10_category': diagnoses_by_category,
            'lab_orders': counts['lab_orders'],
            'admissions': counts['admissions'],
        })


@api_view(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated, IsMinistryStaff])
def deny_individual_ehr(request, resource=''):
    raise PermissionDenied(
        'Ministry routes expose aggregate information only; individual EHR access is prohibited.'
    )
