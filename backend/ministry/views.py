from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.db.models.functions import Substr
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.pagination import PageNumberPagination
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
from operations.models import Bed, BedAdmission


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
    mixins.RetrieveModelMixin,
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

    def retrieve(self, request, *args, **kwargs):
        organization = Organization.objects.filter(
            deleted_at__isnull=True,
        ).select_related('parent').prefetch_related(
            Prefetch(
                'departments',
                queryset=Department.all_objects.filter(
                    is_active=True,
                    deleted_at__isnull=True,
                ).order_by('name', 'id'),
            ),
            Prefetch(
                'memberships',
                queryset=Membership.objects.filter(
                    is_active=True,
                    deleted_at__isnull=True,
                    user__is_active=True,
                    user__deleted_at__isnull=True,
                ).select_related('user').prefetch_related(
                    Prefetch(
                        'membership_groups',
                        queryset=MembershipGroup.objects.select_related('permission_group').filter(
                            permission_group__deleted_at__isnull=True,
                        ),
                    ),
                    Prefetch(
                        'user__professional_licenses',
                        queryset=ProfessionalLicense.objects.all().order_by('specialty', 'license_number'),
                    ),
                ),
            ),
        ).get(pk=kwargs['pk'])
        self.audit('READ', 'organization', organization)
        return Response(self.get_serializer(organization).data)


class ProfessionalLicenseViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = ProfessionalLicense.objects.select_related('user', 'user__organization', 'organization', 'department').all()
    serializer_class = ProfessionalLicenseSerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    class Pagination(PageNumberPagination):
        page_size = 25
        page_size_query_param = 'page_size'
        max_page_size = 100

    pagination_class = Pagination

    def get_queryset(self):
        queryset = super().get_queryset()
        search = self.request.query_params.get('search', '').strip()
        status_filter = self.request.query_params.get('status')
        organization_id = self.request.query_params.get('organization')
        if search:
            queryset = queryset.filter(
                Q(license_number__icontains=search)
                | Q(specialty__icontains=search)
                | Q(issuing_authority__icontains=search)
                | Q(user__full_name__icontains=search)
                | Q(user__email__icontains=search)
            )
        if status_filter in {'active', 'suspended', 'expired', 'revoked'}:
            queryset = queryset.filter(status=status_filter)
        if organization_id:
            queryset = queryset.filter(organization_id=organization_id)
        ordering = self.request.query_params.get('ordering', '-created_at')
        allowed_ordering = {'created_at', 'expires_at', 'status', 'license_number', 'specialty'}
        ordering_key = ordering.lstrip('-')
        return queryset.order_by(ordering if ordering_key in allowed_ordering else '-created_at')

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', 'ministry_professional_licenses')
        return response

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def revoke(self, request, pk=None):
        license_record = self.get_object()
        license_record.status = 'revoked'
        license_record.save(update_fields=['status', 'updated_at'])
        self.audit('UPDATE', 'professional_license', license_record, {'status': 'revoked'})
        return Response(self.get_serializer(license_record).data)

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
        if license_record.expires_at < timezone.localdate():
            return Response(
                {'expires_at': 'Expired professional licenses cannot be verified as active.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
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
        organization_id = request.query_params.get('organization')
        scoped_organizations = Organization.objects.filter(
            deleted_at__isnull=True,
        )
        if organization_id:
            scoped_organizations = scoped_organizations.filter(pk=organization_id)
        facility_counts = scoped_organizations.values('org_type').annotate(count=Count('pk'))
        facilities_by_type = {
            entry['org_type']: protected_count(entry['count'])
            for entry in facility_counts
        }

        diagnosis_queryset = Diagnosis.all_objects.filter(deleted_at__isnull=True)
        encounter_queryset = Encounter.all_objects.filter(deleted_at__isnull=True)
        lab_queryset = ClinicalOrder.all_objects.filter(order_type='lab', deleted_at__isnull=True)
        admission_queryset = BedAdmission.all_objects.filter(deleted_at__isnull=True)
        if organization_id:
            diagnosis_queryset = diagnosis_queryset.filter(organization_id=organization_id)
            encounter_queryset = encounter_queryset.filter(organization_id=organization_id)
            lab_queryset = lab_queryset.filter(organization_id=organization_id)
            admission_queryset = admission_queryset.filter(organization_id=organization_id)
        diagnosis_counts = diagnosis_queryset.annotate(
            category=Substr('icd10_code', 1, 3),
        ).values('category').annotate(count=Count('pk'))
        diagnoses_by_category = {
            entry['category']: protected_count(entry['count'])
            for entry in diagnosis_counts
        }
        counts = {
            'encounters': protected_count(
                encounter_queryset.count()
            ),
            'lab_orders': protected_count(
                lab_queryset.count()
            ),
            'admissions': protected_count(
                admission_queryset.count()
            ),
        }
        organization_rows = scoped_organizations.annotate(
            encounter_count=Count('encounters', filter=Q(encounters__deleted_at__isnull=True), distinct=True),
            lab_order_count=Count('clinicalorders', filter=Q(clinicalorders__order_type='lab', clinicalorders__deleted_at__isnull=True), distinct=True),
            admission_count=Count('bedadmissions', filter=Q(bedadmissions__deleted_at__isnull=True), distinct=True),
            active_admission_count=Count('bedadmissions', filter=Q(bedadmissions__deleted_at__isnull=True, bedadmissions__discharged_at__isnull=True), distinct=True),
            bed_count=Count('beds', filter=Q(beds__deleted_at__isnull=True), distinct=True),
            occupied_bed_count=Count('beds', filter=Q(beds__deleted_at__isnull=True, beds__status='occupied'), distinct=True),
        ).values(
            'id', 'name', 'org_type', 'encounter_count', 'lab_order_count',
            'admission_count', 'active_admission_count', 'bed_count', 'occupied_bed_count',
        ).order_by('name')
        facility_metrics = []
        for row in organization_rows:
            occupied = row['occupied_bed_count']
            bed_count = row['bed_count']
            occupancy_suppressed = 0 < occupied < 5
            facility_metrics.append({
                'organization_id': row['id'],
                'organization_name': row['name'],
                'organization_type': row['org_type'],
                'encounters': protected_count(row['encounter_count']),
                'lab_orders': protected_count(row['lab_order_count']),
                'admissions': protected_count(row['admission_count']),
                'active_admissions': protected_count(row['active_admission_count']),
                'beds': bed_count,
                'occupied_beds': protected_count(occupied),
                'occupancy_rate': {
                    'value': '<5' if occupancy_suppressed else round((occupied / bed_count) * 100, 1) if bed_count else 0,
                    'suppressed': occupancy_suppressed,
                },
            })
        self.audit('READ', 'ministry_aggregated_statistics')
        return Response({
            'facilities_by_type': facilities_by_type,
            'encounters': counts['encounters'],
            'diagnoses_by_icd10_category': diagnoses_by_category,
            'lab_orders': counts['lab_orders'],
            'admissions': counts['admissions'],
            'facility_metrics': facility_metrics,
        })


@api_view(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated, IsMinistryStaff])
def deny_individual_ehr(request, resource=''):
    raise PermissionDenied(
        'Ministry routes expose aggregate information only; individual EHR access is prohibited.'
    )
