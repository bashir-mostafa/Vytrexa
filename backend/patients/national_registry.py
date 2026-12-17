from contextlib import contextmanager
import secrets

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.exceptions import MethodNotAllowed, PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.governorate_access import allowed_governorates, require_governorate
from accounts.models import AuditLog, User
from core.context import get_current_tenant_id, set_current_tenant_id
from core.models import Organization
from ministry.permissions import IsMinistryStaff
from patients.models import MasterPatient, PatientLink


class NationalIdentitySerializer(serializers.ModelSerializer):
    has_portal_account = serializers.SerializerMethodField()
    can_update = serializers.SerializerMethodField()
    can_link = serializers.SerializerMethodField()

    class Meta:
        model = MasterPatient
        fields = ['id', 'vytrexa_uid', 'full_name', 'date_of_birth', 'gender', 'phone', 'has_portal_account', 'can_update', 'can_link']
        read_only_fields = ['id']

    def get_has_portal_account(self, patient):
        return patient.portal_user_id is not None

    def permission_for(self, patient, permission):
        request = self.context.get('request')
        return bool(request and identity_queryset(request.user, permission).filter(pk=patient.pk).exists())

    def get_can_update(self, patient):
        return self.permission_for(patient, 'registry.update')

    def get_can_link(self, patient):
        return self.permission_for(patient, 'registry.link')

    def validate_vytrexa_uid(self, value):
        return value or None


class LinkInputSerializer(serializers.Serializer):
    organization_id = serializers.IntegerField(min_value=1)
    local_mrn = serializers.CharField(max_length=64, trim_whitespace=True)


@contextmanager
def patient_link_tenant(organization_id):
    previous = get_current_tenant_id()
    set_current_tenant_id(organization_id)
    try:
        yield
    finally:
        set_current_tenant_id(previous)


def identity_queryset(user, permission):
    queryset = MasterPatient.objects.filter(is_active=True, deleted_at__isnull=True, merged_into__isnull=True)
    names = allowed_governorates(user, permission)
    if names is None:
        return queryset
    patient_ids = PatientLink.all_objects.filter(
        organization__governorate__in=names, organization__is_active=True,
        organization__deleted_at__isnull=True, deleted_at__isnull=True,
    ).values('patient_id')
    return queryset.filter(pk__in=patient_ids)


def link_identity(request, patient, data, creating=False):
    serializer = LinkInputSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    organization = get_object_or_404(
        Organization, pk=serializer.validated_data['organization_id'], is_active=True, deleted_at__isnull=True,
    )
    require_governorate(request.user, 'registry.link', organization.governorate)
    if creating:
        require_governorate(request.user, 'registry.create', organization.governorate)
    with patient_link_tenant(organization.pk):
        if PatientLink.objects.filter(patient=patient).exists():
            raise ValidationError({'detail': 'الهوية مرتبطة بهذه المنشأة مسبقًا.'})
        try:
            with transaction.atomic():
                link = PatientLink.objects.create(
                    patient=patient, organization=organization, local_mrn=serializer.validated_data['local_mrn'],
                    is_primary=True, linked_by=request.user,
                )
        except IntegrityError:
            raise ValidationError({'local_mrn': 'رقم الملف المحلي مستخدم في هذه المنشأة.'})
    AuditLog.objects.create(
        user=request.user, organization=organization, action='CREATE', resource='patient_link',
        resource_id=str(link.pk), metadata={'patient_id': patient.pk},
    )
    return link


class NationalPatientRegistryView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def get(self, request, patient_id=None):
        if allowed_governorates(request.user, 'registry.view') == []:
            raise PermissionDenied('لا تملك صلاحية عرض الهوية الوطنية.')
        queryset = identity_queryset(request.user, 'registry.view')
        if patient_id is not None:
            patient = get_object_or_404(queryset, pk=patient_id)
            AuditLog.objects.create(user=request.user, action='READ', resource='national_patient_identity', resource_id=str(patient.pk))
            return Response(NationalIdentitySerializer(patient, context={'request': request}).data)
        search = request.query_params.get('search', '').strip()
        if search:
            queryset = queryset.filter(Q(full_name__icontains=search) | Q(vytrexa_uid__iexact=search) | Q(phone__icontains=search))
        paginator = PageNumberPagination()
        paginator.page_size = 10
        page = paginator.paginate_queryset(queryset.order_by('full_name', 'id'), request)
        AuditLog.objects.create(user=request.user, action='READ', resource='national_patient_registry', metadata={'search': bool(search)})
        return paginator.get_paginated_response(NationalIdentitySerializer(page, many=True, context={'request': request}).data)

    @transaction.atomic
    def post(self, request, patient_id=None):
        if patient_id is not None:
            raise MethodNotAllowed('POST')
        if request.method != 'POST' or allowed_governorates(request.user, 'registry.create') == []:
            raise PermissionDenied('لا تملك صلاحية تسجيل الهوية.')
        if not request.user.is_superuser and allowed_governorates(request.user, 'registry.link') == []:
            raise PermissionDenied('يلزم تفعيل صلاحية ربط الهوية بمنشأة.')
        allowed = {'vytrexa_uid', 'full_name', 'date_of_birth', 'gender', 'phone'}
        serializer = NationalIdentitySerializer(data={key: value for key, value in request.data.items() if key in allowed})
        serializer.is_valid(raise_exception=True)
        patient = serializer.save()
        if not request.user.is_superuser or request.data.get('organization_id'):
            link_identity(request, patient, request.data, creating=True)
        AuditLog.objects.create(user=request.user, action='CREATE', resource='national_patient_identity', resource_id=str(patient.pk))
        return Response(NationalIdentitySerializer(patient, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def patch(self, request, patient_id=None):
        if patient_id is None:
            raise MethodNotAllowed('PATCH')
        if allowed_governorates(request.user, 'registry.update') == []:
            raise PermissionDenied('لا تملك صلاحية تعديل الهوية.')
        patient = get_object_or_404(identity_queryset(request.user, 'registry.update').select_for_update(), pk=patient_id)
        allowed = {'vytrexa_uid', 'full_name', 'date_of_birth', 'gender', 'phone'}
        serializer = NationalIdentitySerializer(patient, data={key: value for key, value in request.data.items() if key in allowed}, partial=True)
        serializer.is_valid(raise_exception=True)
        patient = serializer.save()
        AuditLog.objects.create(user=request.user, action='UPDATE', resource='national_patient_identity', resource_id=str(patient.pk))
        return Response(NationalIdentitySerializer(patient, context={'request': request}).data)

    @transaction.atomic
    def put(self, request, patient_id):
        if not request.user.is_superuser or not request.path.endswith('/account/'):
            raise PermissionDenied()
        patient = get_object_or_404(MasterPatient.objects.select_for_update(), pk=patient_id, is_active=True, deleted_at__isnull=True, merged_into__isnull=True)
        if patient.portal_user_id:
            raise ValidationError({'detail': 'للمواطن حساب دخول بالفعل.'})
        email = serializers.EmailField().run_validation(request.data.get('email', ''))
        password = serializers.CharField(write_only=True).run_validation(request.data.get('password', ''))
        if User.all_objects.filter(email__iexact=email).exists():
            raise ValidationError({'email': 'البريد مستخدم مسبقًا.'})
        if patient.vytrexa_uid and User.all_objects.filter(national_id=patient.vytrexa_uid).exists():
            raise ValidationError({'detail': 'يوجد حساب بهذا الرقم الوطني. استخدم ربط حساب موجود.'})
        try:
            validate_password(password)
        except DjangoValidationError as error:
            raise ValidationError({'password': error.messages})
        user = User.objects.create_user(
            email=email, username=f'citizen_{patient.pk}_{secrets.token_hex(3)}', password=password,
            full_name=patient.full_name, national_id=patient.vytrexa_uid,
        )
        patient.portal_user = user
        patient.save(update_fields=['portal_user', 'updated_at'])
        AuditLog.objects.create(user=request.user, action='CREATE', resource='citizen_portal_account', resource_id=str(user.pk), metadata={'patient_id': patient.pk})
        return Response({'id': user.pk, 'email': user.email, 'full_name': user.full_name}, status=status.HTTP_201_CREATED)


class NationalPatientAccountLinkView(APIView):
    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, patient_id):
        if not request.user.is_superuser:
            raise PermissionDenied()
        patient = get_object_or_404(
            MasterPatient.objects.select_for_update(), pk=patient_id, is_active=True,
            deleted_at__isnull=True, merged_into__isnull=True,
        )
        if patient.portal_user_id:
            raise ValidationError({'detail': 'للمواطن حساب مرتبط بالفعل.'})
        email = serializers.EmailField().run_validation(request.data.get('email', ''))
        if not patient.vytrexa_uid:
            raise ValidationError({'detail': 'يلزم رقم وطني موثّق لربط حساب موجود.'})
        user = User.all_objects.select_for_update().filter(
            email__iexact=email, national_id=patient.vytrexa_uid, is_active=True, deleted_at__isnull=True,
        ).first()
        if user is None or MasterPatient.objects.filter(portal_user=user).exists():
            raise ValidationError({'detail': 'تعذّر الربط. تحقق من البريد وتطابق الرقم الوطني وحالة الحساب.'})
        patient.portal_user = user
        patient.save(update_fields=['portal_user', 'updated_at'])
        AuditLog.objects.create(
            user=request.user, action='UPDATE', resource='citizen_portal_account',
            resource_id=str(user.pk), metadata={'patient_id': patient.pk, 'operation': 'link_existing'},
        )
        return Response({'id': user.pk, 'email': user.email, 'full_name': user.full_name})


class NationalPatientLinkView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    @transaction.atomic
    def post(self, request, patient_id):
        if allowed_governorates(request.user, 'registry.link') == []:
            raise PermissionDenied('لا تملك صلاحية ربط الهوية.')
        patient = get_object_or_404(identity_queryset(request.user, 'registry.link'), pk=patient_id)
        link = link_identity(request, patient, request.data)
        return Response({'id': link.pk, 'patient': patient.pk, 'organization': link.organization_id}, status=status.HTTP_201_CREATED)


class NationalRegistryOrganizationsView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def get(self, request):
        names = allowed_governorates(request.user, 'registry.link')
        if names == []:
            raise PermissionDenied('لا تملك صلاحية ربط الهوية.')
        organizations = Organization.objects.filter(is_active=True, deleted_at__isnull=True)
        if names is not None:
            organizations = organizations.filter(governorate__in=names)
        return Response(list(organizations.order_by('name').values('id', 'name', 'governorate')))
