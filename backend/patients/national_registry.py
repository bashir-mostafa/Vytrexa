from contextlib import contextmanager
import secrets

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, Exists, OuterRef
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
from core.models import Governorate, Organization
from ministry.permissions import IsMinistryStaff
from patients.models import FacilityIdentityRequest, MasterPatient, PatientLink, PatientIdentityPhoto
from patients.identity_photos import prepare_photo, photo_data_uri


class NationalIdentitySerializer(serializers.ModelSerializer):
    gender = serializers.ChoiceField(choices=[('male', 'ذكر'), ('female', 'أنثى')], required=True)
    first_name = serializers.CharField(max_length=80, required=True)
    father_name = serializers.CharField(max_length=80, required=True)
    family_name = serializers.CharField(max_length=80, required=True)
    mother_name = serializers.CharField(max_length=150, required=False, allow_blank=True)
    has_portal_account = serializers.SerializerMethodField()
    can_update = serializers.SerializerMethodField()
    can_link = serializers.SerializerMethodField()
    has_photo = serializers.SerializerMethodField()

    class Meta:
        model = MasterPatient
        fields = ['id', 'vytrexa_uid', 'full_name', 'first_name', 'father_name', 'family_name', 'mother_name',
                  'date_of_birth', 'gender', 'phone', 'has_portal_account', 'can_update', 'can_link', 'has_photo']
        read_only_fields = ['id', 'full_name']

    def validate(self, attrs):
        names = [attrs.get(key, getattr(self.instance, key, '')) for key in ('first_name', 'father_name', 'family_name')]
        if all(names):
            attrs['full_name'] = ' '.join(names)
        elif self.instance is None or any(key in attrs for key in ('first_name', 'father_name', 'family_name')):
            raise serializers.ValidationError('أدخل الاسم الأول واسم الأب والنسبة كلًا في حقله.')
        return attrs

    def get_has_portal_account(self, patient):
        return patient.portal_user_id is not None

    def get_has_photo(self, patient):
        if hasattr(patient, 'photo_present'):
            return patient.photo_present
        return PatientIdentityPhoto.objects.filter(patient=patient).exists()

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


class PrintIdentityInput(serializers.Serializer):
    patient_ids = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=100)
    edition = serializers.IntegerField(min_value=1, max_value=999999)
    preview = serializers.BooleanField(default=False)

    def validate_patient_ids(self, values):
        if len(set(values)) != len(values):
            raise serializers.ValidationError('توجد هويات مكررة.')
        return values


class NationalIdentityPrintView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def post(self, request):
        if allowed_governorates(request.user, 'registry.view') == []:
            raise PermissionDenied('لا تملك صلاحية عرض الهويات.')
        serializer = PrintIdentityInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        ids = serializer.validated_data['patient_ids']
        patients = {patient.pk: patient for patient in identity_queryset(request.user, 'registry.view').filter(pk__in=ids)}
        if len(patients) != len(ids):
            raise PermissionDenied('إحدى الهويات خارج نطاق صلاحياتك أو لم تعد نشطة.')
        edition = serializer.validated_data['edition']
        resource = 'national_health_card_preview' if serializer.validated_data['preview'] else 'national_health_card_print'
        AuditLog.objects.create(user=request.user, action='READ', resource=resource,
                               metadata={'patient_ids': ids, 'edition': edition})
        from django.utils import timezone
        from patients.emergency_cards import card_qr_data
        return Response({'edition': edition, 'issue_date': timezone.localdate().isoformat(), 'cards': [
            {'id': pk, 'national_id': patients[pk].vytrexa_uid, 'full_name': patients[pk].full_name,
             'date_of_birth': patients[pk].date_of_birth, 'gender': patients[pk].gender,
             'first_name': patients[pk].first_name, 'father_name': patients[pk].father_name,
             'family_name': patients[pk].family_name, 'mother_name': patients[pk].mother_name,
             'photo': photo_data_uri(patients[pk]),
             'qr_image': card_qr_data(patients[pk].emergency_card_token)} for pk in ids
        ]})


class NationalRegistryGovernoratesView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def get(self, request):
        names = allowed_governorates(request.user, 'registry.create')
        if names == []:
            raise PermissionDenied('لا تملك صلاحية تسجيل الهوية.')
        rows = Governorate.objects.filter(is_active=True)
        if names is not None:
            rows = rows.filter(name__in=names)
        return Response(list(rows.values('id', 'name')))


@contextmanager
def patient_link_tenant(organization_id):
    previous = get_current_tenant_id()
    set_current_tenant_id(organization_id)
    try:
        yield
    finally:
        set_current_tenant_id(previous)


def identity_queryset(user, permission):
    queryset = MasterPatient.objects.filter(is_active=True, deleted_at__isnull=True, merged_into__isnull=True).annotate(
        photo_present=Exists(PatientIdentityPhoto.objects.filter(patient_id=OuterRef('pk'))))
    names = allowed_governorates(user, permission)
    if names is None:
        return queryset
    patient_ids = PatientLink.all_objects.filter(
        organization__governorate__in=names, organization__is_active=True,
        organization__deleted_at__isnull=True, deleted_at__isnull=True,
    ).values('patient_id')
    requested_ids = FacilityIdentityRequest.objects.filter(
        organization__governorate__in=names, organization__is_active=True,
        organization__deleted_at__isnull=True,
    ).values('patient_id')
    return queryset.filter(Q(pk__in=patient_ids) | Q(pk__in=requested_ids) |
                           Q(registration_governorate__name__in=names, registration_governorate__is_active=True))


def link_identity(request, patient, data, creating=False):
    if 'local_mrn' in data:
        raise ValidationError({'local_mrn': 'رقم الملف تحدده المنشأة وتؤكده من حسابها.'})
    serializer = LinkInputSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    organization = get_object_or_404(
        Organization, pk=serializer.validated_data['organization_id'], is_active=True, deleted_at__isnull=True,
    )
    require_governorate(request.user, 'registry.link', organization.governorate)
    if creating:
        require_governorate(request.user, 'registry.create', organization.governorate)
    with patient_link_tenant(organization.pk):
        link = PatientLink.objects.filter(patient=patient, deleted_at__isnull=True,
                                          linked_by__is_ministry_staff=False).first()
    if link:
        return {'status': 'linked', 'local_mrn': link.local_mrn, 'organization': organization.pk}
    link_request, _ = FacilityIdentityRequest.objects.get_or_create(
        patient=patient, organization=organization, defaults={'requested_by': request.user},
    )
    if link_request.status == 'linked':
        raise ValidationError({'detail': 'راجع المنشأة لتحديث رابط الملف المحلي.'})
    AuditLog.objects.create(
        user=request.user, organization=organization, action='CREATE', resource='facility_identity_request',
        resource_id=str(link_request.pk), metadata={'patient_id': patient.pk},
    )
    return {'status': 'pending', 'organization': organization.pk, 'request_id': link_request.pk}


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
        ordering = request.query_params.get('ordering', 'full_name')
        if ordering.lstrip('-') not in {'full_name', 'vytrexa_uid', 'date_of_birth', 'phone'} or ordering.startswith('--'):
            ordering = 'full_name'
        page = paginator.paginate_queryset(queryset.order_by(ordering, 'id'), request)
        AuditLog.objects.create(user=request.user, action='READ', resource='national_patient_registry', metadata={'search': bool(search)})
        return paginator.get_paginated_response(NationalIdentitySerializer(page, many=True, context={'request': request}).data)

    @transaction.atomic
    def post(self, request, patient_id=None):
        if patient_id is not None:
            raise MethodNotAllowed('POST')
        if request.method != 'POST' or allowed_governorates(request.user, 'registry.create') == []:
            raise PermissionDenied('لا تملك صلاحية تسجيل الهوية.')
        if 'local_mrn' in request.data:
            raise ValidationError({'local_mrn': 'رقم الملف تحدده المنشأة وتؤكده من حسابها.'})
        governorate = None
        if request.data.get('governorate_id'):
            governorate_id = serializers.IntegerField(min_value=1).run_validation(request.data['governorate_id'])
            governorate = get_object_or_404(Governorate, pk=governorate_id, is_active=True)
            require_governorate(request.user, 'registry.create', governorate.name)
        elif request.data.get('organization_id'):
            organization = get_object_or_404(Organization, pk=request.data['organization_id'], is_active=True, deleted_at__isnull=True)
            governorate = get_object_or_404(Governorate, name=organization.governorate, is_active=True)
            require_governorate(request.user, 'registry.create', governorate.name)
        elif not request.user.is_superuser:
            raise ValidationError({'governorate_id': 'اختر محافظة تسجيل الهوية ضمن صلاحياتك.'})
        allowed = {'vytrexa_uid', 'first_name', 'father_name', 'family_name', 'mother_name', 'date_of_birth', 'gender', 'phone'}
        serializer = NationalIdentitySerializer(data={key: value for key, value in request.data.items() if key in allowed})
        serializer.is_valid(raise_exception=True)
        photo = prepare_photo(request.FILES['photo']) if 'photo' in request.FILES else None
        patient = serializer.save(registration_governorate=governorate)
        if photo is not None:
            PatientIdentityPhoto.objects.create(patient=patient, image=photo)
        if request.data.get('organization_id'):
            link_identity(request, patient, request.data, creating=True)
        AuditLog.objects.create(user=request.user, action='CREATE', resource='national_patient_identity', resource_id=str(patient.pk))
        return Response(NationalIdentitySerializer(patient, context={'request': request}).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def patch(self, request, patient_id=None):
        if patient_id is None:
            raise MethodNotAllowed('PATCH')
        if allowed_governorates(request.user, 'registry.update') == []:
            raise PermissionDenied('لا تملك صلاحية تعديل الهوية.')
        patient = get_object_or_404(identity_queryset(request.user, 'registry.update').select_for_update(of=('self',)), pk=patient_id)
        allowed = {'vytrexa_uid', 'first_name', 'father_name', 'family_name', 'mother_name', 'date_of_birth', 'gender', 'phone'}
        serializer = NationalIdentitySerializer(patient, data={key: value for key, value in request.data.items() if key in allowed}, partial=True)
        serializer.is_valid(raise_exception=True)
        photo = prepare_photo(request.FILES['photo']) if 'photo' in request.FILES else None
        remove_photo = serializers.BooleanField().run_validation(request.data.get('remove_photo', False))
        if photo is not None and remove_photo:
            raise ValidationError({'photo': 'اختر استبدال الصورة أو حذفها.'})
        patient = serializer.save()
        if photo is not None:
            PatientIdentityPhoto.objects.update_or_create(patient=patient, defaults={'image': photo})
            patient.photo_present = True
        elif remove_photo:
            PatientIdentityPhoto.objects.filter(patient=patient).delete()
            patient.photo_present = False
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
        result = link_identity(request, patient, request.data)
        return Response(result, status=status.HTTP_200_OK if result['status'] == 'linked' else status.HTTP_202_ACCEPTED)

    def get(self, request, patient_id):
        if allowed_governorates(request.user, 'registry.link') == []:
            raise PermissionDenied('لا تملك صلاحية ربط الهوية.')
        patient = get_object_or_404(identity_queryset(request.user, 'registry.link'), pk=patient_id)
        organization_id = serializers.IntegerField(min_value=1).run_validation(request.query_params.get('organization_id'))
        organization = get_object_or_404(Organization, pk=organization_id, is_active=True, deleted_at__isnull=True)
        require_governorate(request.user, 'registry.link', organization.governorate)
        with patient_link_tenant(organization.pk):
            link = PatientLink.objects.filter(patient=patient, deleted_at__isnull=True,
                                              linked_by__is_ministry_staff=False).first()
        pending = FacilityIdentityRequest.objects.filter(patient=patient, organization=organization, status='pending').exists()
        AuditLog.objects.create(user=request.user, organization=organization, action='READ',
                               resource='facility_identity_request', metadata={'patient_id': patient.pk})
        return Response({'status': 'linked' if link else 'pending' if pending else 'unavailable',
                         'local_mrn': link.local_mrn if link else None})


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
