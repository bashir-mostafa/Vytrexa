from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
from patients.models import FacilityIdentityRequest, PatientLink


class FacilityIdentityRequestsView(APIView):
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'patients'
    required_permission = 'patients.manage'

    def organization_id(self):
        organization_id = get_current_tenant_id()
        if not organization_id:
            raise PermissionDenied('اختر منشأة فعالة أولًا.')
        return organization_id

    def get(self, request):
        organization_id = self.organization_id()
        rows = list(FacilityIdentityRequest.objects.filter(
            organization_id=organization_id, status='pending',
        ).select_related('patient').order_by('created_at'))
        numbers = dict(PatientLink.objects.filter(
            organization_id=organization_id, patient_id__in=[row.patient_id for row in rows],
            deleted_at__isnull=True, linked_by__is_ministry_staff=False,
        ).values_list('patient_id', 'local_mrn'))
        return Response([{'id': row.pk, 'full_name': row.patient.full_name,
                          'national_id': row.patient.vytrexa_uid, 'date_of_birth': row.patient.date_of_birth,
                          'local_mrn': numbers.get(row.patient_id), 'created_at': row.created_at} for row in rows])

    @transaction.atomic
    def post(self, request, request_id):
        organization_id = self.organization_id()
        row = get_object_or_404(FacilityIdentityRequest.objects.select_for_update(),
                                pk=request_id, organization_id=organization_id)
        if row.status != 'pending':
            raise ValidationError({'detail': 'تم تأكيد هذا الطلب مسبقًا.'})
        if not row.patient.is_active or row.patient.deleted_at or row.patient.merged_into_id:
            raise ValidationError({'detail': 'الهوية غير نشطة أو تم دمجها.'})
        existing = PatientLink.objects.filter(patient_id=row.patient_id, deleted_at__isnull=True).first()
        facility_confirmed = existing and existing.linked_by_id and not existing.linked_by.is_ministry_staff
        supplied = request.data.get('local_mrn')
        mrn = existing.local_mrn if facility_confirmed and not supplied else serializers.CharField(
            max_length=64, trim_whitespace=True,
        ).run_validation(supplied)
        if facility_confirmed and existing.local_mrn != mrn:
            raise ValidationError({'local_mrn': 'للهوية ملف مرتبط برقم مختلف. راجع السجل المحلي.'})
        if not facility_confirmed:
            try:
                with transaction.atomic():
                    if existing:
                        existing.local_mrn = mrn
                        existing.linked_by = request.user
                        existing.save(update_fields=['local_mrn', 'linked_by', 'updated_at'])
                    else:
                        existing = PatientLink.objects.create(patient_id=row.patient_id, organization_id=organization_id,
                                                              local_mrn=mrn, is_primary=True, linked_by=request.user)
            except IntegrityError:
                raise ValidationError({'local_mrn': 'رقم الملف مستخدم في هذه المنشأة.'})
        row.status = 'linked'
        row.resolved_by = request.user
        row.resolved_at = timezone.now()
        row.save(update_fields=['status', 'resolved_by', 'resolved_at'])
        AuditLog.objects.create(user=request.user, organization_id=organization_id, action='UPDATE',
                                resource='facility_identity_request', resource_id=str(row.pk),
                                metadata={'patient_id': row.patient_id, 'link_id': existing.pk})
        return Response({'status': 'linked'}, status=status.HTTP_200_OK)
