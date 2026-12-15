from django.db import transaction
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import ClinicalOrder
from diagnostics.models import LabResult
from diagnostics.serializers import LabResultSerializer


class LabResultViewSet(
    mixins.CreateModelMixin,
    mixins.ListModelMixin,
    mixins.RetrieveModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    queryset = LabResult.all_objects.all()
    serializer_class = LabResultSerializer
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'diagnostics'
    required_permission = 'lab.view'
    action_permissions = {
        'list': 'lab.view',
        'retrieve': 'lab.view',
        'create': 'lab.create',
        'update': 'lab.verify',
        'partial_update': 'lab.verify',
        'destroy': 'lab.verify',
        'verify': 'lab.verify',
        'amend': 'lab.verify',
    }

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'lab.view')

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return LabResult.all_objects.none()
        return LabResult.all_objects.filter(
            patient_id__in=accessible_patient_ids(tenant_id, 'lab_results'),
            deleted_at__isnull=True,
        )

    def audit(self, action, result=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource='lab_result',
            resource_id=str(result.pk) if result is not None else None,
            metadata=metadata,
        )

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        return response

    def retrieve(self, request, *args, **kwargs):
        result = self.get_object()
        self.audit('READ', result)
        return Response(self.get_serializer(result).data)

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        order_id = serializer.validated_data.pop('clinical_order_id')
        order = ClinicalOrder.all_objects.select_for_update().filter(
            pk=order_id,
            deleted_at__isnull=True,
        ).first()
        if order is None:
            raise PermissionDenied(
                'The clinical order is unavailable or patient access is not authorized.'
            )
        if order.order_type != 'lab':
            raise ValidationError({'clinical_order': 'Results can only be recorded for lab orders.'})
        if order.status in ('cancelled', 'completed'):
            raise ValidationError({'clinical_order': 'This lab order cannot accept new results.'})
        if order.patient_id not in accessible_patient_ids(tenant_id, 'lab_results'):
            raise PermissionDenied(
                'Patient access requires an active local link, consent, or emergency access.'
            )

        result = serializer.save(
            organization_id=tenant_id,
            clinical_order=order,
            patient_id=order.patient_id,
            performed_by=self.request.user,
            loinc_code=order.loinc_code or '',
            status='preliminary',
            reported_at=timezone.now(),
        )
        order.status = 'in_progress'
        order.save(update_fields=['status', 'updated_at'])
        self.audit(
            'CREATE',
            result,
            metadata={'clinical_order_id': order.pk, 'status': result.status},
        )

    def _get_owned_result(self, pk):
        result = self.get_object()
        if result.organization_id != current_tenant_id(self.request):
            raise PermissionDenied('Only the performing organization can verify or amend this result.')
        return result

    def _sync_order_status(self, order):
        results = LabResult.all_objects.filter(
            clinical_order_id=order.pk,
            deleted_at__isnull=True,
        )
        if not results.exists():
            order.status = 'pending'
        elif results.filter(status='preliminary').exists():
            order.status = 'in_progress'
        else:
            order.status = 'completed'
        order.save(update_fields=['status', 'updated_at'])

    @transaction.atomic
    def perform_update(self, serializer):
        result = self._get_owned_result(serializer.instance.pk)
        if result.status != 'preliminary':
            raise ValidationError({'status': 'Only preliminary results can be edited.'})
        result = serializer.save()
        order = ClinicalOrder.all_objects.select_for_update().get(pk=result.clinical_order_id)
        self._sync_order_status(order)
        self.audit('UPDATE', result, metadata={'change': 'edited_preliminary'})

    @transaction.atomic
    def perform_destroy(self, result):
        result = self._get_owned_result(result.pk)
        if result.status != 'preliminary':
            raise ValidationError({'status': 'Only preliminary results can be removed.'})
        result.deleted_at = timezone.now()
        result.save(update_fields=['deleted_at', 'updated_at'])
        order = ClinicalOrder.all_objects.select_for_update().get(pk=result.clinical_order_id)
        self._sync_order_status(order)
        self.audit('DELETE', result, metadata={'change': 'removed_preliminary'})

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def verify(self, request, pk=None):
        result = self._get_owned_result(pk)
        if result.status != 'preliminary':
            raise ValidationError({'status': 'Only preliminary results can be verified.'})
        result.status = 'final'
        result.verified_by = request.user
        result.reported_at = timezone.now()
        result.save(update_fields=['status', 'verified_by', 'reported_at', 'updated_at'])
        order = ClinicalOrder.all_objects.select_for_update().get(pk=result.clinical_order_id)
        self._sync_order_status(order)
        self.audit('UPDATE', result, metadata={'change': 'verified'})
        return Response(self.get_serializer(result).data, status=status.HTTP_200_OK)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def amend(self, request, pk=None):
        result = self._get_owned_result(pk)
        if result.status != 'final':
            raise ValidationError({'status': 'Only final results can be amended.'})
        serializer = self.get_serializer(result, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        result = serializer.save(
            status='amended',
            verified_by=request.user,
            reported_at=timezone.now(),
        )
        order = ClinicalOrder.all_objects.select_for_update().get(pk=result.clinical_order_id)
        self._sync_order_status(order)
        self.audit('UPDATE', result, metadata={'change': 'amended'})
        return Response(self.get_serializer(result).data)
