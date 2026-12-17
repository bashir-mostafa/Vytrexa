from django.core.exceptions import ValidationError as DjangoValidationError
from datetime import date
from decimal import Decimal
from types import SimpleNamespace

from django.db import transaction
from django.db.models import Count, Q, Sum, OuterRef, Subquery, Value, DecimalField, F, Avg
from django.db.models.functions import Coalesce
from django.utils import timezone
from rest_framework import mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.pagination import PageNumberPagination
from rest_framework.exceptions import ValidationError, PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.models import Membership
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
from core.models import Department
from operations.appointment_workflow import transition_appointment
from patients.access_history import record_patient_reads, response_patient_ids
from operations.models import (
    Appointment,
    Bed,
    BedAdmission,
    BedMovement,
    InpatientNote,
    Invoice,
    InsuranceClaim,
    InvoiceItem,
    MedicationStock,
    Payment,
    Ward,
)
from operations.serializers import (
    AppointmentSerializer,
    AppointmentTransitionSerializer,
    BedAdmissionSerializer,
    BedSerializer,
    BedMovementSerializer,
    InpatientNoteSerializer,
    InvoiceItemSerializer,
    InvoiceSerializer,
    InsuranceClaimSerializer,
    MedicationStockSerializer,
    PaymentSerializer,
    WardSerializer,
)


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


def save_with_validation(serializer, **kwargs):
    try:
        return serializer.save(**kwargs)
    except DjangoValidationError as error:
        if hasattr(error, 'message_dict'):
            raise ValidationError(error.message_dict) from error
        raise ValidationError(error.messages) from error


class OperationsViewSetMixin:
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    action_permissions = {}
    audit_resource = 'operations'
    required_module = 'operations'
    patient_access_resource = None

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'operations.view')

    def audit(self, action, instance=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource=self.audit_resource,
            resource_id=str(instance.pk) if instance is not None else None,
            metadata=metadata,
        )

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', metadata={'operation': 'list'})
        if self.patient_access_resource:
            record_patient_reads(request, response_patient_ids(response.data), self.patient_access_resource, basis_override='facility_record')
        return response

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self.audit('READ', instance)
        if self.patient_access_resource:
            record_patient_reads(request, [instance.patient_id], self.patient_access_resource, operation='retrieve', basis_override='facility_record')
        return Response(self.get_serializer(instance).data)

    def perform_update(self, serializer):
        instance = save_with_validation(serializer)
        self.audit('UPDATE', instance)

    def perform_destroy(self, instance):
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit('DELETE', instance)


class MedicationStockViewSet(
    OperationsViewSetMixin,
    viewsets.ModelViewSet,
):
    serializer_class = MedicationStockSerializer
    audit_resource = 'medication_stock'
    action_permissions = {
        'list': 'operations.stock.view',
        'retrieve': 'operations.stock.view',
        'create': 'operations.stock.manage',
        'update': 'operations.stock.manage',
        'partial_update': 'operations.stock.manage',
        'destroy': 'operations.stock.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return MedicationStock.all_objects.none()
        return MedicationStock.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        )

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)


class AppointmentViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    patient_access_resource = 'appointment'
    serializer_class = AppointmentSerializer
    audit_resource = 'appointment'
    action_permissions = {
        'list': 'operations.appointments.view',
        'retrieve': 'operations.appointments.view',
        'create': 'operations.appointments.manage',
        'update': 'operations.appointments.manage',
        'partial_update': 'operations.appointments.manage',
        'destroy': 'operations.appointments.manage',
        'queue': 'operations.appointments.view',
        'transition': 'operations.appointments.manage',
        'booking_options': 'operations.appointments.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Appointment.all_objects.none()
        rows = Appointment.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('department', 'patient', 'provider')
        if self.action in ('update', 'partial_update', 'transition', 'destroy'):
            rows = rows.select_for_update(of=('self',))
        return rows

    @action(detail=False, methods=['get'])
    def queue(self, request):
        tenant = current_tenant_id(request)
        if tenant is None:
            raise ValidationError({'organization': 'اختر منشأة نشطة.'})
        raw_date = request.query_params.get('date')
        try:
            day = date.fromisoformat(raw_date) if raw_date else timezone.localdate()
        except ValueError:
            raise ValidationError({'date': 'أدخل تاريخًا صالحًا.'})
        departments = Department.all_objects.filter(organization_id=tenant, is_active=True, deleted_at__isnull=True)
        rows = self.get_queryset().filter(appointment_date__date=day)
        department = request.query_params.get('department')
        if department:
            if not department.isdigit() or not departments.filter(pk=int(department)).exists():
                raise ValidationError({'department': 'القسم غير متاح في المنشأة.'})
            rows = rows.filter(department_id=int(department))
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            match = Q(patient__full_name__icontains=search) | Q(patient__vytrexa_uid__iexact=search)
            if search.isdigit():
                match |= Q(queue_number=int(search))
            rows = rows.filter(match)
        counts = dict(rows.order_by().values('status').annotate(total=Count('id')).values_list('status', 'total'))
        selected = request.query_params.get('status')
        if selected:
            if selected not in dict(Appointment.STATUS_CHOICES):
                raise ValidationError({'status': 'حالة غير معروفة.'})
            rows = rows.filter(status=selected)
        can_view_clinical = (
            IsModuleEnabled().has_permission(request, SimpleNamespace(required_module='clinical'))
            and HasOrgPermission().has_permission(request, SimpleNamespace(required_permission='clinical.view'))
        )
        can_create_clinical = can_view_clinical and HasOrgPermission().has_permission(
            request, SimpleNamespace(required_permission='clinical.create'),
        )
        can_manage = HasOrgPermission().has_permission(
            request, SimpleNamespace(required_permission='operations.appointments.manage'),
        )
        if can_view_clinical:
            rows = rows.select_related('clinical_encounter')
        paginator = PageNumberPagination()
        paginator.page_size = 25
        page = paginator.paginate_queryset(rows.order_by('department_id', 'queue_number', 'id'), request, view=self)
        result = [{
            'id': item.pk, 'patient': item.patient_id, 'patient_name': item.patient.full_name,
            'department': item.department_id, 'department_name': item.department.name,
            'provider_name': item.provider.full_name if item.provider_id else '',
            'appointment_date': item.appointment_date, 'queue_number': item.queue_number, 'status': item.status,
            'checked_in_at': item.checked_in_at, 'started_at': item.started_at,
            'completed_at': item.completed_at,
            'encounter_id': getattr(item, 'clinical_encounter', None).pk if can_view_clinical and getattr(item, 'clinical_encounter', None) else None,
            'can_start_encounter': bool(can_create_clinical and (not item.provider_id or item.provider_id == request.user.pk or can_manage)),
            'next_statuses': Appointment.TRANSITIONS.get(item.status, ()),
        } for item in page]
        self.audit('READ', metadata={'operation': 'queue', 'date': day.isoformat()})
        record_patient_reads(request, [item.patient_id for item in page], 'appointment', basis_override='facility_record')
        response = paginator.get_paginated_response(result)
        response.data.update({
            'date': day.isoformat(), 'timezone': timezone.get_current_timezone_name(), 'counts': counts,
            'departments': list(departments.order_by('name').values('id', 'name')),
        })
        return response

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        appointment = self.get_object()
        serializer = AppointmentTransitionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        target = serializer.validated_data['status']
        reason = serializer.validated_data['reason']
        previous = transition_appointment(appointment, target, reason)
        self.audit('UPDATE', appointment, metadata={'previous_status': previous, 'status': target, 'reason': reason})
        return Response(self.get_serializer(appointment).data)

    @action(detail=False, methods=['get'])
    def booking_options(self, request):
        tenant = current_tenant_id(request)
        if tenant is None:
            raise ValidationError({'organization': 'اختر منشأة نشطة.'})
        members = Membership.objects.filter(
            organization_id=tenant, is_active=True, deleted_at__isnull=True,
            user__is_active=True, user__deleted_at__isnull=True,
        ).select_related('user')
        providers = {}
        for member in members:
            if member.get_effective_permissions().get('clinical.create'):
                providers[member.user_id] = {'id': member.user_id, 'name': member.user.full_name}
        return Response({'providers': sorted(providers.values(), key=lambda item: item['name'])})

    @transaction.atomic
    def update(self, request, *args, **kwargs):
        return super().update(request, *args, **kwargs)

    @transaction.atomic
    def destroy(self, request, *args, **kwargs):
        return super().destroy(request, *args, **kwargs)

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit(
            'CREATE',
            instance,
            metadata={'queue_number': instance.queue_number},
        )

    @transaction.atomic
    def perform_update(self, serializer):
        appointment = serializer.instance
        target = serializer.validated_data.get('status', appointment.status)
        if target != appointment.status:
            if set(serializer.validated_data) - {'status'}:
                raise ValidationError({'status': 'غيّر الحالة في طلب مستقل عن تعديل الموعد.'})
            previous = transition_appointment(appointment, target)
            self.audit('UPDATE', appointment, metadata={'previous_status': previous, 'status': target})
            return
        if appointment.status != 'scheduled':
            raise ValidationError('يمكن تعديل بيانات الموعد المحجوز فقط.')
        save_with_validation(serializer)
        self.audit('UPDATE', appointment)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.status not in ('scheduled', 'cancelled'):
            raise ValidationError('Only scheduled or cancelled appointments can be removed.')
        super().perform_destroy(instance)


class InvoiceViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    patient_access_resource = 'invoice'
    serializer_class = InvoiceSerializer
    audit_resource = 'invoice'
    action_permissions = {
        'list': 'operations.billing.view',
        'retrieve': 'operations.billing.view',
        'create': 'operations.billing.manage',
        'destroy': 'operations.billing.manage',
        'service_options': 'operations.billing.manage',
        'add_service': 'operations.billing.manage',
        'summary': 'operations.billing.view',
        'workspace': 'operations.billing.view',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Invoice.all_objects.none()
        money = DecimalField(max_digits=12, decimal_places=2)
        payments = Payment.all_objects.filter(
            invoice_id=OuterRef('pk'), organization_id=tenant_id, deleted_at__isnull=True,
        ).order_by().values('invoice_id').annotate(total=Sum('amount')).values('total')
        return Invoice.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('patient', 'encounter').annotate(
            paid_amount=Coalesce(Subquery(payments, output_field=money), Value(0), output_field=money),
        ).annotate(balance=F('total_amount') - F('paid_amount'))

    @action(detail=False, methods=['get'])
    def summary(self, request):
        rows = self.get_queryset()
        totals = rows.aggregate(total=Sum('total_amount'), paid=Sum('paid_amount'), outstanding=Sum('balance'))
        self.audit('READ', metadata={'operation': 'financial_summary'})
        return Response({key: str(value or '0.00') for key, value in totals.items()})

    @action(detail=False, methods=['get'])
    def workspace(self, request):
        rows = self.get_queryset()
        status_filter = request.query_params.get('status', '')
        if status_filter in dict(Invoice.STATUS_CHOICES):
            rows = rows.filter(status=status_filter)
        search = request.query_params.get('search', '').strip()
        if search:
            if not search.isdigit() or len(search) > 18:
                raise ValidationError({'search': 'أدخل رقم فاتورة أو مريض صالحاً.'})
            rows = rows.filter(Q(pk=int(search)) | Q(patient_id=int(search)))
        paginator = PageNumberPagination()
        paginator.page_size = 25
        page = paginator.paginate_queryset(rows.order_by('-created_at', '-pk'), request)
        self.audit('READ', metadata={'operation': 'financial_workspace'})
        return paginator.get_paginated_response(self.get_serializer(page, many=True).data)

    @action(detail=True, methods=['get'], url_path='service-options')
    def service_options(self, request, pk=None):
        from operations.billing_services import service_sources
        invoice = self.get_object()
        kind = request.query_params.get('type', '')
        source = service_sources(invoice.organization_id, invoice.patient_id).get(kind)
        if source is None:
            raise ValidationError({'type': 'اختر نوع خدمة صالحاً.'})
        billed = InvoiceItem.all_objects.filter(
            organization_id=invoice.organization_id, item_type=kind, deleted_at__isnull=True,
        ).exclude(reference_id__isnull=True).values('reference_id')
        rows = source[0].exclude(pk__in=Subquery(billed))
        search = request.query_params.get('search', '').strip()
        if search:
            if not search.isdigit() or len(search) > 18:
                raise ValidationError({'search': 'أدخل رقم الخدمة.'})
            rows = rows.filter(pk=int(search))
        rows = rows.order_by('-pk').values('id', source[1])[:100]
        self.audit('READ', invoice, metadata={'operation': 'service_options', 'type': kind})
        return Response([{'id': row['id'], 'label': str(row[source[1]] or row['id'])} for row in rows])

    @action(detail=True, methods=['post'], url_path='add-service')
    @transaction.atomic
    def add_service(self, request, pk=None):
        invoice = self.get_object()
        if not request.data.get('reference_id'):
            raise ValidationError({'reference_id': 'اختر خدمة مكتملة.'})
        serializer = InvoiceItemSerializer(
            data={**request.data, 'invoice': invoice.pk}, context=self.get_serializer_context(),
        )
        serializer.is_valid(raise_exception=True)
        item = save_with_validation(serializer, organization_id=invoice.organization_id)
        self.audit('CREATE', item, metadata={'invoice_id': invoice.pk, 'reference_id': item.reference_id})
        return Response(InvoiceItemSerializer(item).data, status=status.HTTP_201_CREATED)

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)

    @transaction.atomic
    def perform_destroy(self, instance):
        invoice = Invoice.all_objects.select_for_update().get(pk=instance.pk)
        if InsuranceClaim.all_objects.filter(invoice_id=invoice.pk).exists():
            raise ValidationError('لا يمكن إلغاء فاتورة مرتبطة بمطالبة تأمين.')
        if invoice.status != 'unpaid' or Payment.all_objects.filter(
            invoice_id=invoice.pk,
            deleted_at__isnull=True,
        ).exists():
            raise ValidationError('Only unpaid invoices without payments can be voided.')
        super().perform_destroy(invoice)


class InvoiceItemViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.UpdateModelMixin,
    mixins.DestroyModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = InvoiceItemSerializer
    audit_resource = 'invoice_item'
    action_permissions = {
        'list': 'operations.billing.view',
        'create': 'operations.billing.manage',
        'update': 'operations.billing.manage',
        'partial_update': 'operations.billing.manage',
        'destroy': 'operations.billing.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return InvoiceItem.all_objects.none()
        rows = InvoiceItem.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('invoice')
        invoice = self.request.query_params.get('invoice')
        if invoice:
            if not invoice.isdigit() or len(invoice) > 18:
                raise ValidationError({'invoice': 'رقم الفاتورة غير صالح.'})
            rows = rows.filter(invoice_id=int(invoice))
        return rows

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit(
            'CREATE',
            instance,
            metadata={'invoice_id': instance.invoice_id, 'total_price': str(instance.total_price)},
        )

    @transaction.atomic
    def perform_update(self, serializer):
        item = serializer.instance
        invoice = Invoice.all_objects.select_for_update().get(pk=item.invoice_id)
        if invoice.status != 'unpaid' or Payment.all_objects.filter(
            invoice_id=invoice.pk,
            deleted_at__isnull=True,
        ).exists():
            raise ValidationError('Only items on unpaid invoices can be changed.')
        new_invoice = serializer.validated_data.get('invoice', invoice)
        if new_invoice.pk != invoice.pk:
            raise ValidationError({'invoice': 'An invoice item cannot be moved to another invoice.'})
        instance = save_with_validation(serializer)
        self.audit('UPDATE', instance, metadata={'invoice_id': invoice.pk})

    @transaction.atomic
    def perform_destroy(self, instance):
        invoice = Invoice.all_objects.select_for_update().get(pk=instance.invoice_id)
        if InsuranceClaim.all_objects.filter(invoice_id=invoice.pk).exclude(status='draft').exists():
            raise ValidationError('لا يمكن تغيير بنود فاتورة بعد إرسال مطالبة التأمين.')
        if invoice.status != 'unpaid' or Payment.all_objects.filter(
            invoice_id=invoice.pk,
            deleted_at__isnull=True,
        ).exists():
            raise ValidationError('Only items on unpaid invoices without payments can be removed.')
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        invoice.recalculate_totals()
        self.audit('DELETE', instance, metadata={'invoice_id': invoice.pk})


class PaymentViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    viewsets.GenericViewSet,
):
    serializer_class = PaymentSerializer
    audit_resource = 'payment'
    action_permissions = {
        'list': 'operations.billing.view',
        'create': 'operations.billing.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Payment.all_objects.none()
        rows = Payment.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('invoice', 'received_by')
        invoice = self.request.query_params.get('invoice')
        if invoice:
            if not invoice.isdigit() or len(invoice) > 18:
                raise ValidationError({'invoice': 'رقم الفاتورة غير صالح.'})
            rows = rows.filter(invoice_id=int(invoice))
        return rows

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
            received_by=self.request.user,
        )
        self.audit(
            'CREATE',
            instance,
            metadata={
                'invoice_id': instance.invoice_id,
                'amount': str(instance.amount),
                'payment_method': instance.payment_method,
            },
        )


class InsuranceClaimViewSet(
    OperationsViewSetMixin, mixins.ListModelMixin, mixins.RetrieveModelMixin,
    mixins.CreateModelMixin, mixins.UpdateModelMixin, viewsets.GenericViewSet,
):
    serializer_class = InsuranceClaimSerializer
    audit_resource = 'insurance_claim'
    action_permissions = {
        'list': 'operations.billing.view', 'retrieve': 'operations.billing.view',
        'create': 'operations.billing.manage', 'update': 'operations.billing.manage',
        'partial_update': 'operations.billing.manage', 'transition': 'operations.billing.manage',
    }

    def get_queryset(self):
        rows = InsuranceClaim.all_objects.filter(
            organization_id=current_tenant_id(self.request),
        ).select_related('invoice')
        invoice = self.request.query_params.get('invoice')
        if invoice:
            if not invoice.isdigit() or len(invoice) > 18:
                raise ValidationError({'invoice': 'رقم الفاتورة غير صالح.'})
            rows = rows.filter(invoice_id=int(invoice))
        return rows

    def locked_invoice(self, invoice_id):
        invoice = Invoice.all_objects.select_for_update().filter(
            pk=invoice_id, organization_id=current_tenant_id(self.request), deleted_at__isnull=True,
        ).first()
        if invoice is None:
            raise ValidationError('الفاتورة غير متاحة.')
        return invoice

    def check_amount(self, invoice, amount):
        paid = Payment.all_objects.filter(invoice_id=invoice.pk, deleted_at__isnull=True).aggregate(
            total=Sum('amount'),
        )['total'] or 0
        if amount > invoice.total_amount - paid:
            raise ValidationError({'requested_amount': 'المبلغ يتجاوز الرصيد المتبقي.'})
        return invoice.total_amount - paid

    @transaction.atomic
    def perform_create(self, serializer):
        invoice = self.locked_invoice(serializer.validated_data['invoice'].pk)
        if InsuranceClaim.all_objects.filter(invoice_id=invoice.pk).exists():
            raise ValidationError({'invoice': 'توجد مطالبة لهذه الفاتورة.'})
        self.check_amount(invoice, serializer.validated_data['requested_amount'])
        claim = serializer.save(organization_id=invoice.organization_id, created_by=self.request.user)
        self.audit('CREATE', claim)

    @transaction.atomic
    def perform_update(self, serializer):
        invoice = self.locked_invoice(serializer.instance.invoice_id)
        claim = InsuranceClaim.all_objects.select_for_update().get(pk=serializer.instance.pk)
        if claim.status != 'draft':
            raise ValidationError('يمكن تعديل المسودة فقط.')
        self.check_amount(invoice, serializer.validated_data.get('requested_amount', claim.requested_amount))
        serializer.instance = claim
        self.audit('UPDATE', serializer.save())

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transition(self, request, pk=None):
        claim = self.get_object()
        invoice = self.locked_invoice(claim.invoice_id)
        claim = InsuranceClaim.all_objects.select_for_update().get(pk=claim.pk)
        target = request.data.get('status')
        allowed = {'draft': ('submitted',), 'submitted': ('approved', 'rejected'),
                   'approved': ('settled',), 'rejected': ('draft',)}
        if target not in allowed.get(claim.status, ()):
            raise ValidationError({'status': 'انتقال حالة غير صالح.'})
        if target == 'submitted':
            self.check_amount(invoice, claim.requested_amount)
        if target == 'approved':
            from rest_framework import serializers
            approved = serializers.DecimalField(max_digits=12, decimal_places=2, min_value=Decimal('0.01')).run_validation(request.data.get('approved_amount'))
            if approved > claim.requested_amount:
                raise ValidationError({'approved_amount': 'المبلغ المعتمد يتجاوز المطلوب.'})
            claim.approved_amount = approved
        if target == 'settled':
            if claim.approved_amount is None:
                raise ValidationError('لا يوجد مبلغ معتمد.')
            self.check_amount(invoice, claim.approved_amount)
            claim.payment = Payment.all_objects.create(
                organization_id=invoice.organization_id, invoice=invoice, amount=claim.approved_amount,
                payment_method='insurance', received_by=request.user,
            )
            AuditLog.objects.create(
                user=request.user, organization_id=invoice.organization_id, action='CREATE',
                resource='payment', resource_id=str(claim.payment_id),
                metadata={'invoice_id': invoice.pk, 'amount': str(claim.approved_amount), 'payment_method': 'insurance'},
            )
        previous = claim.status
        claim.status = target
        claim.save(update_fields=['status', 'approved_amount', 'payment', 'updated_at'])
        self.audit('UPDATE', claim, metadata={'previous_status': previous, 'status': target, 'payment_id': claim.payment_id})
        return Response(self.get_serializer(claim).data)


class WardViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    serializer_class = WardSerializer
    audit_resource = 'ward'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'update': 'operations.beds.manage',
        'partial_update': 'operations.beds.manage',
        'destroy': 'operations.beds.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Ward.all_objects.none()
        return Ward.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('department')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)

    @transaction.atomic
    def perform_destroy(self, instance):
        if Bed.all_objects.filter(ward_id=instance.pk, deleted_at__isnull=True).exists():
            raise ValidationError('A ward can only be removed after all its beds have been removed.')
        super().perform_destroy(instance)


class BedViewSet(OperationsViewSetMixin, viewsets.ModelViewSet):
    serializer_class = BedSerializer
    audit_resource = 'bed'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'update': 'operations.beds.manage',
        'partial_update': 'operations.beds.manage',
        'destroy': 'operations.beds.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Bed.all_objects.none()
        return Bed.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('ward')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance)

    @transaction.atomic
    def perform_destroy(self, instance):
        if instance.status == 'occupied' or BedAdmission.all_objects.filter(
            bed_id=instance.pk,
            discharged_at__isnull=True,
            deleted_at__isnull=True,
        ).exists():
            raise ValidationError('An occupied bed with an active admission cannot be removed.')
        super().perform_destroy(instance)


class BedAdmissionViewSet(
    OperationsViewSetMixin,
    mixins.ListModelMixin,
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    viewsets.GenericViewSet,
):
    patient_access_resource = 'bed_admission'
    serializer_class = BedAdmissionSerializer
    audit_resource = 'bed_admission'
    action_permissions = {
        'list': 'operations.beds.view',
        'retrieve': 'operations.beds.view',
        'create': 'operations.beds.manage',
        'discharge': 'operations.beds.manage',
        'transfer': 'operations.beds.manage',
        'movements': 'operations.beds.view',
        'notes': 'operations.beds.view',
        'worklist': 'operations.beds.view',
        'statistics': 'operations.beds.view',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return BedAdmission.all_objects.none()
        return BedAdmission.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('bed', 'patient', 'encounter')

    @transaction.atomic
    def perform_create(self, serializer):
        instance = save_with_validation(
            serializer,
            organization_id=current_tenant_id(self.request),
        )
        self.audit('CREATE', instance, metadata={'bed_id': instance.bed_id})

    @action(detail=False, methods=['get'])
    def worklist(self, request):
        rows = self.get_queryset().filter(discharged_at__isnull=True)
        search = request.query_params.get('patient', '').strip()
        if search:
            if not search.isdigit() or len(search) > 18:
                raise ValidationError({'patient': 'أدخل رقم مريض صالحاً.'})
            rows = rows.filter(patient_id=int(search))
        paginator = PageNumberPagination()
        paginator.page_size = 25
        page = paginator.paginate_queryset(rows.order_by('-admitted_at', '-pk'), request)
        self.audit('READ', metadata={'operation': 'inpatient_worklist'})
        return paginator.get_paginated_response(self.get_serializer(page, many=True).data)

    @action(detail=False, methods=['get'])
    def statistics(self, request):
        tenant = current_tenant_id(request)
        beds = Bed.all_objects.filter(organization_id=tenant, deleted_at__isnull=True)
        counts = dict(beds.values('status').annotate(n=Count('id')).values_list('status', 'n'))
        admissions = self.get_queryset()
        duration = admissions.filter(discharged_at__isnull=False).aggregate(
            average=Avg(F('discharged_at') - F('admitted_at')),
        )['average']
        self.audit('READ', metadata={'operation': 'inpatient_statistics'})
        return Response({'beds': counts, 'active_admissions': admissions.filter(discharged_at__isnull=True).count(),
                         'average_stay_hours': round(duration.total_seconds() / 3600, 2) if duration else None})

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def transfer(self, request, pk=None):
        admission = self.get_object()
        admission = BedAdmission.all_objects.select_for_update().get(pk=admission.pk)
        if admission.discharged_at:
            raise ValidationError('الإقامة مغلقة.')
        try:
            target_id = int(request.data.get('bed'))
        except (ValueError, TypeError):
            raise ValidationError({'bed': 'اختر سريراً.'})
        reason = request.data.get('reason', '')
        if not isinstance(reason, str) or not reason.strip() or len(reason.strip()) > 500:
            raise ValidationError({'reason': 'أدخل سبب النقل بحد أقصى 500 حرف.'})
        beds = {b.pk: b for b in Bed.all_objects.select_for_update().filter(
            pk__in=[admission.bed_id, target_id], organization_id=admission.organization_id,
            deleted_at__isnull=True,
        ).order_by('pk')}
        target = beds.get(target_id)
        if target is None or target.status != 'available' or admission.bed_id not in beds:
            raise ValidationError({'bed': 'السرير غير متاح في المنشأة.'})
        previous = beds[admission.bed_id]
        if BedAdmission.all_objects.filter(bed_id=target_id, discharged_at__isnull=True).exists():
            raise ValidationError({'bed': 'السرير مشغول.'})
        movement = BedMovement.all_objects.create(
            organization_id=admission.organization_id, admission=admission,
            from_bed=previous, to_bed=target, moved_by=request.user, reason=reason.strip(),
        )
        BedAdmission.all_objects.filter(pk=admission.pk).update(bed_id=target_id, updated_at=timezone.now())
        previous.status = 'cleaning'
        previous.save(update_fields=['status', 'updated_at'])
        target.status = 'occupied'
        target.save(update_fields=['status', 'updated_at'])
        admission.bed_id = target_id
        self.audit('UPDATE', admission, metadata={'operation': 'transfer', 'movement_id': movement.pk})
        return Response(self.get_serializer(admission).data)

    @action(detail=True, methods=['get'])
    def movements(self, request, pk=None):
        admission = self.get_object()
        rows = BedMovement.all_objects.filter(admission=admission, organization_id=admission.organization_id)
        self.audit('READ', admission, metadata={'operation': 'movements'})
        return Response(BedMovementSerializer(rows, many=True).data)

    @action(detail=True, methods=['get', 'post'])
    @transaction.atomic
    def notes(self, request, pk=None):
        admission = self.get_object()
        permission = 'clinical.create' if request.method == 'POST' else 'clinical.view'
        if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission=permission)) or not IsModuleEnabled().has_permission(request, SimpleNamespace(required_module='clinical')):
            raise PermissionDenied('تحتاج صلاحية السجل السريري.')
        if request.method == 'POST':
            admission = BedAdmission.all_objects.select_for_update().get(pk=admission.pk)
            if admission.discharged_at:
                raise ValidationError('لا يمكن إضافة ملاحظات لإقامة مغلقة.')
            serializer = InpatientNoteSerializer(data=request.data)
            serializer.is_valid(raise_exception=True)
            note = serializer.save(organization_id=admission.organization_id, admission=admission, author=request.user)
            self.audit('CREATE', admission, metadata={'operation': 'note', 'note_id': note.pk})
            return Response(InpatientNoteSerializer(note).data, status=status.HTTP_201_CREATED)
        rows = InpatientNote.all_objects.filter(admission=admission, organization_id=admission.organization_id)
        self.audit('READ', admission, metadata={'operation': 'notes'})
        return Response(InpatientNoteSerializer(rows, many=True).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def discharge(self, request, pk=None):
        admission = self.get_object()
        admission = BedAdmission.all_objects.select_for_update().get(pk=admission.pk)
        if admission.discharged_at is not None:
            raise ValidationError({'discharged_at': 'This admission has already been discharged.'})
        summary = request.data.get('summary', '')
        if not HasOrgPermission().has_permission(request, SimpleNamespace(required_permission='clinical.create')) or not IsModuleEnabled().has_permission(request, SimpleNamespace(required_module='clinical')):
            raise PermissionDenied('تحتاج صلاحية توثيق ملخص الخروج السريري.')
        if not isinstance(summary, str) or not summary.strip():
            raise ValidationError({'summary': 'أدخل ملخص الخروج.'})
        admission.discharge_summary = summary.strip()
        admission.discharged_at = timezone.now()
        admission.save(update_fields=['discharge_summary', 'discharged_at', 'updated_at'])
        self.audit('UPDATE', admission, metadata={'operation': 'discharge'})
        return Response(self.get_serializer(admission).data, status=status.HTTP_200_OK)
