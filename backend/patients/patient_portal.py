from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog
from patients.models import AccessRequest, Consent, MasterPatient, PatientAccessEvent, PatientAccessNotification, PatientLink
from patients.serializers import validate_access_scope


class PortalPage(PageNumberPagination):
    page_size = 10
    page_size_query_param = 'page_size'
    max_page_size = 100


class RequestPage(PortalPage):
    page_query_param = 'request_page'


class ConsentPage(PortalPage):
    page_query_param = 'consent_page'


class DecisionSerializer(serializers.Serializer):
    decision = serializers.ChoiceField(choices=['approve', 'reject'])
    scope = serializers.JSONField(required=False)

    def validate_scope(self, value):
        return validate_access_scope(value)


def portal_patient(user):
    patient = MasterPatient.objects.filter(
        portal_user=user, is_active=True, deleted_at__isnull=True, merged_into__isnull=True,
    ).first()
    if patient is None:
        raise PermissionDenied('لا توجد هوية مريض نشطة مرتبطة بهذا الحساب.')
    return patient


def audit(user, action, resource, instance):
    AuditLog.objects.create(
        user=user, action=action, resource=resource, resource_id=str(instance.pk),
        metadata={'patient_id': instance.patient_id, 'channel': 'patient_portal'},
    )


class PatientPortalView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        patient = portal_patient(request.user)
        requests = AccessRequest.all_objects.filter(patient=patient).order_by('-created_at', '-id')
        consents = Consent.all_objects.filter(patient=patient).order_by('-granted_at', '-id')
        request_paginator, consent_paginator = RequestPage(), ConsentPage()
        request_page = request_paginator.paginate_queryset(requests, request, view=self)
        consent_page = consent_paginator.paginate_queryset(consents, request, view=self)
        audit_user = request.user
        AuditLog.objects.create(user=audit_user, action='READ', resource='patient_portal', resource_id=str(patient.pk))
        return Response({
            'requests': [{
                'id': item.pk, 'organization': item.requesting_org_name or f'منشأة رقم {item.requesting_org_id}', 'reason': item.reason,
                'scope': item.requested_scope, 'access_expires_at': item.requested_expires_at,
                'status': 'expired' if item.status == 'pending' and item.is_expired else item.status,
                'expires_at': item.expires_at, 'created_at': item.created_at,
            } for item in request_page],
            'consents': [{
                'id': item.pk, 'organization': item.granted_to_org_name or f'منشأة رقم {item.granted_to_org_id}', 'scope': item.scope,
                'status': 'expired' if item.status == 'active' and not item.is_valid else item.status,
                'expires_at': item.expires_at, 'granted_at': item.granted_at,
            } for item in consent_page],
            'requests_have_next': request_paginator.page.has_next(),
            'consents_have_next': consent_paginator.page.has_next(),
        })


class PatientPortalDecisionView(APIView):
    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, request_id):
        patient = portal_patient(request.user)
        item = get_object_or_404(AccessRequest.all_objects.select_for_update(), pk=request_id, patient=patient)
        if item.status != 'pending' or item.is_expired:
            return Response({'detail': 'لم يعد الطلب بانتظار القرار.'}, status=status.HTTP_409_CONFLICT)
        serializer = DecisionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        if serializer.validated_data['decision'] == 'reject':
            item.status = 'rejected'
        else:
            scope = serializer.validated_data.get('scope', item.requested_scope)
            validate_access_scope(scope)
            if not set(scope).issubset(item.requested_scope):
                raise ValidationError({'scope': 'يمكن الموافقة على النطاقات المطلوبة فقط.'})
            if item.requested_expires_at and item.requested_expires_at <= timezone.now():
                raise ValidationError({'scope': 'انتهت مدة الوصول المطلوبة.'})
            source = PatientLink.all_objects.filter(
                patient=patient, deleted_at__isnull=True,
            ).exclude(organization_id=item.requesting_org_id).order_by('-is_primary', 'id').first()
            if source is None:
                raise ValidationError({'detail': 'لا توجد منشأة مرتبطة بالمريض لتسجيل الموافقة.'})
            consent = Consent.all_objects.create(
                patient=patient, granted_by_org_id=source.organization_id,
                granted_to_org_id=item.requesting_org_id, granted_by_user=request.user,
                granted_to_org_name=item.requesting_org_name,
                access_request=item,
                scope=scope, expires_at=item.requested_expires_at, authorization_method='patient_portal',
            )
            audit(request.user, 'CREATE', 'consent', consent)
            item.status = 'approved'
        item.save(update_fields=['status', 'updated_at'])
        audit(request.user, 'UPDATE', 'access_request', item)
        return Response({'status': item.status})


class PatientPortalRevokeView(APIView):
    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, consent_id):
        patient = portal_patient(request.user)
        item = get_object_or_404(Consent.all_objects.select_for_update(), pk=consent_id, patient=patient)
        if not item.is_valid:
            return Response({'detail': 'لم تعد الموافقة نشطة.'}, status=status.HTTP_409_CONFLICT)
        item.status = 'revoked'
        item.revoked_at = timezone.now()
        item.save(update_fields=['status', 'revoked_at', 'updated_at'])
        audit(request.user, 'UPDATE', 'consent', item)
        return Response({'status': item.status})


class PatientPortalHistoryView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        patient = portal_patient(request.user)
        events = PatientAccessEvent.objects.filter(patient=patient)
        search = request.query_params.get('search', '').strip()[:255]
        if search:
            events = events.filter(organization_name__icontains=search)
        paginator = PortalPage()
        page = paginator.paginate_queryset(events, request, view=self)
        AuditLog.objects.create(user=request.user, action='READ', resource='patient_access_history', resource_id=str(patient.pk))
        return paginator.get_paginated_response([{
            'id': event.pk, 'organization': event.organization_name, 'resource': event.resource,
            'operation': event.operation, 'basis': event.access_basis,
            'reason': event.reason, 'occurred_at': event.occurred_at,
        } for event in page])


class PatientPortalNotificationsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        patient = portal_patient(request.user)
        notices = PatientAccessNotification.objects.filter(patient=patient)
        unread_count = notices.filter(read_at__isnull=True).count()
        if request.query_params.get('summary') == '1':
            return Response({'unread_count': unread_count})
        paginator = PortalPage()
        page = paginator.paginate_queryset(notices.select_related('first_event'), request, view=self)
        response = paginator.get_paginated_response([{
            'id': notice.pk,
            'organization': notice.first_event.organization_name,
            'created_at': notice.created_at,
            'read_at': notice.read_at,
        } for notice in page])
        response.data['unread_count'] = unread_count
        return response


class PatientPortalNotificationReadView(APIView):
    permission_classes = [IsAuthenticated]

    @transaction.atomic
    def post(self, request, notification_id=None):
        patient = portal_patient(request.user)
        notices = PatientAccessNotification.objects.filter(patient=patient, read_at__isnull=True)
        if notification_id is not None:
            if not PatientAccessNotification.objects.filter(patient=patient, pk=notification_id).exists():
                return Response({'detail': 'التنبيه غير موجود.'}, status=status.HTTP_404_NOT_FOUND)
            notices = notices.filter(pk=notification_id)
        updated = notices.update(read_at=timezone.now())
        if updated:
            AuditLog.objects.create(
                user=request.user, action='UPDATE', resource='patient_access_notification',
                resource_id=str(notification_id) if notification_id else None,
                metadata={'patient_id': patient.pk, 'marked_read': updated},
            )
        return Response({'updated': updated})
