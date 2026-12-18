import base64
from io import BytesIO
import warnings

from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.views import APIView

from accounts.governorate_access import allowed_governorates
from accounts.models import AuditLog
from ministry.permissions import IsMinistryStaff
from patients.models import MasterPatient, PatientIdentityPhoto, PatientLink
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id


def prepare_photo(upload):
    from PIL import Image, ImageOps, UnidentifiedImageError
    if upload.size > 5 * 1024 * 1024:
        raise ValidationError({'photo': 'حجم الصورة الأقصى 5 ميغابايت.'})
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error', Image.DecompressionBombWarning)
            with Image.open(upload) as source:
                if source.format not in ('JPEG', 'PNG', 'WEBP') or max(source.size) > 4096:
                    raise ValueError()
                image = ImageOps.exif_transpose(source).convert('RGB')
                image.thumbnail((600, 800))
                output = BytesIO()
                image.save(output, format='JPEG', quality=88, optimize=True)
                return output.getvalue()
    except (UnidentifiedImageError, OSError, ValueError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise ValidationError({'photo': 'اختر صورة JPEG أو PNG أو WebP صالحة بأبعاد لا تتجاوز 4096 بكسل.'})


def photo_data_uri(patient):
    photo = getattr(patient, 'identity_photo', None)
    if not photo:
        return None
    return 'data:image/jpeg;base64,' + base64.b64encode(bytes(photo.image)).decode('ascii')


class NationalIdentityPhotoView(APIView):
    permission_classes = [IsAuthenticated, IsMinistryStaff]

    def get(self, request, patient_id):
        from patients.national_registry import identity_queryset
        if allowed_governorates(request.user, 'registry.view') == []:
            raise PermissionDenied()
        patient = get_object_or_404(identity_queryset(request.user, 'registry.view'), pk=patient_id)
        photo = get_object_or_404(PatientIdentityPhoto, patient=patient)
        AuditLog.objects.create(user=request.user, action='READ', resource='national_patient_photo', resource_id=str(patient.pk))
        response = HttpResponse(bytes(photo.image), content_type='image/jpeg')
        response['Cache-Control'] = 'private, no-store'
        response['X-Content-Type-Options'] = 'nosniff'
        return response


class FacilityIdentityPhotoView(APIView):
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'patients'
    required_permission = 'patients.view'

    def get_patient(self, patient_id):
        tenant = get_current_tenant_id()
        if not tenant or not PatientLink.all_objects.filter(
            patient_id=patient_id, organization_id=tenant, deleted_at__isnull=True,
            patient__is_active=True, patient__deleted_at__isnull=True, patient__merged_into__isnull=True,
        ).exists():
            raise PermissionDenied()
        return get_object_or_404(MasterPatient, pk=patient_id)

    def get(self, request, patient_id):
        self.get_patient(patient_id)
        tenant = get_current_tenant_id()
        photo = get_object_or_404(PatientIdentityPhoto, patient_id=patient_id)
        AuditLog.objects.create(user=request.user, organization_id=tenant, action='READ',
                                resource='patient_identity_photo', resource_id=str(patient_id))
        response = HttpResponse(bytes(photo.image), content_type='image/jpeg')
        response['Cache-Control'] = 'private, no-store'
        response['X-Content-Type-Options'] = 'nosniff'
        return response


class FacilityIdentitySummaryView(FacilityIdentityPhotoView):
    def get(self, request, patient_id):
        patient = self.get_patient(patient_id)
        AuditLog.objects.create(user=request.user, organization_id=get_current_tenant_id(), action='READ',
                                resource='patient_identity_summary', resource_id=str(patient_id))
        from rest_framework.response import Response
        response = Response({
            'id': patient.pk, 'full_name': patient.full_name, 'first_name': patient.first_name,
            'father_name': patient.father_name, 'family_name': patient.family_name, 'mother_name': patient.mother_name,
            'national_id': patient.vytrexa_uid, 'date_of_birth': patient.date_of_birth,
            'gender': patient.gender, 'phone': patient.phone,
            'has_photo': PatientIdentityPhoto.objects.filter(patient_id=patient_id).exists(),
        })
        response['Cache-Control'] = 'private, no-store'
        return response
