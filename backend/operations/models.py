from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.db import connection, models, transaction
from django.db.models import Max, Q, Sum
from django.utils import timezone

from clinical.models import Encounter
from core.models import Department, TenantModel
from patients.models import MasterPatient


class MedicationStock(TenantModel):
    medication_name = models.CharField(max_length=200, db_column='drug_name')
    batch_number = models.CharField(max_length=80, db_column='batch_no')
    quantity_available = models.PositiveIntegerField(db_column='quantity')
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    expiry_date = models.DateField()
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'medication_stock'
        ordering = ['expiry_date', 'id']
        indexes = [
            models.Index(
                fields=['organization', 'medication_name'],
                name='idx_stock_org_medication',
            ),
            models.Index(
                fields=['organization', 'batch_number'],
                name='idx_stock_org_batch',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(unit_price__gte=0),
                name='ck_stock_unit_price_nonnegative',
            ),
        ]

    def __str__(self):
        return f'{self.medication_name} ({self.batch_number})'


class Appointment(TenantModel):
    STATUS_CHOICES = [
        ('scheduled', 'Scheduled'),
        ('checked_in', 'Checked in'),
        ('in_progress', 'In progress'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
        ('no_show', 'No show'),
    ]
    TRANSITIONS = {
        'scheduled': ('checked_in', 'cancelled', 'no_show'),
        'checked_in': ('in_progress', 'cancelled'),
        'in_progress': ('completed',),
    }

    department = models.ForeignKey(
        Department,
        on_delete=models.PROTECT,
        db_column='department_id',
        related_name='appointments',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='appointments',
    )
    provider = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='provider_id',
        related_name='appointments',
    )
    appointment_date = models.DateTimeField(db_column='scheduled_at')
    queue_number = models.PositiveIntegerField(default=0, editable=False)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='scheduled')
    checked_in_at = models.DateTimeField(null=True, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    cancelled_at = models.DateTimeField(null=True, blank=True)
    no_show_at = models.DateTimeField(null=True, blank=True)
    status_reason = models.CharField(max_length=500, blank=True, default='')
    reason = models.TextField(blank=True, default='')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'appointment'
        ordering = ['appointment_date', 'queue_number']
        indexes = [
            models.Index(
                fields=['organization', 'department', 'appointment_date'],
                name='idx_appt_org_dept_date',
            ),
            models.Index(
                fields=['organization', 'status'],
                name='idx_appt_org_status',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(queue_number__gte=1),
                name='ck_appointment_queue_positive',
            ),
        ]

    @staticmethod
    def queue_day(value):
        return timezone.localtime(value).date() if timezone.is_aware(value) else value.date()

    def _assign_queue_number(self, exclude_id=None):
        if not self.organization_id or not self.department_id or not self.appointment_date:
            raise ValidationError(
                'Organization, department, and appointment date are required for queue assignment.'
            )
        appointment_day = self.queue_day(self.appointment_date)
        department = Department.all_objects.filter(
            pk=self.department_id,
            organization_id=self.organization_id,
        ).first()
        if department is None:
            raise ValidationError('The department must belong to this organization.')
        # Serialize queue allocation without requiring permission to update the
        # department row. PostgreSQL applies UPDATE policies to SELECT FOR UPDATE.
        with connection.cursor() as cursor:
            cursor.execute(
                'SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                [f'appointment-queue:{self.organization_id}:{self.department_id}:{appointment_day}'],
            )
        appointments = Appointment.all_objects.filter(
            organization_id=self.organization_id,
            department_id=self.department_id,
            appointment_date__date=appointment_day,
        )
        if exclude_id is not None:
            appointments = appointments.exclude(pk=exclude_id)
        last_queue_number = appointments.aggregate(
            max_queue=Max('queue_number')
        )['max_queue'] or 0
        self.queue_number = last_queue_number + 1

    def save(self, *args, **kwargs):
        if self._state.adding:
            with transaction.atomic():
                self._assign_queue_number()
                return super().save(*args, **kwargs)

        previous = Appointment.all_objects.filter(pk=self.pk).values(
            'department_id',
            'appointment_date',
            'organization_id',
        ).first()
        if previous is not None and (
            previous['department_id'] != self.department_id
            or self.queue_day(previous['appointment_date']) != self.queue_day(self.appointment_date)
            or previous['organization_id'] != self.organization_id
        ):
            with transaction.atomic():
                self._assign_queue_number(exclude_id=self.pk)
                if kwargs.get('update_fields') is not None:
                    kwargs['update_fields'] = set(kwargs['update_fields']) | {'queue_number'}
                return super().save(*args, **kwargs)
        return super().save(*args, **kwargs)

    def __str__(self):
        return f'Appointment {self.pk} (queue {self.queue_number})'


class Invoice(TenantModel):
    STATUS_CHOICES = [
        ('unpaid', 'Unpaid'),
        ('partial', 'Partially paid'),
        ('paid', 'Paid'),
    ]

    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='invoices',
    )
    encounter = models.ForeignKey(
        Encounter,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        db_column='encounter_id',
        related_name='invoices',
    )
    total_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal('0.00'))
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='unpaid')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'invoice'
        ordering = ['-created_at']
        indexes = [
            models.Index(
                fields=['organization', 'patient'],
                name='idx_invoice_org_patient',
            ),
            models.Index(
                fields=['organization', 'status'],
                name='idx_invoice_org_status',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(total_amount__gte=0),
                name='ck_invoice_total_nonnegative',
            ),
        ]

    def recalculate_totals(self):
        if not self.pk:
            return
        with transaction.atomic():
            invoice = Invoice.all_objects.select_for_update().get(pk=self.pk)
            total_amount = InvoiceItem.all_objects.filter(
                invoice_id=self.pk,
                deleted_at__isnull=True,
            ).aggregate(total=Sum('total_price'))['total'] or Decimal('0.00')
            amount_paid = Payment.all_objects.filter(
                invoice_id=self.pk,
                deleted_at__isnull=True,
            ).aggregate(total=Sum('amount'))['total'] or Decimal('0.00')
            if amount_paid == 0:
                status = 'unpaid'
            elif amount_paid < total_amount:
                status = 'partial'
            else:
                status = 'paid'
            Invoice.all_objects.filter(pk=self.pk).update(
                total_amount=total_amount,
                status=status,
                updated_at=timezone.now(),
            )
            self.total_amount = total_amount
            self.status = status

    def __str__(self):
        return f'Invoice {self.pk}'


class InvoiceItem(TenantModel):
    ITEM_TYPES = [
        ('encounter', 'Encounter'),
        ('lab', 'Lab'),
        ('pharmacy', 'Pharmacy'),
        ('bed', 'Bed'),
    ]

    invoice = models.ForeignKey(
        Invoice,
        on_delete=models.CASCADE,
        db_column='invoice_id',
        related_name='items',
    )
    item_type = models.CharField(max_length=20, choices=ITEM_TYPES, db_column='service_type')
    reference_id = models.BigIntegerField(null=True, blank=True)
    description = models.CharField(max_length=255)
    quantity = models.PositiveIntegerField()
    unit_price = models.DecimalField(max_digits=12, decimal_places=2)
    total_price = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal('0.00'))
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'invoice_item'
        ordering = ['id']
        indexes = [
            models.Index(
                fields=['organization', 'invoice'],
                name='idx_invoice_item_org_invoice',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity__gt=0),
                name='ck_invoice_item_quantity_positive',
            ),
            models.CheckConstraint(
                condition=Q(unit_price__gte=0) & Q(total_price__gte=0),
                name='ck_invoice_item_prices_nonnegative',
            ),
        ]

    def save(self, *args, **kwargs):
        self.total_price = (self.unit_price * self.quantity).quantize(Decimal('0.01'))
        with transaction.atomic():
            invoice = Invoice.all_objects.select_for_update().filter(
                pk=self.invoice_id,
                organization_id=self.organization_id,
            ).first()
            if invoice is None:
                raise ValidationError('The invoice must belong to this organization.')
            if Payment.all_objects.filter(invoice_id=invoice.pk, deleted_at__isnull=True).exists():
                raise ValidationError('لا يمكن تغيير بنود فاتورة بعد تسجيل دفعة.')
            if InsuranceClaim.all_objects.filter(invoice_id=invoice.pk).exclude(status='draft').exists():
                raise ValidationError('لا يمكن تغيير بنود فاتورة بعد إرسال مطالبة التأمين.')
            if self.reference_id is not None and self.deleted_at is None:
                from operations.billing_services import lock_service, service_sources
                lock_service(self.organization_id, self.item_type, self.reference_id)
                sources = service_sources(self.organization_id, invoice.patient_id)
                source = sources.get(self.item_type)
                if source is None or not source[0].filter(pk=self.reference_id).exists():
                    raise ValidationError({'reference_id': 'الخدمة غير متاحة لهذه المنشأة أو لهذا المريض.'})
                duplicates = InvoiceItem.all_objects.filter(
                    organization_id=self.organization_id, item_type=self.item_type,
                    reference_id=self.reference_id, deleted_at__isnull=True,
                )
                if self.pk:
                    duplicates = duplicates.exclude(pk=self.pk)
                if duplicates.exists():
                    raise ValidationError({'reference_id': 'تمت فوترة هذه الخدمة مسبقاً.'})
            result = super().save(*args, **kwargs)
            invoice.recalculate_totals()
            return result

    def __str__(self):
        return self.description


class Payment(TenantModel):
    PAYMENT_METHODS = [
        ('cash', 'Cash'),
        ('card', 'Card'),
        ('transfer', 'Transfer'),
        ('insurance', 'Insurance'),
    ]

    invoice = models.ForeignKey(
        Invoice,
        on_delete=models.PROTECT,
        db_column='invoice_id',
        related_name='payments',
    )
    amount = models.DecimalField(max_digits=12, decimal_places=2)
    payment_method = models.CharField(max_length=20, choices=PAYMENT_METHODS, db_column='method')
    paid_at = models.DateTimeField(default=timezone.now)
    received_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='received_by_id',
        related_name='received_payments',
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'payment'
        ordering = ['-paid_at']
        indexes = [
            models.Index(
                fields=['organization', 'invoice'],
                name='idx_payment_org_invoice',
            ),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(amount__gt=0),
                name='ck_payment_amount_positive',
            ),
        ]

    def save(self, *args, **kwargs):
        with transaction.atomic():
            invoice = Invoice.all_objects.select_for_update().filter(
                pk=self.invoice_id,
                organization_id=self.organization_id,
            ).first()
            if invoice is None:
                raise ValidationError('The invoice must belong to this organization.')
            if self.amount <= 0:
                raise ValidationError({'amount': 'Payment amount must be greater than zero.'})
            previous_payments = Payment.all_objects.filter(
                invoice_id=invoice.pk,
                deleted_at__isnull=True,
            )
            if self.pk:
                previous_payments = previous_payments.exclude(pk=self.pk)
            amount_already_paid = previous_payments.aggregate(total=Sum('amount'))['total'] or Decimal('0.00')
            if amount_already_paid + self.amount > invoice.total_amount:
                raise ValidationError({'amount': 'Payment cannot exceed the invoice balance.'})
            result = super().save(*args, **kwargs)
            invoice.recalculate_totals()
            return result

    def __str__(self):
        return f'{self.amount} for invoice {self.invoice_id}'


class InsuranceClaim(TenantModel):
    STATUS_CHOICES = [(s, s) for s in ('draft', 'submitted', 'approved', 'rejected', 'settled')]
    invoice = models.OneToOneField(Invoice, on_delete=models.PROTECT, related_name='insurance_claim')
    insurer_name = models.CharField(max_length=200)
    policy_number = models.CharField(max_length=100)
    requested_amount = models.DecimalField(max_digits=12, decimal_places=2)
    approved_amount = models.DecimalField(max_digits=12, decimal_places=2, null=True, blank=True)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='draft')
    payment = models.OneToOneField(Payment, null=True, blank=True, on_delete=models.PROTECT)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'insurance_claim'
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(condition=Q(requested_amount__gt=0), name='ck_claim_requested_positive'),
            models.CheckConstraint(
                condition=Q(approved_amount__isnull=True) | Q(approved_amount__gt=0, approved_amount__lte=models.F('requested_amount')),
                name='ck_claim_approved_range',
            ),
        ]


class Ward(TenantModel):
    department = models.ForeignKey(
        Department,
        on_delete=models.CASCADE,
        db_column='department_id',
        related_name='wards',
    )
    name = models.CharField(max_length=100)
    floor = models.CharField(max_length=30, null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'ward'
        ordering = ['name', 'id']
        indexes = [
            models.Index(fields=['organization'], name='idx_ward_organization'),
        ]

    def __str__(self):
        return self.name


class Bed(TenantModel):
    STATUS_CHOICES = [
        ('available', 'Available'),
        ('occupied', 'Occupied'),
        ('maintenance', 'Maintenance'),
        ('reserved', 'Reserved'),
        ('cleaning', 'Cleaning'),
    ]

    ward = models.ForeignKey(
        Ward,
        on_delete=models.CASCADE,
        db_column='ward_id',
        related_name='beds',
    )
    bed_number = models.CharField(max_length=30, db_column='bed_code')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='available')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'bed'
        ordering = ['ward_id', 'bed_number']
        indexes = [
            models.Index(fields=['organization'], name='idx_bed_organization'),
            models.Index(fields=['ward'], name='idx_bed_ward'),
        ]

    def save(self, *args, **kwargs):
        ward_exists = Ward.all_objects.filter(
            pk=self.ward_id,
            organization_id=self.organization_id,
        ).exists()
        if not ward_exists:
            raise ValidationError('The ward must belong to this organization.')
        if self.status == 'available' and self.pk and BedAdmission.all_objects.filter(
            bed_id=self.pk,
            discharged_at__isnull=True,
        ).exists():
            raise ValidationError('An admitted bed cannot be marked available.')
        return super().save(*args, **kwargs)

    def __str__(self):
        return f'{self.ward.name} / {self.bed_number}'


class BedAdmission(TenantModel):
    bed = models.ForeignKey(
        Bed,
        on_delete=models.PROTECT,
        db_column='bed_id',
        related_name='admissions',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='bed_admissions',
    )
    encounter = models.ForeignKey(
        Encounter,
        on_delete=models.PROTECT,
        db_column='encounter_id',
        related_name='bed_admissions',
    )
    admitted_at = models.DateTimeField(default=timezone.now)
    discharged_at = models.DateTimeField(null=True, blank=True)
    discharge_summary = models.TextField(blank=True, default='')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'bed_admission'
        ordering = ['-admitted_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_bed_adm_org_patient'),
            models.Index(fields=['bed'], name='idx_bed_admission_bed'),
        ]
        constraints = [
            models.UniqueConstraint(
                fields=['bed'],
                condition=Q(discharged_at__isnull=True),
                name='uq_bed_admission_active_bed',
            ),
        ]

    def save(self, *args, **kwargs):
        if self._state.adding:
            if self.discharged_at is not None:
                raise ValidationError('A bed admission cannot be created already discharged.')
            with transaction.atomic():
                with connection.cursor() as cursor:
                    cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                                   [f'bed-admission:{self.organization_id}:{self.patient_id}'])
                if BedAdmission.all_objects.filter(
                    organization_id=self.organization_id, patient_id=self.patient_id,
                    discharged_at__isnull=True, deleted_at__isnull=True,
                ).exists():
                    raise ValidationError({'patient': 'Patient already has an active admission.'})
                bed = Bed.all_objects.select_for_update().filter(
                    pk=self.bed_id,
                    organization_id=self.organization_id,
                    deleted_at__isnull=True,
                ).first()
                if bed is None or bed.status != 'available':
                    raise ValidationError({'bed': 'The bed is unavailable.'})
                encounter_exists = Encounter.all_objects.filter(
                    pk=self.encounter_id,
                    organization_id=self.organization_id,
                    patient_id=self.patient_id,
                    deleted_at__isnull=True,
                ).exists()
                if not encounter_exists:
                    raise ValidationError(
                        'The encounter and patient must belong to this organization.'
                    )
                if BedAdmission.all_objects.filter(
                    bed_id=bed.pk,
                    discharged_at__isnull=True,
                ).exists():
                    raise ValidationError({'bed': 'The bed already has an active admission.'})
                result = super().save(*args, **kwargs)
                bed.status = 'occupied'
                bed.save(update_fields=['status', 'updated_at'])
                return result

        with transaction.atomic():
            previous = BedAdmission.all_objects.select_for_update().get(pk=self.pk)
            result = super().save(*args, **kwargs)
            if previous.discharged_at is None and self.discharged_at is not None:
                bed = Bed.all_objects.select_for_update().get(
                    pk=self.bed_id,
                    organization_id=self.organization_id,
                )
                if not BedAdmission.all_objects.filter(
                    bed_id=bed.pk,
                    discharged_at__isnull=True,
                ).exists():
                    bed.status = 'cleaning'
                    bed.save(update_fields=['status', 'updated_at'])
            return result

    def discharge(self):
        if self.discharged_at is not None:
            return
        self.discharged_at = timezone.now()
        self.save(update_fields=['discharged_at', 'updated_at'])

    def __str__(self):
        return f'Admission {self.pk} for bed {self.bed_id}'


class BedMovement(TenantModel):
    admission = models.ForeignKey(BedAdmission, on_delete=models.PROTECT, related_name='movements')
    from_bed = models.ForeignKey(Bed, on_delete=models.PROTECT, related_name='+')
    to_bed = models.ForeignKey(Bed, on_delete=models.PROTECT, related_name='+')
    moved_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'bed_movement'
        ordering = ['-created_at']


class InpatientNote(TenantModel):
    admission = models.ForeignKey(BedAdmission, on_delete=models.PROTECT, related_name='notes')
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    note_type = models.CharField(max_length=20, choices=[('nursing', 'Nursing'), ('physician', 'Physician')])
    text = models.TextField()
    measurements = models.JSONField(default=dict, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'inpatient_note'
        ordering = ['-created_at']


from operations.workforce_models import StaffShift, StaffLeave, ShiftHandover
from operations.supply_models import Supplier, SupplyWarehouse, SupplyItem, SupplyBalance, PurchaseOrder, PurchaseLine, SupplyMovement
from operations.care_models import EmergencyVisit, SurgeryRoom, SurgeryBooking, ImagingReport, CareReferral
