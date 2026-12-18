from django.db import connection, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import serializers, mixins, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.response import Response

from accounts.models import Membership
from clinical.access import accessible_patient_ids
from clinical.models import Encounter, ClinicalOrder
from core.models import Organization
from operations.models import EmergencyVisit, SurgeryRoom, SurgeryBooking, ImagingReport, CareReferral, BedAdmission
from operations.views import OperationsViewSetMixin, current_tenant_id


class EncounterInput(serializers.ModelSerializer):
    def validate_encounter(self, encounter):
        org = current_tenant_id(self.context['request'])
        if encounter.organization_id != org or encounter.deleted_at or encounter.patient_id not in accessible_patient_ids(org, 'encounters'):
            raise serializers.ValidationError('الزيارة غير متاحة.')
        return encounter


class EmergencySerializer(EncounterInput):
    class Meta:
        model = EmergencyVisit
        fields = ['id', 'encounter', 'priority', 'status', 'recorded_by', 'created_at']
        read_only_fields = ['id', 'status', 'recorded_by', 'created_at']


class RoomSerializer(serializers.ModelSerializer):
    class Meta:
        model = SurgeryRoom
        fields = ['id', 'department', 'name', 'is_active']
        read_only_fields = ['id']

    def validate_department(self, value):
        if value.organization_id != current_tenant_id(self.context['request']) or not value.is_active:
            raise serializers.ValidationError('القسم غير متاح.')
        return value


class BookingSerializer(EncounterInput):
    class Meta:
        model = SurgeryBooking
        fields = ['id', 'encounter', 'room', 'starts_at', 'ends_at', 'status', 'team', 'procedure', 'notes']
        read_only_fields = ['id', 'status']

    def validate(self, attrs):
        org = current_tenant_id(self.context['request'])
        if attrs['room'].organization_id != org or not attrs['room'].is_active or attrs['ends_at'] <= attrs['starts_at']:
            raise serializers.ValidationError('الغرفة أو الفترة غير صالحة.')
        team = {u.pk for u in attrs.get('team', [])}
        active = set(Membership.objects.filter(organization_id=org, user_id__in=team, is_active=True,
            deleted_at__isnull=True, user__is_active=True, user__deleted_at__isnull=True).values_list('user_id', flat=True))
        if team != active:
            raise serializers.ValidationError({'team': 'الفريق يجب أن يكون من موظفي المنشأة.'})
        return attrs


class ReportSerializer(serializers.ModelSerializer):
    class Meta:
        model = ImagingReport
        fields = ['id', 'order', 'author', 'report', 'status', 'created_at']
        read_only_fields = ['id', 'author', 'status', 'created_at']

    def validate_order(self, order):
        org = current_tenant_id(self.context['request'])
        if order.organization_id != org or order.order_type != 'radiology' or order.status != 'pending' or order.deleted_at:
            raise serializers.ValidationError('طلب الأشعة غير متاح.')
        if order.patient_id not in accessible_patient_ids(org, 'clinical_orders'):
            raise serializers.ValidationError('لا يوجد إذن للوصول إلى الطلب.')
        return order


class ReferralSerializer(EncounterInput):
    class Meta:
        model = CareReferral
        fields = ['id', 'encounter', 'target', 'patient_id_snapshot', 'reason', 'status',
                  'created_by', 'reviewed_by', 'created_at']
        read_only_fields = ['id', 'patient_id_snapshot', 'status', 'created_by', 'reviewed_by', 'created_at']

    def validate_target(self, target):
        if target.pk == current_tenant_id(self.context['request']) or not target.is_active or not (target.enabled_modules or {}).get('clinical'):
            raise serializers.ValidationError('المنشأة المستقبلة غير متاحة.')
        return target


class CareMixin(OperationsViewSetMixin, mixins.ListModelMixin, mixins.CreateModelMixin,
                mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    model = None
    patient_path = None
    patient_scope = 'encounters'
    required_module = 'clinical'
    action_permissions = {'list': 'clinical.view', 'retrieve': 'clinical.view', 'create': 'clinical.create',
                          'transition': 'clinical.update', 'finalize': 'clinical.update'}

    def get_queryset(self):
        org = current_tenant_id(self.request)
        rows = self.model.all_objects.filter(organization_id=org)
        if self.patient_path:
            rows = rows.filter(**{self.patient_path + '__in': accessible_patient_ids(org, self.patient_scope)})
        return rows

    def perform_create(self, serializer):
        obj = serializer.save(organization_id=current_tenant_id(self.request))
        self.audit('CREATE', obj)


class EmergencyViewSet(CareMixin):
    model = EmergencyVisit
    serializer_class = EmergencySerializer
    audit_resource = 'emergency_visit'
    patient_path = 'encounter__patient_id'

    @transaction.atomic
    def perform_create(self, serializer):
        obj = serializer.save(organization_id=current_tenant_id(self.request), recorded_by=self.request.user)
        self.audit('CREATE', obj)

    action_permissions = {**CareMixin.action_permissions, 'triage': 'clinical.update'}

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def triage(self, request, pk=None):
        obj = self.get_object()
        obj = EmergencyVisit.all_objects.select_for_update().get(pk=obj.pk)
        priority = request.data.get('priority')
        if obj.status == 'closed' or not isinstance(priority, str) or priority not in dict(EmergencyVisit._meta.get_field('priority').choices):
            raise ValidationError('لا يمكن تسجيل الأولوية المطلوبة.')
        obj.priority = priority
        obj.save(update_fields=['priority'])
        self.audit('UPDATE', obj, {'operation': 'triage', 'priority': priority})
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        obj = self.get_object()
        obj = EmergencyVisit.all_objects.select_for_update().get(pk=obj.pk)
        target = request.data.get('status')
        allowed = {'waiting': ('in_care', 'closed'), 'in_care': ('admitted', 'closed'), 'admitted': ('closed',)}
        if target not in allowed.get(obj.status, ()):
            raise ValidationError('انتقال حالة غير صالح.')
        if target == 'admitted' and not BedAdmission.all_objects.filter(
            encounter_id=obj.encounter_id, organization_id=obj.organization_id, discharged_at__isnull=True,
        ).exists():
            raise ValidationError('سجّل قبول التنويم أولاً.')
        obj.status = target
        obj.save(update_fields=['status'])
        self.audit('UPDATE', obj, {'status': target})
        return Response(self.get_serializer(obj).data)


class SurgeryRoomViewSet(CareMixin, mixins.UpdateModelMixin, mixins.DestroyModelMixin):
    model = SurgeryRoom
    serializer_class = RoomSerializer
    audit_resource = 'surgery_room'
    http_method_names = ['get', 'post', 'patch', 'delete', 'head', 'options']
    action_permissions = {**CareMixin.action_permissions, 'create': 'clinical.update',
                          'partial_update': 'clinical.update', 'destroy': 'clinical.update'}

    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)

    def ensure_unused(self, room):
        with connection.cursor() as cursor:
            cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))', [f'surgery-room:{room.pk}'])
        if SurgeryBooking.all_objects.filter(room=room, status__in=['scheduled', 'in_progress']).exists():
            raise ValidationError('توجد عمليات مجدولة أو جارية لهذه الغرفة.')

    @transaction.atomic
    def perform_update(self, serializer):
        if serializer.validated_data.get('is_active') is False:
            self.ensure_unused(serializer.instance)
        room = serializer.save()
        self.audit('UPDATE', room)

    @transaction.atomic
    def perform_destroy(self, instance):
        self.ensure_unused(instance)
        instance.is_active = False
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['is_active', 'deleted_at'])
        self.audit('DELETE', instance, {'soft_delete': True})


class SurgeryBookingViewSet(CareMixin):
    model = SurgeryBooking
    serializer_class = BookingSerializer
    audit_resource = 'surgery_booking'
    patient_path = 'encounter__patient_id'

    @transaction.atomic
    def perform_create(self, serializer):
        room = serializer.validated_data['room']
        with connection.cursor() as cursor:
            cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))', [f'surgery-room:{room.pk}'])
        data = serializer.validated_data
        if not SurgeryRoom.all_objects.filter(pk=room.pk, is_active=True, deleted_at__isnull=True).exists():
            raise ValidationError('الغرفة غير متاحة.')
        if SurgeryBooking.all_objects.filter(room=room, status__in=['scheduled', 'in_progress'],
                starts_at__lt=data['ends_at'], ends_at__gt=data['starts_at']).exists():
            raise ValidationError('الغرفة محجوزة خلال الفترة.')
        team = data.pop('team', [])
        booking = serializer.save(organization_id=current_tenant_id(self.request))
        booking.team.set(team)
        self.audit('CREATE', booking)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        obj = self.get_object()
        obj = SurgeryBooking.all_objects.select_for_update().get(pk=obj.pk)
        target = request.data.get('status')
        if target not in {'scheduled': ('in_progress', 'cancelled'), 'in_progress': ('completed',)}.get(obj.status, ()):
            raise ValidationError('انتقال حالة غير صالح.')
        obj.status = target
        if target == 'completed':
            notes = request.data.get('notes', '')
            if not isinstance(notes, str) or not notes.strip():
                raise ValidationError({'notes': 'وثّق الإجراء قبل الإغلاق.'})
            obj.notes = notes.strip()
        obj.save(update_fields=['status', 'notes'])
        self.audit('UPDATE', obj, {'status': target})
        return Response(self.get_serializer(obj).data)


class ImagingReportViewSet(CareMixin):
    model = ImagingReport
    serializer_class = ReportSerializer
    audit_resource = 'imaging_report'
    patient_path = 'order__patient_id'
    patient_scope = 'clinical_orders'

    @transaction.atomic
    def perform_create(self, serializer):
        order = ClinicalOrder.all_objects.select_for_update().get(pk=serializer.validated_data['order'].pk)
        if ImagingReport.all_objects.filter(order=order).exists():
            raise ValidationError('يوجد تقرير لهذا الطلب.')
        obj = serializer.save(organization_id=current_tenant_id(self.request), author=self.request.user)
        self.audit('CREATE', obj)

    action_permissions = {**CareMixin.action_permissions, 'revise': 'clinical.update'}

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def revise(self, request, pk=None):
        obj = self.get_object()
        obj = ImagingReport.all_objects.select_for_update().get(pk=obj.pk)
        report = request.data.get('report')
        if obj.status != 'draft' or not isinstance(report, str) or not report.strip():
            raise ValidationError('أدخل نصاً لتعديل مسودة التقرير.')
        obj.report = report.strip()
        obj.save(update_fields=['report', 'updated_at'])
        self.audit('UPDATE', obj, {'operation': 'revise'})
        return Response(self.get_serializer(obj).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def finalize(self, request, pk=None):
        obj = self.get_object()
        obj = ImagingReport.all_objects.select_for_update().get(pk=obj.pk)
        if obj.status != 'draft':
            raise ValidationError('التقرير معتمد مسبقاً.')
        order = ClinicalOrder.all_objects.select_for_update().get(pk=obj.order_id)
        if order.status != 'pending':
            raise ValidationError('الطلب غير معلق.')
        obj.status = 'final'
        obj.save(update_fields=['status', 'updated_at'])
        order.status = 'completed'
        order.save(update_fields=['status', 'updated_at'])
        self.audit('UPDATE', obj, {'operation': 'finalize'})
        return Response(self.get_serializer(obj).data)


class CareReferralViewSet(CareMixin):
    model = CareReferral
    serializer_class = ReferralSerializer
    audit_resource = 'care_referral'
    action_permissions = {**CareMixin.action_permissions, 'targets': 'clinical.create'}

    def get_queryset(self):
        org = current_tenant_id(self.request)
        patients = accessible_patient_ids(org, 'encounters')
        return CareReferral.all_objects.filter(
            Q(organization_id=org) | Q(target_id=org), patient_id_snapshot__in=patients,
        )

    @action(detail=False, methods=['get'])
    def targets(self, request):
        search = request.query_params.get('search', '').strip()[:100]
        rows = Organization.objects.filter(is_active=True, deleted_at__isnull=True, enabled_modules__clinical=True)
        rows = rows.exclude(pk=current_tenant_id(request))
        if search:
            rows = rows.filter(name__icontains=search)
        return Response(list(rows.order_by('name').values('id', 'name')[:100]))

    @transaction.atomic
    def perform_create(self, serializer):
        obj = serializer.save(organization_id=current_tenant_id(self.request), created_by=self.request.user,
                              patient_id_snapshot=serializer.validated_data['encounter'].patient_id)
        self.audit('CREATE', obj)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        obj = self.get_object()
        obj = CareReferral.all_objects.select_for_update().get(pk=obj.pk)
        org = current_tenant_id(request)
        target = request.data.get('status')
        if obj.status != 'requested':
            raise ValidationError('الإحالة مغلقة للمراجعة.')
        if org == obj.target_id and target in ('accepted', 'rejected'):
            obj.reviewed_by = request.user
        elif org == obj.organization_id and target == 'cancelled':
            pass
        else:
            raise PermissionDenied('الإجراء غير متاح لهذه المنشأة.')
        obj.status = target
        obj.save(update_fields=['status', 'reviewed_by', 'updated_at'])
        self.audit('UPDATE', obj, {'status': target})
        return Response(self.get_serializer(obj).data)
