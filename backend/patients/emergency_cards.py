import base64
from uuid import UUID

import qrcode
from qrcode.image.svg import SvgPathImage
from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
from core.models import Organization
from patients.models import MasterPatient, PatientAccessEvent, PatientAccessNotification

CARD_PREFIX = 'VYT-EMG:'


def card_qr_data(token):
    image = qrcode.make(CARD_PREFIX + str(token), image_factory=SvgPathImage, box_size=8, border=4)
    return 'data:image/svg+xml;base64,' + base64.b64encode(image.to_string()).decode('ascii')


class EmergencyCardInput(serializers.Serializer):
    code = serializers.CharField(max_length=60, trim_whitespace=True)
    reason = serializers.CharField(min_length=8, max_length=500, trim_whitespace=True)

    def validate_code(self, value):
        try:
            if not value.startswith(CARD_PREFIX):
                raise ValueError()
            token = UUID(value[len(CARD_PREFIX):])
            if token.version != 4:
                raise ValueError()
            return token
        except ValueError:
            raise serializers.ValidationError('رمز بطاقة غير صالح.')


class EmergencyCardThrottle(UserRateThrottle):
    rate = '30/min'
    scope = 'emergency_card'


class EmergencyCardView(APIView):
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'patients'
    required_permission = 'patients.emergency_card.scan'
    throttle_classes = [EmergencyCardThrottle]

    @transaction.atomic
    def post(self, request):
        organization_id = get_current_tenant_id()
        organization = Organization.objects.filter(pk=organization_id, is_active=True, deleted_at__isnull=True).first()
        if not organization:
            raise PermissionDenied('اختر منشأة فعالة أولًا.')
        serializer = EmergencyCardInput(data=request.data)
        serializer.is_valid(raise_exception=True)
        patient = get_object_or_404(MasterPatient, emergency_card_token=serializer.validated_data['code'],
                                    is_active=True, deleted_at__isnull=True, merged_into__isnull=True)
        now = timezone.now()
        event = PatientAccessEvent.objects.create(
            patient=patient, organization=organization, organization_name=organization.name, actor=request.user,
            resource='emergency_card', operation='read', access_basis='emergency',
            reason=serializer.validated_data['reason'], occurred_at=now,
        )
        PatientAccessNotification.objects.get_or_create(
            patient=patient, organization=organization, defaults={'first_event': event, 'created_at': now},
        )
        AuditLog.objects.create(user=request.user, organization=organization, action='BTG',
                                resource='emergency_card', resource_id=str(patient.pk))
        return Response({'full_name': patient.full_name, 'national_id': patient.vytrexa_uid,
                         'date_of_birth': patient.date_of_birth,
                         'allergies': patient.allergies if isinstance(patient.allergies, list) else [],
                         'allergies_recorded': bool(patient.allergies) and isinstance(patient.allergies, list)})
