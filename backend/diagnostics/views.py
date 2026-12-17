from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import ClinicalOrder
from diagnostics.models import LabResult, LabResultRevision
from diagnostics.serializers import LabResultAmendSerializer, LabResultSerializer
from patients.access_history import record_patient_reads, response_patient_ids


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
        'worklist': 'lab.view',
        'history': 'lab.verify',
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

    @action(detail=False, methods=['get'])
    def worklist(self, request):
        tenant = current_tenant_id(request)
        if tenant is None:
            return Response([])
        patients = accessible_patient_ids(tenant, 'lab_results')
        orders = ClinicalOrder.all_objects.filter(
            order_type='lab', deleted_at__isnull=True, patient_id__in=patients,
        ).filter(
            Q(assigned_organization_id=tenant)
            | Q(organization_id=tenant, assigned_organization__isnull=True)
        ).select_related('patient').order_by('-created_at', '-id')
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            orders = orders.filter(
                Q(test_name__icontains=search) | Q(patient__full_name__icontains=search)
                | Q(loinc_code__icontains=search)
            )
        selected_status = request.query_params.get('status')
        if selected_status:
            if selected_status not in dict(ClinicalOrder.STATUS_CHOICES):
                raise ValidationError({'status': 'حالة الطلب غير معروفة.'})
            orders = orders.filter(status=selected_status)
        paginator = PageNumberPagination()
        paginator.page_size = 25
        page = paginator.paginate_queryset(orders, request, view=self)
        results_by_order = {}
        results = LabResult.all_objects.filter(
            organization_id=tenant, clinical_order_id__in=[order.pk for order in page], deleted_at__isnull=True,
        )
        for result in LabResultSerializer(results, many=True).data:
            results_by_order.setdefault(result['clinical_order'], []).append(result)
        data = [{
            'id': order.pk, 'patient': order.patient_id, 'patient_name': order.patient.full_name,
            'encounter': order.encounter_id, 'order_type': order.order_type,
            'loinc_code': order.loinc_code, 'test_name': order.test_name,
            'priority': order.priority, 'status': order.status, 'notes': order.notes,
            'created_at': order.created_at,
            'results': results_by_order.get(order.pk, []),
        } for order in page]
        self.audit('READ', metadata={'operation': 'worklist'})
        record_patient_reads(request, [row['patient'] for row in data], 'clinical_order', 'lab_results')
        return paginator.get_paginated_response(data)

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        record_patient_reads(request, response_patient_ids(response.data), 'lab_result', 'lab_results')
        return response

    def retrieve(self, request, *args, **kwargs):
        result = self.get_object()
        self.audit('READ', result)
        record_patient_reads(request, [result.patient_id], 'lab_result', 'lab_results', 'retrieve')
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
        if (order.assigned_organization_id or order.organization_id) != tenant_id:
            raise PermissionDenied('الطلب غير موجّه إلى هذه المنشأة.')
        if order.status in ('cancelled', 'completed'):
            raise ValidationError({'clinical_order': 'This lab order cannot accept new results.'})
        if order.patient_id not in accessible_patient_ids(tenant_id, 'lab_results'):
            raise PermissionDenied(
                'Patient access requires an active local link, consent, or emergency access.'
            )
        if LabResult.all_objects.filter(clinical_order=order, deleted_at__isnull=True).exists():
            raise ValidationError({'clinical_order': 'توجد نتيجة مسجلة لهذا الطلب.'})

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
        return LabResult.all_objects.select_for_update().get(pk=result.pk)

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

    @action(detail=True, methods=['get'])
    def history(self, request, pk=None):
        result = self.get_object()
        if result.organization_id != current_tenant_id(request):
            raise PermissionDenied('سجل التصحيحات متاح للمنشأة المنفذة فقط.')
        revisions = LabResultRevision.all_objects.filter(result=result, organization_id=result.organization_id)
        self.audit('READ', result, metadata={'operation': 'revision_history'})
        record_patient_reads(request, [result.patient_id], 'lab_result', 'lab_results', 'retrieve')
        return Response(list(revisions.values('id', 'reason', 'previous_values', 'revised_by_id', 'created_at')))

    @transaction.atomic
    def perform_update(self, serializer):
        result = self._get_owned_result(serializer.instance.pk)
        if result.status != 'preliminary':
            raise ValidationError({'status': 'Only preliminary results can be edited.'})
        serializer.instance = result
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
        if result.status not in ('final', 'amended'):
            raise ValidationError({'status': 'يمكن تصحيح النتائج المعتمدة فقط.'})
        serializer = LabResultAmendSerializer(result, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        reason = serializer.validated_data.pop('reason', '').strip()
        fields = ('result_value', 'unit', 'reference_range', 'is_abnormal', 'is_critical', 'interpretation')
        if not reason or not any(field in serializer.validated_data for field in fields):
            raise ValidationError({'reason': 'أدخل سبب التصحيح وبيانات النتيجة المصححة.'})
        LabResultRevision.all_objects.create(
            organization_id=result.organization_id, result=result, revised_by=request.user, reason=reason,
            previous_values={
                **{field: getattr(result, field) for field in fields},
                'status': result.status, 'verified_by': result.verified_by_id,
                'reported_at': result.reported_at.isoformat(),
            },
        )
        result = serializer.save(
            status='amended',
            verified_by=request.user,
            reported_at=timezone.now(),
        )
        order = ClinicalOrder.all_objects.select_for_update().get(pk=result.clinical_order_id)
        self._sync_order_status(order)
        self.audit('UPDATE', result, metadata={'change': 'amended'})
        return Response(self.get_serializer(result).data)
