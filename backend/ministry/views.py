from django.db import transaction
from django.db.models import Count, Prefetch, Q
from django.db.models.functions import Substr
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import mixins, serializers, status, viewsets
from rest_framework.pagination import PageNumberPagination
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import MethodNotAllowed, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog, Membership, MembershipGroup, PermissionGroup, ProfessionalLicense
from accounts.models import MinistryGovernorateScope, User
from accounts.governorate_access import SCOPE_PERMISSIONS, allowed_governorates, require_governorate
from clinical.models import ClinicalOrder, Diagnosis, Encounter
from core.context import set_current_user_id, set_is_ministry_staff
from core.models import Department, Organization, FacilityType, Governorate
from ministry.permissions import IsMinistryStaff
from ministry.serializers import (
    OrganizationSummarySerializer,
    ProfessionalLicenseSerializer,
)
from core.serializers import OrganizationWriteSerializer
from core.serializers import FacilityTypeSerializer, GovernorateSerializer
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


class FacilityTypeViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = FacilityType.objects.all()
    serializer_class = FacilityTypeSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        return FacilityType.objects.all().order_by('name', 'id')

    def list(self, request, *args, **kwargs):
        self.require_permission('facility_types.view')
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        self.require_permission('facility_types.view')
        return super().retrieve(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        self.require_permission('facility_types.create')
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self.require_permission('facility_types.update')
        return super().update(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self.require_permission('facility_types.update')
        return super().partial_update(request, *args, **kwargs)

    def destroy(self, request, *args, **kwargs):
        self.require_permission('facility_types.delete')
        obj = self.get_object()
        if Organization.all_objects.filter(org_type=obj.code).exists():
            raise PermissionDenied('A facility type used by existing organizations cannot be deleted. Disable it instead.')
        if obj.is_system:
            raise PermissionDenied('System facility types cannot be deleted.')
        self.audit('DELETE', 'facility_type', obj, {'code': obj.code, 'name': obj.name})
        return super().destroy(request, *args, **kwargs)

    def get_permissions(self):
        return [permission() for permission in self.permission_classes]

    def perform_create(self, serializer):
        obj = serializer.save()
        self.audit('CREATE', 'facility_type', obj, {'code': obj.code, 'name': obj.name})

    def perform_update(self, serializer):
        obj = serializer.save()
        self.audit('UPDATE', 'facility_type', obj, {'code': obj.code, 'name': obj.name, 'is_active': obj.is_active})

    def require_permission(self, code):
        if self.request.user.is_superuser:
            return
        from accounts.models import Membership
        memberships = Membership.objects.filter(
            user=self.request.user, is_active=True, deleted_at__isnull=True,
            membership_groups__permission_group__organization__isnull=True,
            membership_groups__permission_group__deleted_at__isnull=True,
        ).distinct()
        membership = memberships.first()
        permissions = membership.get_effective_permissions() if membership else {}
        if not permissions.get(code, False):
            raise PermissionDenied(f'{code} permission is required.')


class GovernorateViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = Governorate.objects.all()
    serializer_class = GovernorateSerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    require_permission = FacilityTypeViewSet.require_permission

    def list(self, request, *args, **kwargs):
        if not request.user.is_superuser:
            names = set()
            for permission in SCOPE_PERMISSIONS:
                names.update(allowed_governorates(request.user, permission))
            return Response(GovernorateSerializer(self.get_queryset().filter(name__in=names), many=True).data)
        self.require_permission('ministry.view')
        return super().list(request, *args, **kwargs)

    def retrieve(self, request, *args, **kwargs):
        self.require_permission('ministry.view')
        return super().retrieve(request, *args, **kwargs)

    def create(self, request, *args, **kwargs):
        self.require_permission('organizations.manage')
        return super().create(request, *args, **kwargs)

    def partial_update(self, request, *args, **kwargs):
        self.require_permission('organizations.manage')
        return super().partial_update(request, *args, **kwargs)

    @transaction.atomic
    def perform_create(self, serializer):
        instance = serializer.save()
        self.audit('CREATE', 'governorate', instance, {'name': instance.name})

    @transaction.atomic
    def perform_update(self, serializer):
        previous_name = serializer.instance.name
        instance = serializer.save()
        if previous_name != instance.name:
            Organization.objects.filter(governorate=previous_name).update(governorate=instance.name)
        self.audit('UPDATE', 'governorate', instance, {'name': instance.name, 'is_active': instance.is_active})


class GovernorateScopeSerializer(serializers.ModelSerializer):
    class Meta:
        model = MinistryGovernorateScope
        fields = ['id', 'user', 'governorate', 'permissions', 'is_active']
        read_only_fields = ['id']

    def validate_permissions(self, value):
        if not isinstance(value, dict) or set(value) - SCOPE_PERMISSIONS or any(type(v) is not bool for v in value.values()):
            raise serializers.ValidationError('صلاحيات النطاق غير صالحة.')
        return value

    def validate_user(self, user):
        if not user.is_ministry_staff or not user.is_active or user.is_superuser:
            raise serializers.ValidationError('اختر موظف وزارة نشطًا من غير المديرين الأعلى.')
        return user


class GovernorateScopeViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = MinistryGovernorateScope.objects.all()
    serializer_class = GovernorateScopeSerializer
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not request.user.is_superuser:
            raise PermissionDenied('إدارة النطاقات متاحة للمدير الأعلى.')

    def perform_create(self, serializer):
        instance = serializer.save()
        self.audit('CREATE', 'governorate_scope', instance)

    def perform_update(self, serializer):
        instance = serializer.save()
        self.audit('UPDATE', 'governorate_scope', instance)

    def perform_destroy(self, instance):
        instance.is_active = False
        instance.save(update_fields=['is_active'])
        self.audit('UPDATE', 'governorate_scope', instance, {'is_active': False})


class ScopeOptionsViewSet(MinistryViewMixin, viewsets.ViewSet):
    def list(self, request):
        if not request.user.is_superuser:
            raise PermissionDenied()
        users = User.all_objects.filter(is_ministry_staff=True, is_superuser=False, is_active=True, deleted_at__isnull=True)
        return Response({
            'users': list(users.values('id', 'full_name', 'username')),
            'governorates': list(Governorate.objects.values('id', 'name', 'is_active')),
            'permissions': sorted(SCOPE_PERMISSIONS),
        })


class ManagerAssignmentSerializer(serializers.Serializer):
    email = serializers.EmailField()


class ManagerRevocationSerializer(serializers.Serializer):
    membership_id = serializers.IntegerField(min_value=1)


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
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']

    def get_queryset(self):
        queryset = Organization.objects.filter(deleted_at__isnull=True)
        permission = 'facilities.update' if self.action in {'update', 'partial_update'} else 'facilities.view'
        names = allowed_governorates(self.request.user, permission)
        return queryset if names is None else queryset.filter(governorate__in=names)

    def check_scope_parent(self, organization):
        parent = organization.parent
        if not self.request.user.is_superuser and parent and parent.governorate != organization.governorate:
            if parent.org_type != 'hq' or parent.governorate:
                raise PermissionDenied('الجهة الأم خارج المحافظة المسموحة.')

    def get_serializer_class(self):
        if self.action in {'create', 'update', 'partial_update'}:
            return OrganizationWriteSerializer
        return self.serializer_class

    def manager_facility(self, permission, lock=False):
        names = allowed_governorates(self.request.user, permission)
        queryset = Organization.objects.filter(deleted_at__isnull=True)
        if names is not None:
            queryset = queryset.filter(governorate__in=names)
        if lock:
            queryset = queryset.select_for_update()
        return get_object_or_404(queryset, pk=self.kwargs['pk'])

    def manager_group(self):
        group = PermissionGroup.objects.filter(
            organization__isnull=True, is_system=True, deleted_at__isnull=True, name='مسؤول المنشأة',
        ).order_by('pk').first()
        if group is None:
            raise ValidationError({'detail': 'مجموعة مسؤول المنشأة غير مهيأة.'})
        return group

    @action(detail=True, methods=['get', 'post', 'delete'], url_path='managers')
    def managers(self, request, pk=None):
        if request.method in {'GET', 'HEAD'}:
            facility = self.manager_facility('managers.view')
            group = self.manager_group()
            members = Membership.objects.filter(
                organization=facility, is_active=True, deleted_at__isnull=True,
                user__is_active=True, user__deleted_at__isnull=True,
                membership_groups__permission_group=group,
            ).select_related('user').distinct()
            return Response([{
                'membership_id': member.pk, 'name': member.user.full_name, 'email': member.user.email,
            } for member in members])

        with transaction.atomic():
            if request.method == 'POST':
                facility = self.manager_facility('managers.assign', lock=True)
                if not facility.is_active:
                    raise ValidationError({'detail': 'المنشأة معطّلة.'})
                serializer = ManagerAssignmentSerializer(data=request.data)
                serializer.is_valid(raise_exception=True)
                user = User.objects.filter(
                    email__iexact=serializer.validated_data['email'], is_active=True, deleted_at__isnull=True,
                    is_ministry_staff=False, is_superuser=False,
                ).first()
                if user is None:
                    raise ValidationError({'email': 'لم يُعثر على حساب منشأة نشط بهذا البريد.'})
                group = self.manager_group()
                member = Membership.objects.filter(user=user, organization=facility, deleted_at__isnull=True).first()
                if member and not member.is_active:
                    raise ValidationError({'detail': 'عضوية المستخدم في المنشأة معطّلة. فعّلها من إدارة الحسابات أولًا.'})
                if member is None:
                    member = Membership.objects.create(user=user, organization=facility, is_primary=False)
                _, created = MembershipGroup.objects.get_or_create(membership=member, permission_group=group)
                if created:
                    self.audit('CREATE', 'facility_manager', facility, {'membership_id': member.pk, 'user_id': user.pk})
                return Response({'membership_id': member.pk, 'name': user.full_name, 'email': user.email})

            facility = self.manager_facility('managers.revoke', lock=True)
            serializer = ManagerRevocationSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            group = self.manager_group()
            member = get_object_or_404(
                Membership, pk=serializer.validated_data['membership_id'], organization=facility, deleted_at__isnull=True,
            )
            deleted, _ = MembershipGroup.objects.filter(membership=member, permission_group=group).delete()
            if not deleted:
                raise ValidationError({'detail': 'لا يملك هذا الموظف دور مدير المنشأة.'})
            self.audit('DELETE', 'facility_manager', facility, {'membership_id': member.pk, 'user_id': member.user_id})
            return Response(status=status.HTTP_204_NO_CONTENT)

    @transaction.atomic
    def perform_create(self, serializer):
        require_governorate(self.request.user, 'facilities.create', serializer.validated_data.get('governorate', ''))
        organization = serializer.save()
        self.check_scope_parent(organization)
        self.audit(
            'CREATE',
            'organization',
            organization,
            {'name': organization.name, 'org_type': organization.org_type},
        )

    @transaction.atomic
    def perform_update(self, serializer):
        require_governorate(self.request.user, 'facilities.update', serializer.instance.governorate)
        require_governorate(self.request.user, 'facilities.update', serializer.validated_data.get('governorate', serializer.instance.governorate))
        organization = serializer.save()
        self.check_scope_parent(organization)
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
            self.get_queryset().filter(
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
        if not request.user.is_superuser:
            for node in nodes.values():
                node['memberships'] = []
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
        organization = get_object_or_404(self.get_queryset().filter(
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
        ), pk=kwargs['pk'])
        self.audit('READ', 'organization', organization)
        data = self.get_serializer(organization).data
        if not request.user.is_superuser:
            data['memberships'] = []
        return Response(data)


def scoped_licenses(user, permission):
    queryset = ProfessionalLicense.objects.select_related('user', 'user__organization', 'organization', 'department')
    names = allowed_governorates(user, permission)
    if names is not None:
        queryset = queryset.filter(
            Q(organization__governorate__in=names) |
            Q(organization__isnull=True, user__organization__governorate__in=names)
        )
    return queryset.filter(user__deleted_at__isnull=True)


def filter_licenses(queryset, params):
    search = params.get('search', '').strip()
    if search:
        queryset = queryset.filter(
            Q(license_number__icontains=search) | Q(specialty__icontains=search) |
            Q(issuing_authority__icontains=search) | Q(user__full_name__icontains=search) |
            Q(user__email__icontains=search) | Q(organization__name__icontains=search)
        )
    status_filter = params.get('status')
    if status_filter in {'active', 'suspended', 'expired', 'revoked'}:
        queryset = queryset.filter(status=status_filter)
    organization_id = params.get('organization')
    if organization_id:
        if not organization_id.isdecimal():
            raise ValidationError({'organization': 'معرّف المنشأة غير صالح.'})
        queryset = queryset.filter(organization_id=organization_id)
    governorate = params.get('governorate', '').strip()
    if governorate:
        queryset = queryset.filter(
            Q(organization__governorate=governorate) |
            Q(organization__isnull=True, user__organization__governorate=governorate)
        )
    provider_type = params.get('provider_type', '').strip()
    if provider_type:
        queryset = queryset.filter(specialty__icontains=provider_type)
    ordering = params.get('ordering', '-created_at')
    allowed_ordering = {'created_at', 'expires_at', 'status', 'license_number', 'specialty'}
    return queryset.order_by(ordering if ordering.lstrip('-') in allowed_ordering else '-created_at', 'pk')


class LicensePagination(PageNumberPagination):
    page_size = 25
    page_size_query_param = 'page_size'
    max_page_size = 100


class ProfessionalDirectoryViewSet(MinistryViewMixin, viewsets.ReadOnlyModelViewSet):
    serializer_class = ProfessionalLicenseSerializer
    pagination_class = LicensePagination
    queryset = ProfessionalLicense.objects.all()

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if allowed_governorates(request.user, 'professionals.view') == []:
            raise PermissionDenied('لا تملك صلاحية عرض الكوادر.')

    def get_queryset(self):
        return filter_licenses(scoped_licenses(self.request.user, 'professionals.view'), self.request.query_params)

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', 'ministry_professional_directory')
        return response


class LicenseCreateSerializer(serializers.Serializer):
    user_email = serializers.EmailField()
    organization_id = serializers.PrimaryKeyRelatedField(
        source='organization', queryset=Organization.objects.filter(is_active=True, deleted_at__isnull=True),
    )
    department_id = serializers.PrimaryKeyRelatedField(
        source='department', queryset=Department.all_objects.filter(is_active=True, deleted_at__isnull=True),
        required=False, allow_null=True,
    )
    license_number = serializers.CharField(max_length=100)
    specialty = serializers.CharField(max_length=255)
    expires_at = serializers.DateField()
    issuing_authority = serializers.CharField(max_length=255)

    def validate(self, attrs):
        user = User.objects.filter(email__iexact=attrs.pop('user_email'), is_active=True, deleted_at__isnull=True).first()
        if not user:
            raise ValidationError({'user_email': 'المستخدم غير موجود أو غير نشط.'})
        department = attrs.get('department')
        if department and department.organization_id != attrs['organization'].pk:
            raise ValidationError({'department_id': 'القسم لا يتبع المنشأة المحددة.'})
        if ProfessionalLicense.objects.filter(license_number=attrs['license_number']).exists():
            raise ValidationError({'license_number': 'رقم الترخيص مسجل مسبقًا.'})
        attrs['user'] = user
        return attrs

    def create(self, validated_data):
        return ProfessionalLicense.objects.create(**validated_data)


class ProfessionalLicenseViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    queryset = ProfessionalLicense.objects.select_related('user', 'user__organization', 'organization', 'department').all()
    serializer_class = ProfessionalLicenseSerializer
    http_method_names = ['get', 'post', 'patch', 'head', 'options']

    pagination_class = LicensePagination

    def get_serializer_class(self):
        return LicenseCreateSerializer if self.action == 'create' else self.serializer_class

    @transaction.atomic
    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        organization = serializer.validated_data['organization']
        require_governorate(request.user, 'licenses.create', organization.governorate)
        record = serializer.save(status='suspended')
        self.audit('CREATE', 'professional_license', record, {'organization_id': organization.pk})
        return Response(ProfessionalLicenseSerializer(record).data, status=status.HTTP_201_CREATED)

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        permissions = {
            'list': 'licenses.view', 'retrieve': 'licenses.view', 'create': 'licenses.create',
            'partial_update': 'licenses.update', 'verify': 'licenses.verify',
            'suspend': 'licenses.suspend', 'revoke': 'licenses.revoke', 'license_options': 'licenses.create',
        }
        permission = permissions.get(self.action)
        if permission and allowed_governorates(request.user, permission) == []:
            raise PermissionDenied('لا تملك صلاحية هذه العملية.')

    def get_queryset(self):
        permission = {
            'partial_update': 'licenses.update', 'verify': 'licenses.verify',
            'suspend': 'licenses.suspend', 'revoke': 'licenses.revoke',
        }.get(self.action, 'licenses.view')
        return filter_licenses(scoped_licenses(self.request.user, permission), self.request.query_params)

    @action(detail=False, methods=['get'], url_path='options')
    def license_options(self, request):
        names = allowed_governorates(request.user, 'licenses.create')
        organizations = Organization.objects.filter(is_active=True, deleted_at__isnull=True)
        if names is not None:
            organizations = organizations.filter(governorate__in=names)
        return Response(list(organizations.order_by('name').values('id', 'name', 'governorate')))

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


def descendant_ids(root_id, parent_pairs):
    children = {}
    for pk, parent_id in parent_pairs:
        children.setdefault(parent_id, []).append(pk)
    found = {root_id}
    pending = [root_id]
    while pending:
        for child_id in children.get(pending.pop(), []):
            if child_id not in found:
                found.add(child_id)
                pending.append(child_id)
    return found


def statistics_governorate_name(governorate_id, names):
    if not governorate_id or not governorate_id.isdecimal():
        raise ValidationError({'governorate': 'معرّف المحافظة غير صالح.'})
    governorate = Governorate.objects.filter(pk=governorate_id, is_active=True).first()
    if governorate is None:
        raise ValidationError({'governorate': 'المحافظة غير متاحة.'})
    if names is not None and governorate.name not in names:
        raise PermissionDenied('لا تملك صلاحية عرض إحصاءات هذه المحافظة.')
    return governorate.name


class MinistryStatisticsView(MinistryViewMixin, viewsets.ViewSet):
    @action(detail=False, methods=['get'], url_path='districts')
    def districts(self, request):
        names = allowed_governorates(request.user, 'statistics.view')
        if names == []:
            raise PermissionDenied('لا تملك صلاحية عرض الإحصاءات.')
        name = statistics_governorate_name(request.query_params.get('governorate'), names)
        districts = Organization.objects.filter(
            governorate=name, org_type='district', is_active=True, deleted_at__isnull=True,
        ).order_by('name', 'id').values('id', 'name')
        return Response(list(districts))

    def list(self, request):
        require_governorate_permission = allowed_governorates(request.user, 'statistics.view')
        if require_governorate_permission == []:
            raise PermissionDenied('لا تملك صلاحية عرض الإحصاءات.')
        organization_id = request.query_params.get('organization')
        governorate_id = request.query_params.get('governorate')
        district_id = request.query_params.get('district')
        scoped_organizations = Organization.objects.filter(
            deleted_at__isnull=True,
        )
        names = require_governorate_permission
        if names is not None:
            scoped_organizations = scoped_organizations.filter(governorate__in=names)
        if governorate_id is not None:
            name = statistics_governorate_name(governorate_id, names)
            scoped_organizations = scoped_organizations.filter(governorate=name)
        if district_id is not None:
            if governorate_id is None or not district_id.isdecimal():
                raise ValidationError({'district': 'اختر محافظة ومنطقة صحية صالحتين.'})
            if not scoped_organizations.filter(pk=district_id, org_type='district', is_active=True).exists():
                raise PermissionDenied('المنطقة غير متاحة ضمن المحافظة المحددة.')
            ids = descendant_ids(int(district_id), scoped_organizations.values_list('pk', 'parent_id'))
            scoped_organizations = scoped_organizations.filter(pk__in=ids)
        if organization_id:
            if not organization_id.isdecimal():
                raise ValidationError({'organization': 'معرّف المنشأة غير صالح.'})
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
        if names is not None or governorate_id is not None or district_id is not None:
            permitted_ids = scoped_organizations.values('pk')
            diagnosis_queryset = diagnosis_queryset.filter(organization_id__in=permitted_ids)
            encounter_queryset = encounter_queryset.filter(organization_id__in=permitted_ids)
            lab_queryset = lab_queryset.filter(organization_id__in=permitted_ids)
            admission_queryset = admission_queryset.filter(organization_id__in=permitted_ids)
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
