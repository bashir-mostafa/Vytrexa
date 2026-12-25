from django.db import connection, transaction
from django.db.models import Count, Exists, OuterRef, Prefetch, Q, Subquery
from django.db.models.functions import Substr
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import mixins, serializers, status, viewsets
from config.pagination import TablePagination
from rest_framework.decorators import action, api_view, permission_classes
from rest_framework.exceptions import MethodNotAllowed, PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView
from rest_framework.response import Response

from accounts.models import AuditLog, Membership, MembershipGroup, PermissionGroup, ProfessionalLicense
from accounts.models import MinistryGovernorateScope, User
from accounts.governorate_access import SCOPE_PERMISSIONS, allowed_governorates, require_governorate
from clinical.models import ClinicalOrder, Diagnosis, Encounter
from core.context import set_current_user_id, set_is_ministry_staff
from core.models import Department, DepartmentTemplate, Organization, FacilityType, Governorate
from core.department_templates import assign_department, department_name_key
from core.audit_changes import snapshot_fields, changed_fields, ORGANIZATION_AUDIT_FIELDS
from ministry.permissions import IsMinistryStaff
from ministry.serializers import (
    OrganizationSummarySerializer,
    ProfessionalLicenseSerializer,
)
from core.serializers import OrganizationWriteSerializer
from core.serializers import FacilityTypeSerializer, GovernorateSerializer
from operations.models import Bed, BedAdmission, EmergencyVisit, SurgeryBooking, ImagingReport, CareReferral
from core.models import MedicalSpecialty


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


class MedicalSpecialtyViewSet(MinistryViewMixin, viewsets.ModelViewSet):
    http_method_names = ['get', 'post', 'patch', 'head', 'options']
    queryset = MedicalSpecialty.objects.all()

    class SpecialtySerializer(serializers.ModelSerializer):
        class Meta:
            model = MedicalSpecialty
            fields = ['id', 'name', 'is_active']

    serializer_class = SpecialtySerializer

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        permission = {'list': 'specialties.view', 'retrieve': 'specialties.view',
                      'create': 'specialties.create', 'partial_update': 'specialties.update'}.get(self.action)
        can_select = self.action == 'list' and request.query_params.get('active') == '1' and any(
            allowed_governorates(request.user, code) != [] for code in ('licenses.view', 'licenses.create', 'licenses.update')
        )
        if permission and not can_select and allowed_governorates(request.user, permission) == []:
            raise PermissionDenied('لا تملك صلاحية هذه العملية.')

    def get_queryset(self):
        qs = MedicalSpecialty.objects.all()
        if self.action == 'list' and self.request.query_params.get('active') == '1':
            qs = qs.filter(is_active=True)
        return qs

    def perform_create(self, serializer):
        obj = serializer.save()
        self.audit('CREATE', 'medical_specialty', obj)

    def perform_update(self, serializer):
        obj = serializer.save()
        self.audit('UPDATE', 'medical_specialty', obj)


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
        fields = ('name', 'description', 'default_modules', 'allowed_modules', 'is_active')
        before = snapshot_fields(serializer.instance, fields)
        obj = serializer.save()
        self.audit('UPDATE', 'facility_type', obj, changed_fields(before, snapshot_fields(obj, fields)))

    def require_permission(self, code):
        if self.request.user.is_superuser:
            return
        if code in SCOPE_PERMISSIONS:
            if not allowed_governorates(self.request.user, code):
                raise PermissionDenied(f'{code} permission is required.')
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
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']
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
    def destroy(self, request, *args, **kwargs):
        self.require_permission('organizations.manage')
        instance = self.get_object()
        with connection.cursor() as cursor:
            cursor.execute('SELECT 1 FROM public.organization_scope_index WHERE governorate = %s LIMIT 1', [instance.name])
            used = cursor.fetchone() is not None
        if used or MinistryGovernorateScope.objects.filter(governorate=instance).exists():
            raise ValidationError({'detail': 'المحافظة مرتبطة بجهات أو نطاقات صلاحيات. يمكن إلغاء تفعيلها.'})
        self.audit('DELETE', 'governorate', instance, {'name': instance.name})
        instance.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)

    @transaction.atomic
    def perform_create(self, serializer):
        instance = serializer.save()
        self.audit('CREATE', 'governorate', instance, {'name': instance.name})

    @transaction.atomic
    def perform_update(self, serializer):
        previous_name = serializer.instance.name
        fields = ('name', 'is_active')
        before = snapshot_fields(serializer.instance, fields)
        instance = serializer.save()
        if previous_name != instance.name:
            Organization.objects.filter(governorate=previous_name).update(governorate=instance.name)
        self.audit('UPDATE', 'governorate', instance, changed_fields(before, snapshot_fields(instance, fields)))


class GovernorateScopeSerializer(serializers.ModelSerializer):
    class Meta:
        model = MinistryGovernorateScope
        fields = ['id', 'user', 'governorate', 'permissions', 'is_active']
        read_only_fields = ['id']

    def validate_permissions(self, value):
        if not isinstance(value, dict) or set(value) - SCOPE_PERMISSIONS or any(type(v) is not bool for v in value.values()):
            raise serializers.ValidationError('صلاحيات النطاق غير صالحة.')
        if (value.get('users.password.reset') and not value.get('users.manage')) or (value.get('users.manage') and not value.get('users.view')):
            raise serializers.ValidationError('فعّل عرض الحسابات ثم إدارتها قبل إعادة تعيين كلمة المرور.')
        if (value.get('specialties.create') or value.get('specialties.update')) and not value.get('specialties.view'):
            raise serializers.ValidationError('فعّل عرض الاختصاصات الطبية أولًا.')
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

    @transaction.atomic
    def perform_destroy(self, instance):
        self.audit('DELETE', 'governorate_scope', instance, {
            'user_id': instance.user_id, 'governorate_id': instance.governorate_id,
            'permissions': instance.permissions,
        })
        instance.delete()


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
    email = serializers.EmailField(required=False)
    user_id = serializers.IntegerField(min_value=1, required=False)

    def validate(self, attrs):
        if len(attrs) != 1:
            raise ValidationError('اختر حسابًا واحدًا.')
        return attrs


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
        permission = ('facilities.delete' if self.action == 'destroy' else
                      'facilities.update' if self.action in {'update', 'partial_update'} else 'facilities.view')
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

    def manager_candidates(self, facility):
        memberships = Membership.objects.filter(user_id=OuterRef('pk'), deleted_at__isnull=True)
        local = memberships.filter(organization=facility)
        active = memberships.filter(is_active=True, organization__deleted_at__isnull=True,
                                    organization__is_active=True)
        names = allowed_governorates(self.request.user, 'users.view')
        if names is not None:
            active = active.filter(Q(organization=facility) | Q(organization__governorate__in=names))
        return User.objects.filter(
            is_active=True, deleted_at__isnull=True, is_ministry_staff=False, is_superuser=False,
        ).annotate(
            local=Exists(local.filter(is_active=True)),
            workplace=Subquery(active.order_by('-is_primary', 'pk').values('organization__name')[:1]),
        ).filter(Exists(active)).exclude(Exists(local.filter(is_active=False))).exclude(
            Exists(local.filter(membership_groups__permission_group=self.manager_group()))
        ).order_by('-local', 'full_name', 'pk')

    @action(detail=True, methods=['get', 'post', 'delete'], url_path='managers')
    def managers(self, request, pk=None):
        if request.method in {'GET', 'HEAD'}:
            if request.query_params.get('candidates') == '1':
                facility = self.manager_facility('managers.assign')
                if not facility.is_active:
                    raise ValidationError({'detail': 'المنشأة معطّلة.'})
                users = self.manager_candidates(facility)
                query = request.query_params.get('search', '').strip()[:255]
                if query:
                    users = users.filter(Q(full_name__icontains=query) | Q(email__icontains=query)
                                         | Q(username__icontains=query))
                page = serializers.IntegerField(min_value=1, max_value=1000000).run_validation(
                    request.query_params.get('page', '1'))
                start = (page - 1) * 10
                rows = list(users.values('id', 'full_name', 'email', 'local', 'workplace')[start:start + 11])
                return Response({'results': rows[:10], 'more': len(rows) > 10})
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
                values = serializer.validated_data
                lookup = {'pk': values['user_id']} if 'user_id' in values else {'email__iexact': values['email']}
                user = self.manager_candidates(facility).filter(**lookup).first()
                if user is None:
                    raise ValidationError({'detail': 'الحساب غير متاح للتعيين أو لديه دور المدير بالفعل.'})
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
        before = snapshot_fields(serializer.instance, ORGANIZATION_AUDIT_FIELDS)
        organization = serializer.save()
        self.check_scope_parent(organization)
        self.audit(
            'UPDATE',
            'organization',
            organization,
            changed_fields(before, snapshot_fields(organization, ORGANIZATION_AUDIT_FIELDS)),
        )

    @transaction.atomic
    def partial_update(self, request, *args, **kwargs):
        if set(request.data) != {'is_active'}:
            return super().partial_update(request, *args, **kwargs)
        organization = get_object_or_404(self.get_queryset().select_for_update(), pk=kwargs['pk'])
        require_governorate(request.user, 'facilities.update', organization.governorate)
        active = serializers.BooleanField().run_validation(request.data['is_active'])
        previous = organization.is_active
        organization.is_active = active
        organization.save(update_fields=['is_active', 'updated_at'])
        self.audit('UPDATE', 'organization', organization, {'before': {'is_active': previous}, 'after': {'is_active': active}})
        return Response({'id': organization.pk, 'is_active': active})

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        organization = get_object_or_404(self.get_queryset().select_for_update(), pk=kwargs['pk'])
        require_governorate(request.user, 'facilities.delete', organization.governorate)
        # The scope index also reveals the existence of children outside the
        # caller's visible scope. Never delete a parent with hidden children.
        with connection.cursor() as cursor:
            cursor.execute('SELECT organization_id FROM public.organization_scope_index WHERE parent_id = %s', [organization.pk])
            child_ids = [row[0] for row in cursor.fetchall()]
        deleted_ids = set(Organization.objects.filter(
            pk__in=child_ids, deleted_at__isnull=False,
        ).values_list('pk', flat=True))
        if any(child_id not in deleted_ids for child_id in child_ids):
            raise ValidationError({'detail': 'احذف الجهات التابعة أو انقلها أولًا.'})
        organization.is_active = False
        organization.deleted_at = timezone.now()
        organization.save(update_fields=['is_active', 'deleted_at', 'updated_at'])
        self.audit('DELETE', 'organization', organization, {'name': organization.name, 'soft_delete': True})
        return Response(status=status.HTTP_204_NO_CONTENT)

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
        children = self.get_queryset().filter(
            parent_id=organization.pk, deleted_at__isnull=True,
        ).order_by('name', 'id')
        data['children'] = [{
            'id': child.pk,
            'name': child.name,
            'org_type': child.org_type,
            'governorate': child.governorate,
            'status': 'active' if child.is_active else 'inactive',
        } for child in children]
        data['can_view_members'] = request.user.is_superuser
        if not request.user.is_superuser:
            data['memberships'] = []
        return Response(data)


class MinistryDepartmentListView(MinistryViewMixin, APIView):
    """Department directory limited to the caller's facility-view scope."""
    def get(self, request):
        names = allowed_governorates(request.user, 'facilities.view')
        rows = Department.all_objects.filter(
            deleted_at__isnull=True, organization__deleted_at__isnull=True,
        ).select_related('organization')
        if names is not None:
            rows = rows.filter(organization__governorate__in=names)
        organization_id = request.query_params.get('organization_id', '')
        if organization_id:
            if not organization_id.isdecimal():
                raise ValidationError({'organization_id': 'معرّف المنشأة غير صالح.'})
            rows = rows.filter(organization_id=organization_id)
        template_id = request.query_params.get('template_id', '')
        if template_id:
            if not template_id.isdecimal():
                raise ValidationError({'template_id': 'معرّف القسم غير صالح.'})
            rows = rows.filter(template_id=template_id)
        search = request.query_params.get('search', '').strip()
        if search:
            rows = rows.filter(Q(name__icontains=search) | Q(code__icontains=search) |
                               Q(organization__name__icontains=search))
        ordering = request.query_params.get('ordering', 'name')
        if ordering.lstrip('-') not in {'name', 'code', 'organization__name', 'is_active'}:
            ordering = 'name'
        rows = rows.order_by(ordering, 'id')
        paginator = TablePagination()
        page = paginator.paginate_queryset(rows, request, view=self)
        return paginator.get_paginated_response([{
            'id': row.pk, 'name': row.name, 'code': row.code, 'is_active': row.is_active,
            'organization_id': row.organization_id, 'organization_name': row.organization.name,
            'governorate': row.organization.governorate,
        } for row in page])


class MinistryDepartmentDetailView(MinistryViewMixin, APIView):
    @transaction.atomic
    def patch(self, request, pk):
        department = get_object_or_404(Department.all_objects.select_for_update(), pk=pk, deleted_at__isnull=True)
        require_governorate(request.user, 'facilities.update', department.organization.governorate)
        if set(request.data) != {'is_active'}:
            raise ValidationError('يمكن تعديل حالة القسم فقط من هذه الصفحة.')
        department.is_active = serializers.BooleanField().run_validation(request.data['is_active'])
        department.save(update_fields=['is_active', 'updated_at'])
        self.audit('UPDATE', 'department', department, {'is_active': department.is_active})
        return Response({'id': department.pk, 'is_active': department.is_active})

    @transaction.atomic
    def delete(self, request, pk):
        department = get_object_or_404(Department.all_objects.select_for_update(), pk=pk, deleted_at__isnull=True)
        require_governorate(request.user, 'facilities.delete', department.organization.governorate)
        department.is_active = False
        department.deleted_at = timezone.now()
        department.save(update_fields=['is_active', 'deleted_at', 'updated_at'])
        self.audit('DELETE', 'department', department, {'soft_delete': True})
        return Response(status=status.HTTP_204_NO_CONTENT)


class DepartmentTemplateView(MinistryViewMixin, APIView):
    def get(self, request, pk=None):
        if pk is not None:
            raise MethodNotAllowed('GET')
        names = allowed_governorates(request.user, 'facilities.view')
        if names == []:
            raise PermissionDenied('لا تملك صلاحية عرض الأقسام.')
        assignments = Department.all_objects.filter(deleted_at__isnull=True)
        if names is not None:
            assignments = assignments.filter(organization__governorate__in=names)
        counts = dict(assignments.exclude(template_id=None).values('template_id').annotate(
            total=Count('id'),
        ).values_list('template_id', 'total'))
        can_create = request.user.is_superuser or bool(allowed_governorates(request.user, 'facilities.update'))
        return Response({
            'can_create': can_create, 'can_rename': request.user.is_superuser,
            'results': [{'id': row.pk, 'name': row.name, 'is_active': row.is_active, 'assignment_count': counts.get(row.pk, 0)}
                        for row in DepartmentTemplate.objects.filter(deleted_at__isnull=True)],
        })

    def post(self, request, pk=None):
        if pk is not None:
            raise MethodNotAllowed('POST')
        if not request.user.is_superuser and not allowed_governorates(request.user, 'facilities.update'):
            raise PermissionDenied('لا تملك صلاحية إضافة أسماء الأقسام.')
        name = ' '.join(str(request.data.get('name', '')).split())
        key = department_name_key(name)
        if not name or len(name) > 255 or len(key) > 255:
            raise ValidationError({'name': 'أدخل اسم قسم صالحًا.'})
        template, created = DepartmentTemplate.objects.get_or_create(normalized_name=key, defaults={'name': name})
        if not created:
            if template.deleted_at is None:
                raise ValidationError({'name': 'اسم القسم موجود مسبقًا.'})
            if not request.user.is_superuser:
                raise PermissionDenied('استعادة الاسم المحذوف متاحة لمدير النظام الأعلى.')
            template.deleted_at = None
            template.is_active = True
            template.save(update_fields=['deleted_at', 'is_active'])
            self.audit('UPDATE', 'department_template', template, {'restored': True})
            return Response({'id': template.pk, 'name': template.name})
        self.audit('CREATE', 'department_template', template, {'name': name})
        return Response({'id': template.pk, 'name': template.name}, status=201)

    @transaction.atomic
    def patch(self, request, pk):
        if not request.user.is_superuser:
            raise PermissionDenied('تعديل الاسم المشترك متاح لمدير النظام الأعلى.')
        template = get_object_or_404(DepartmentTemplate.objects.select_for_update(), pk=pk, deleted_at__isnull=True)
        if set(request.data) == {'is_active'}:
            template.is_active = serializers.BooleanField().run_validation(request.data['is_active'])
            template.save(update_fields=['is_active'])
            self.audit('UPDATE', 'department_template', template, {'is_active': template.is_active})
            return Response({'id': template.pk, 'name': template.name, 'is_active': template.is_active})
        name = ' '.join(str(request.data.get('name', '')).split())
        key = department_name_key(name)
        if not name or len(name) > 255 or len(key) > 255:
            raise ValidationError({'name': 'أدخل اسم قسم صالحًا.'})
        if DepartmentTemplate.objects.exclude(pk=pk).filter(normalized_name=key).exists():
            raise ValidationError({'name': 'اسم القسم موجود مسبقًا.'})
        template.name, template.normalized_name = name, key
        template.save()
        Department.all_objects.filter(template=template).update(name=name)
        self.audit('UPDATE', 'department_template', template, {'name': name})
        return Response({'id': template.pk, 'name': template.name})

    @transaction.atomic
    def delete(self, request, pk):
        if not request.user.is_superuser:
            raise PermissionDenied('حذف الاسم المشترك متاح لمدير النظام الأعلى.')
        template = get_object_or_404(DepartmentTemplate.objects.select_for_update(), pk=pk, deleted_at__isnull=True)
        template.is_active = False
        template.deleted_at = timezone.now()
        template.save(update_fields=['is_active', 'deleted_at'])
        self.audit('DELETE', 'department_template', template, {'name': template.name, 'soft_delete': True})
        return Response(status=status.HTTP_204_NO_CONTENT)


class DepartmentTemplateAssignView(MinistryViewMixin, APIView):
    @transaction.atomic
    def post(self, request, pk):
        template = get_object_or_404(DepartmentTemplate.objects.select_for_update(), pk=pk, is_active=True, deleted_at__isnull=True)
        ids = request.data.get('organization_ids')
        if not isinstance(ids, list) or not ids or len(ids) > 100 or any(
            not isinstance(value, int) or isinstance(value, bool) or value <= 0 for value in ids
        ):
            raise ValidationError({'organization_ids': 'اختر منشأة واحدة على الأقل، حتى ١٠٠ منشأة.'})
        ids = sorted(set(ids))
        organizations = list(Organization.objects.select_for_update().filter(
            pk__in=ids, is_active=True, deleted_at__isnull=True,
        ).order_by('pk'))
        if len(organizations) != len(ids):
            raise PermissionDenied('إحدى المنشآت غير متاحة.')
        for organization in organizations:
            require_governorate(request.user, 'facilities.update', organization.governorate)
        created = 0
        for organization in organizations:
            department, is_new = assign_department(organization, template)
            created += int(is_new)
            if is_new:
                self.audit('CREATE', 'department', department, {'organization_id': organization.pk})
        return Response({'created': created, 'already_assigned': len(organizations) - created})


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
    ordering_fields = {
        'created_at': 'created_at', 'expires_at': 'expires_at', 'status': 'status',
        'license_number': 'license_number', 'specialty': 'specialty', 'user_name': 'user__full_name',
        'organization_name': 'organization__name', 'governorate': 'organization__governorate',
    }
    field = ordering.lstrip('-')
    ordering = (('-' if ordering.startswith('-') else '') + ordering_fields[field]) if field in ordering_fields else '-created_at'
    return queryset.order_by(ordering, 'pk')


class ProfessionalDirectoryViewSet(MinistryViewMixin, viewsets.ReadOnlyModelViewSet):
    serializer_class = ProfessionalLicenseSerializer
    pagination_class = TablePagination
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

    pagination_class = TablePagination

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
            'candidates': 'licenses.create',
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

    @action(detail=False, methods=['get'], url_path='candidates')
    def candidates(self, request):
        names = allowed_governorates(request.user, 'licenses.create')
        users = User.objects.filter(is_active=True, is_superuser=False, deleted_at__isnull=True)
        if names is not None:
            users = users.filter(organization__governorate__in=names)
        search = request.query_params.get('search', '').strip()[:200]
        if len(search) < 2:
            return Response([])
        users = users.filter(Q(email__icontains=search) | Q(full_name__icontains=search))
        return Response(list(users.order_by('email').values('id', 'email', 'full_name')[:30]))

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


def statistics_organizations(request):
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
    return scoped_organizations


class MinistryStatisticsView(MinistryViewMixin, viewsets.ViewSet):
    @action(detail=False, methods=['get'])
    def report(self, request):
        import csv
        from django.http import HttpResponse
        from ministry.insights import dashboard_insights

        insights = dashboard_insights(statistics_organizations(request))
        data = insights['scorecard']
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = 'attachment; filename="ministry-management-report.csv"'
        response.write('\ufeff')
        writer = csv.writer(response)
        def safe_text(value):
            return "'" + value if value.lstrip().startswith(('=', '+', '-', '@', '\t', '\r', '\n')) else value
        period = data['period']
        writer.writerow(['تقرير المؤشرات الرقابية'])
        writer.writerow(['بداية الفترة الحالية', period['start']])
        writer.writerow(['نهاية الفترة الحالية غير المشمولة', period['end_exclusive']])
        writer.writerow(['بداية الفترة السابقة', period['previous_start']])
        writer.writerow(['المنطقة الزمنية', period['timezone']])
        for key in ('governorate', 'district', 'organization'):
            value = request.query_params.get(key)
            if value:
                writer.writerow([{'governorate': 'معرّف المحافظة', 'district': 'معرّف المنطقة',
                                  'organization': 'معرّف المنشأة'}[key], value if value.isdecimal() else ''])
        writer.writerow(['المؤشر', 'الفترة الحالية', 'الفترة السابقة', 'التغير بالمئة'])
        for row in data['metrics']:
            writer.writerow([row['label'],
                             '' if row['current']['suppressed'] else row['current']['value'],
                             '' if row['previous']['suppressed'] else row['previous']['value'],
                             '' if row['change_percent'] is None else row['change_percent']])
        writer.writerow([])
        writer.writerow(['تعريف المؤشر', 'طريقة العد'])
        for row in data['metrics']:
            writer.writerow([row['label'], row['definition']])
        writer.writerow([])
        writer.writerow(['المؤشر', 'بداية الأسبوع', 'عدد السجلات'])
        for series in data['weekly_trends']:
            for week in series['weeks']:
                writer.writerow([series['label'], week['start'],
                                 '' if week['count']['suppressed'] else week['count']['value']])
        coverage = data['coverage']
        writer.writerow(['منشآت سريرية نشطة', coverage['eligible_facilities']])
        writer.writerow(['منشآت سجلت ٥ مرضى على الأقل', coverage['facilities_with_activity']])
        writer.writerow(['نسبة النشاط المسجل بالمئة', '' if coverage['percent'] is None else coverage['percent']])
        writer.writerow(['ملاحظة', 'الخانات الفارغة تشمل القيم المحجوبة أو غير القابلة للمقارنة. النشاط المسجل لا يقيس اكتمال الإبلاغ.'])
        writer.writerow([])
        writer.writerow(['المحافظة', 'الزيارات الحالية', 'الزيارات السابقة'])
        for region in data['regions']:
            writer.writerow([safe_text(region['name']),
                             '' if region['current']['suppressed'] else region['current']['value'],
                             '' if region['previous']['suppressed'] else region['previous']['value']])
        writer.writerow([])
        writer.writerow(['متابعة التشغيل وقت إعداد التقرير', 'القيمة'])
        operations = insights['operations']
        for key, label in (
            ('low_stock_batches', 'دفعات منخفضة المخزون'),
            ('expiring_batches', 'دفعات تنتهي خلال ٣٠ يومًا'),
            ('expired_batches', 'دفعات منتهية الصلاحية'),
            ('pending_orders', 'طلبات شراء قيد المتابعة'),
            ('total_beds', 'إجمالي الأسرة'),
            ('occupied_beds', 'الأسرة المشغولة'),
            ('occupancy_rate', 'نسبة إشغال الأسرة بالمئة'),
            ('maintenance_beds', 'أسرة للصيانة'),
            ('upcoming_appointments', 'مواعيد خلال ٧ أيام'),
            ('no_show_appointments', 'عدم حضور خلال ٣٠ يومًا'),
        ):
            value = operations[key]
            if isinstance(value, dict):
                value = None if value['suppressed'] else value['value']
            writer.writerow([label, '' if value is None else value])
        writer.writerow([])
        writer.writerow(['الأدوية الأكثر صرفًا خلال ٣٠ يومًا', 'الكمية المسجلة'])
        for drug in insights['drugs']:
            writer.writerow([safe_text(drug['name']), drug['quantity']])
        writer.writerow([])
        writer.writerow(['تنبيهات الرصد خلال ٧ أيام', 'عدد المرضى المسجلين', 'المتوسط الأسبوعي السابق', 'نوع الإشارة'])
        for disease in insights['diseases']:
            if disease['signal'] in ('review', 'new_activity'):
                writer.writerow([disease['code'], disease['current'],
                                 '' if disease['baseline_weekly'] is None else disease['baseline_weekly'],
                                 'ارتفاع للمراجعة' if disease['signal'] == 'review' else 'ظهور حديث للمراجعة'])
        writer.writerow(['تنبيه', 'الإشارات للمراجعة البشرية ولا تؤكد حدوث وباء.'])
        self.audit('READ', 'ministry_management_report')
        return response

    @action(detail=False, methods=['get'])
    def insights(self, request):
        from ministry.insights import dashboard_insights
        organizations = statistics_organizations(request)
        layer = request.query_params.get('layer')
        if layer == 'cases':
            from ministry.insights import surveillance_data
            data = surveillance_data(organizations, timezone.now(), regional_only=True)
            self.audit('READ', 'ministry_dashboard_insights')
            return Response(data)
        data = {'regional_diseases': []} if layer == 'sites' else dashboard_insights(organizations)
        facilities = (organizations.exclude(org_type='hq') if layer == 'sites' else
                      organizations.filter(is_active=True).exclude(org_type__in=['hq', 'directorate', 'district']))
        names = allowed_governorates(request.user, 'facilities.view')
        if names is not None:
            facilities = facilities.filter(governorate__in=names)
        fields = ['id', 'name', 'governorate', 'org_type', 'latitude', 'longitude']
        if layer == 'sites':
            fields.extend(['parent_id', 'is_active'])
        data['facilities'] = list(facilities.order_by('name', 'pk').values(*fields))
        if layer == 'sites':
            from core.health_districts import district_centers
            centers = district_centers()
            visible_ids = {row['id'] for row in data['facilities']}
            for row in data['facilities']:
                if row['org_type'] == 'district' and row['latitude'] is None:
                    row['map_center'] = centers.get((row['governorate'], row['name']))
                if row['parent_id'] not in visible_ids:
                    row['parent_id'] = None
        self.audit('READ', 'ministry_dashboard_insights')
        return Response(data)

    @action(detail=False, methods=['post'], url_path='ai-summary')
    def ai_summary(self, request):
        import json
        from urllib.error import URLError
        from urllib.request import Request, urlopen
        from django.conf import settings
        from ai_assistant.model_service import active_model
        from ministry.insights import dashboard_insights
        organizations = statistics_organizations(request)
        if request.data.get('map_only') is True:
            from ministry.insights import surveillance_data
            data = surveillance_data(organizations, timezone.now(), regional_only=True)
            rows = [row for row in data['regional_diseases']
                    if (not request.data.get('region') or row['governorate'] == request.data['region'])
                    and (not request.data.get('code') or row['code'] == request.data['code'])
                    and (not request.data.get('signal') or row['signal'] == request.data['signal'])
                    and (not request.data.get('alerts') or row['signal'] in ('review', 'new_activity'))]
            if not rows:
                raise ValidationError({'detail': 'لا تتوفر بيانات مجمعة لهذا التحديد.'})
            ranking_data = [dict(index=i, signal=row['signal'], current=row['current'], ratio=row['ratio'])
                            for i, row in enumerate(rows)]
            prompt = ('Rank records for administrative review. Prioritize review and new_activity, then relative increase. '
                      'Return each zero-based index exactly once in order. JSON only. '
                      + json.dumps(ranking_data))
        else:
            data = dashboard_insights(organizations)
            aggregate = {
                'period': data['scorecard']['period'],
                'metrics': data['scorecard']['metrics'],
                'coverage': data['scorecard']['coverage'],
                'operations': data['operations'],
                'regional_signals': [row for row in data['regional_diseases'] if row['signal'] in ('review', 'new_activity')],
                'surveillance_signals': [row for row in data['diseases'] if row['signal'] in ('review', 'new_activity')],
            }
            prompt = (
                'لخص المؤشرات الصحية المجمعة التالية بالعربية لأغراض التخطيط الإداري. '
                'لا تستنتج بيانات محجوبة ولا تقدم تشخيصاً أو توصيات علاجية. '
                'حدد المحافظات التي تستحق المراجعة حسب إشارات التسجيل الإقليمية فقط. لا تعلن تفشياً ولا تستنتج مكان العدوى من مكان التسجيل. '
                'ميز بين تغير التسجيل وتغير الحاجة الصحية، واقترح نقاط متابعة إدارية قابلة للتحقق. '
                'اذكر أن إشارات الرصد تحتاج مراجعة بشرية وحدود البيانات بوضوح.\n' + json.dumps(aggregate, ensure_ascii=False)
            )
        options = {'model': active_model(), 'prompt': prompt, 'stream': False}
        if request.data.get('map_only') is True:
            options['format'] = {'type': 'object', 'required': ['order'], 'properties': {
                'order': {'type': 'array', 'items': {'type': 'integer'}, 'minItems': len(rows), 'maxItems': len(rows)}}}
            options['keep_alive'] = 0
            options['options'] = {'num_thread': 2, 'temperature': 0, 'num_predict': 32 + 6 * len(rows)}
        payload = json.dumps(options).encode('utf-8')
        req = Request(settings.OLLAMA_URL, data=payload, headers={'Content-Type': 'application/json'}, method='POST')
        try:
            with urlopen(req, timeout=settings.OLLAMA_TIMEOUT_SECONDS) as response:
                result = json.loads(response.read().decode('utf-8'))
            if not isinstance(result, dict):
                raise ValueError('Invalid response')
            summary = result.get('response')
            if not isinstance(summary, str) or not summary.strip():
                raise ValueError('Empty response')
        except (URLError, OSError, TimeoutError, ValueError, UnicodeDecodeError):
            return Response({'detail': 'خدمة التحليل غير متاحة حالياً.'}, status=503)
        if request.data.get('map_only') is True:
            from ministry.insights import map_summary
            summary = map_summary(rows, summary)
        self.audit('AI_SUMMARY', 'ministry_aggregated_statistics')
        return Response({'summary': summary.strip(), 'disclaimer': 'ملخص إداري آلي يحتاج مراجعة بشرية.'})

    @action(detail=False, methods=['get'])
    def export(self, request):
        import csv
        from django.http import HttpResponse
        data = self.list(request).data
        response = HttpResponse(content_type='text/csv; charset=utf-8')
        response['Content-Disposition'] = 'attachment; filename="health-statistics.csv"'
        response.write('\ufeff')
        writer = csv.writer(response)
        writer.writerow(['المنشأة', 'الزيارات', 'المختبر', 'التنويم', 'الأسرة', 'المشغولة'])
        for row in data['facility_metrics']:
            name = row['organization_name']
            if name.startswith(('=', '+', '-', '@', '\t', '\r')):
                name = "'" + name
            writer.writerow([name, row['encounters']['value'], row['lab_orders']['value'],
                             row['admissions']['value'], row['beds'], row['occupied_beds']['value']])
        return response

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
        # PostgreSQL JIT compilation of the row-security plans can cost
        # substantially more than executing these aggregate queries.
        # TenantContextMiddleware runs each request in a transaction.
        with connection.cursor() as cursor:
            cursor.execute('SET LOCAL jit = off')
        scoped_organizations = statistics_organizations(request)
        names = allowed_governorates(request.user, 'statistics.view')
        organization_id = request.query_params.get('organization')
        governorate_id = request.query_params.get('governorate')
        district_id = request.query_params.get('district')
        facility_counts = scoped_organizations.values('org_type').annotate(count=Count('pk'))
        facilities_by_type = {
            # Facility counts describe the administrative registry, without patient records.
            entry['org_type']: {'value': entry['count'], 'suppressed': False}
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
        permitted_ids = scoped_organizations.values('pk')
        counts.update({
            'emergency_visits': protected_count(EmergencyVisit.all_objects.filter(organization_id__in=permitted_ids).count()),
            'surgeries': protected_count(SurgeryBooking.all_objects.filter(organization_id__in=permitted_ids, status='completed').count()),
            'imaging_reports': protected_count(ImagingReport.all_objects.filter(organization_id__in=permitted_ids, status='final').count()),
            'referrals': protected_count(CareReferral.all_objects.filter(organization_id__in=permitted_ids).count()),
        })
        # Aggregate each relation independently. Joining all six relations
        # multiplies rows before COUNT(DISTINCT ...) and becomes expensive
        # as activity grows in a single facility.
        def counts_by_organization(queryset):
            return dict(queryset.filter(organization_id__in=permitted_ids)
                        .order_by().values('organization_id')
                        .annotate(total=Count('pk'))
                        .values_list('organization_id', 'total'))

        encounter_totals = counts_by_organization(encounter_queryset)
        lab_totals = counts_by_organization(lab_queryset)
        admission_totals = counts_by_organization(admission_queryset)
        active_admission_totals = counts_by_organization(admission_queryset.filter(discharged_at__isnull=True))
        beds = Bed.all_objects.filter(deleted_at__isnull=True)
        bed_totals = counts_by_organization(beds)
        occupied_totals = counts_by_organization(beds.filter(status='occupied'))
        organization_rows = scoped_organizations.values('id', 'name', 'org_type').order_by('name')
        facility_metrics = []
        for row in organization_rows:
            org_id = row['id']
            occupied = occupied_totals.get(org_id, 0)
            bed_count = bed_totals.get(org_id, 0)
            occupancy_suppressed = 0 < occupied < 5
            facility_metrics.append({
                'organization_id': row['id'],
                'organization_name': row['name'],
                'organization_type': row['org_type'],
                'encounters': protected_count(encounter_totals.get(org_id, 0)),
                'lab_orders': protected_count(lab_totals.get(org_id, 0)),
                'admissions': protected_count(admission_totals.get(org_id, 0)),
                'active_admissions': protected_count(active_admission_totals.get(org_id, 0)),
                'beds': bed_count,
                'occupied_beds': protected_count(occupied),
                'occupancy_rate': {
                    'value': '<5' if occupancy_suppressed else round((occupied / bed_count) * 100, 1) if bed_count else 0,
                    'suppressed': occupancy_suppressed,
                },
            })
        self.audit('READ', 'ministry_aggregated_statistics')
        alerts = [{
            'organization_id': row['organization_id'], 'organization_name': row['organization_name'],
            'type': 'high_occupancy', 'occupancy_rate': row['occupancy_rate']['value'],
        } for row in facility_metrics if not row['occupancy_rate']['suppressed']
            and row['occupancy_rate']['value'] >= 85]
        return Response({
            'facilities_by_type': facilities_by_type,
            'encounters': counts['encounters'],
            'diagnoses_by_icd10_category': diagnoses_by_category,
            'lab_orders': counts['lab_orders'],
            'admissions': counts['admissions'],
            'emergency_visits': counts['emergency_visits'],
            'surgeries': counts['surgeries'],
            'imaging_reports': counts['imaging_reports'],
            'referrals': counts['referrals'],
            'facility_metrics': facility_metrics,
            'alerts': alerts,
        })


@api_view(['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
@permission_classes([IsAuthenticated, IsMinistryStaff])
def deny_individual_ehr(request, resource=''):
    raise PermissionDenied(
        'Ministry routes expose aggregate information only; individual EHR access is prohibited.'
    )
