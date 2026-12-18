from types import SimpleNamespace
from datetime import timedelta

from django.db import connection, transaction
from django.utils import timezone
from rest_framework import serializers, mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import Membership
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.models import Department
from operations.models import StaffShift, StaffLeave, ShiftHandover
from operations.views import OperationsViewSetMixin, current_tenant_id


def has_permission(request, code):
    return HasOrgPermission().has_permission(request, SimpleNamespace(required_permission=code))


def lock_worker(org_id, user_id):
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                       [f'workforce:{org_id}:{user_id}'])


def check_member(org_id, user_id):
    if not Membership.objects.filter(organization_id=org_id, user_id=user_id, is_active=True,
                                     deleted_at__isnull=True, user__is_active=True,
                                     user__deleted_at__isnull=True).exists():
        raise ValidationError({'user': 'الموظف غير نشط في المنشأة.'})


class ShiftSerializer(serializers.ModelSerializer):
    class Meta:
        model = StaffShift
        fields = ['id', 'user', 'department', 'starts_at', 'ends_at', 'status', 'checked_in_at', 'checked_out_at']
        read_only_fields = ['id', 'status', 'checked_in_at', 'checked_out_at']

    def validate(self, attrs):
        if attrs['ends_at'] <= attrs['starts_at']:
            raise serializers.ValidationError('وقت النهاية يجب أن يلي البداية.')
        if attrs['department'].organization_id != current_tenant_id(self.context['request']):
            raise serializers.ValidationError({'department': 'القسم خارج المنشأة.'})
        return attrs


class LeaveSerializer(serializers.ModelSerializer):
    class Meta:
        model = StaffLeave
        fields = ['id', 'user', 'starts_at', 'ends_at', 'reason', 'status', 'reviewed_by']
        read_only_fields = ['id', 'user', 'status', 'reviewed_by']

    def validate(self, attrs):
        if attrs['ends_at'] <= attrs['starts_at']:
            raise serializers.ValidationError('وقت النهاية يجب أن يلي البداية.')
        return attrs


class HandoverSerializer(serializers.ModelSerializer):
    class Meta:
        model = ShiftHandover
        fields = ['id', 'from_shift', 'to_shift', 'author', 'summary', 'acknowledged_at', 'created_at']
        read_only_fields = ['id', 'author', 'acknowledged_at', 'created_at']


class WorkforceMixin(OperationsViewSetMixin):
    @property
    def required_permission(self):
        if self.action == 'list':
            return None
        return super().required_permission

    def require(self, code):
        if not has_permission(self.request, code):
            raise PermissionDenied('لا تملك صلاحية هذا الإجراء.')

    def own_or_all(self, rows, field='user_id'):
        if has_permission(self.request, 'workforce.view'):
            return rows
        self.require('workforce.attend')
        return rows.filter(**{field: self.request.user.pk})


class StaffShiftViewSet(WorkforceMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = ShiftSerializer
    audit_resource = 'staff_shift'
    action_permissions = {'list': 'workforce.attend', 'create': 'workforce.manage',
                          'cancel': 'workforce.manage', 'attendance': 'workforce.attend', 'staff': 'workforce.manage',
                          'departments': 'workforce.manage', 'handover_options': 'workforce.attend'}

    @action(detail=False, methods=['get'])
    def staff(self, request):
        rows = Membership.objects.filter(organization_id=current_tenant_id(request), is_active=True,
            deleted_at__isnull=True, user__is_active=True, user__deleted_at__isnull=True
        ).values('user_id', 'user__full_name').distinct()
        return Response(list(rows))

    @action(detail=False, methods=['get'])
    def departments(self, request):
        return Response(list(Department.all_objects.filter(
            organization_id=current_tenant_id(request), is_active=True, deleted_at__isnull=True,
        ).values('id', 'name')))

    @action(detail=False, methods=['get'], url_path='handover-options')
    def handover_options(self, request):
        org = current_tenant_id(request)
        departments = StaffShift.all_objects.filter(
            organization_id=org, user=request.user, status='scheduled',
        ).values('department_id')
        rows = StaffShift.all_objects.filter(
            organization_id=org, department_id__in=departments, status='scheduled',
            starts_at__gte=timezone.now() - timedelta(days=1),
        ).order_by('starts_at')[:200]
        return Response(self.get_serializer(rows, many=True).data)

    def get_queryset(self):
        rows = StaffShift.all_objects.filter(organization_id=current_tenant_id(self.request))
        return self.own_or_all(rows) if self.action == 'list' else rows

    @transaction.atomic
    def perform_create(self, serializer):
        org = current_tenant_id(self.request)
        data = serializer.validated_data
        user = data['user']
        check_member(org, user.pk)
        lock_worker(org, user.pk)
        if StaffShift.all_objects.filter(organization_id=org, user=user, status='scheduled',
                starts_at__lt=data['ends_at'], ends_at__gt=data['starts_at']).exists():
            raise ValidationError('توجد مناوبة متداخلة.')
        if StaffLeave.all_objects.filter(organization_id=org, user=user, status='approved',
                starts_at__lt=data['ends_at'], ends_at__gt=data['starts_at']).exists():
            raise ValidationError('الموظف في إجازة معتمدة.')
        shift = serializer.save(organization_id=org)
        self.audit('CREATE', shift)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def cancel(self, request, pk=None):
        shift = self.get_object()
        lock_worker(shift.organization_id, shift.user_id)
        shift = StaffShift.all_objects.select_for_update().get(pk=shift.pk)
        if shift.checked_in_at or shift.status != 'scheduled':
            raise ValidationError('لا يمكن إلغاء المناوبة بعد بدء الدوام.')
        shift.status = 'cancelled'
        shift.save(update_fields=['status'])
        self.audit('UPDATE', shift, {'operation': 'cancel'})
        return Response(self.get_serializer(shift).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def attendance(self, request, pk=None):
        shift = StaffShift.all_objects.select_for_update().filter(
            pk=pk, organization_id=current_tenant_id(request), user=request.user,
        ).first()
        if not shift:
            raise PermissionDenied('المناوبة غير متاحة.')
        if shift.status != 'scheduled' or shift.checked_out_at:
            raise ValidationError('المناوبة مغلقة.')
        operation = request.data.get('operation')
        if operation == 'check_in' and shift.checked_in_at is None:
            shift.checked_in_at = timezone.now()
        elif operation == 'check_out' and shift.checked_in_at is not None:
            shift.checked_out_at = timezone.now()
        else:
            raise ValidationError('إجراء الدوام غير صالح.')
        shift.save(update_fields=['checked_in_at', 'checked_out_at'])
        self.audit('UPDATE', shift, {'operation': operation})
        return Response(self.get_serializer(shift).data)


class StaffLeaveViewSet(WorkforceMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = LeaveSerializer
    audit_resource = 'staff_leave'
    action_permissions = {'list': 'workforce.attend', 'create': 'workforce.attend', 'review': 'workforce.approve'}

    def get_queryset(self):
        rows = StaffLeave.all_objects.filter(organization_id=current_tenant_id(self.request))
        if self.action == 'list' and has_permission(self.request, 'workforce.approve'):
            return rows
        return self.own_or_all(rows) if self.action == 'list' else rows

    @transaction.atomic
    def perform_create(self, serializer):
        org = current_tenant_id(self.request)
        check_member(org, self.request.user.pk)
        leave = serializer.save(organization_id=org, user=self.request.user)
        self.audit('CREATE', leave)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def review(self, request, pk=None):
        leave = self.get_object()
        lock_worker(leave.organization_id, leave.user_id)
        leave = StaffLeave.all_objects.select_for_update().get(pk=leave.pk)
        if leave.user_id == request.user.pk:
            raise PermissionDenied('لا يمكنك اعتماد إجازتك بنفسك.')
        target = request.data.get('status')
        if leave.status != 'pending' or target not in ('approved', 'rejected'):
            raise ValidationError('حالة المراجعة غير صالحة.')
        if target == 'approved' and StaffShift.all_objects.filter(
            organization_id=leave.organization_id, user_id=leave.user_id, status='scheduled',
            starts_at__lt=leave.ends_at, ends_at__gt=leave.starts_at,
        ).exists():
            raise ValidationError('تتداخل الإجازة مع مناوبات مجدولة. ألغِ المناوبات المتعارضة أولاً.')
        leave.status = target
        leave.reviewed_by = request.user
        leave.save(update_fields=['status', 'reviewed_by'])
        self.audit('UPDATE', leave, {'status': target})
        return Response(self.get_serializer(leave).data)


class ShiftHandoverViewSet(WorkforceMixin, mixins.ListModelMixin, mixins.CreateModelMixin, viewsets.GenericViewSet):
    serializer_class = HandoverSerializer
    audit_resource = 'shift_handover'
    action_permissions = {'list': 'workforce.attend', 'create': 'workforce.attend', 'acknowledge': 'workforce.attend'}

    def get_queryset(self):
        from django.db.models import Q
        rows = ShiftHandover.all_objects.filter(organization_id=current_tenant_id(self.request))
        if has_permission(self.request, 'workforce.view'):
            return rows
        self.require('workforce.attend')
        return rows.filter(Q(from_shift__user=self.request.user) | Q(to_shift__user=self.request.user))

    @transaction.atomic
    def perform_create(self, serializer):
        org = current_tenant_id(self.request)
        source, target = serializer.validated_data['from_shift'], serializer.validated_data['to_shift']
        if source.organization_id != org or target.organization_id != org or source.user_id != self.request.user.pk:
            raise PermissionDenied('يجب أن تكون مناوبتك هي مصدر التسليم ضمن المنشأة.')
        if source.pk == target.pk or source.department_id != target.department_id or source.status != 'scheduled' or target.status != 'scheduled' or target.starts_at < source.starts_at:
            raise ValidationError('اختر مناوبة لاحقة في القسم نفسه.')
        handover = serializer.save(organization_id=org, author=self.request.user)
        self.audit('CREATE', handover)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def acknowledge(self, request, pk=None):
        row = self.get_object()
        row = ShiftHandover.all_objects.select_for_update().get(pk=row.pk)
        if row.to_shift.user_id != request.user.pk:
            raise PermissionDenied('يؤكد التسليم صاحب المناوبة المستلمة.')
        if row.acknowledged_at:
            raise ValidationError('تم تأكيد التسليم مسبقاً.')
        row.acknowledged_at = timezone.now()
        row.save(update_fields=['acknowledged_at'])
        self.audit('UPDATE', row, {'operation': 'acknowledge'})
        return Response(self.get_serializer(row).data)
