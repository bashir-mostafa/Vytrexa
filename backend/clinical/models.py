from django.conf import settings
from django.db import models

from core.models import TenantModel
from patients.models import MasterPatient


class Encounter(TenantModel):
    ENCOUNTER_TYPES = [
        ('outpatient', 'Outpatient'),
        ('emergency', 'Emergency'),
        ('inpatient', 'Inpatient'),
        ('telehealth', 'Telehealth'),
    ]
    STATUS_CHOICES = [
        ('scheduled', 'Scheduled'),
        ('in_progress', 'In progress'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    department = models.ForeignKey(
        'core.Department',
        on_delete=models.PROTECT,
        db_column='department_id',
        related_name='clinical_encounters',
    )
    appointment = models.OneToOneField(
        'operations.Appointment', on_delete=models.PROTECT, null=True, blank=True,
        related_name='clinical_encounter',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='clinical_encounters',
    )
    provider = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='provider_id',
        related_name='clinical_encounters',
    )
    encounter_type = models.CharField(max_length=20, choices=ENCOUNTER_TYPES)
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='scheduled')
    chief_complaint = models.TextField(blank=True, default='')
    vital_signs = models.JSONField(default=dict, blank=True)
    clinical_notes = models.TextField(blank=True, default='')
    started_at = models.DateTimeField(null=True, blank=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'encounter'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_enc_org_patient'),
            models.Index(fields=['organization', 'status'], name='idx_enc_org_status'),
            models.Index(fields=['department'], name='idx_enc_department'),
            models.Index(fields=['provider'], name='idx_enc_provider'),
        ]

    def __str__(self):
        return f'{self.get_encounter_type_display()} encounter {self.pk}'


class Diagnosis(TenantModel):
    DIAGNOSIS_TYPES = [
        ('primary', 'Primary'),
        ('secondary', 'Secondary'),
        ('differential', 'Differential'),
    ]

    encounter = models.ForeignKey(
        Encounter,
        on_delete=models.CASCADE,
        db_column='encounter_id',
        related_name='diagnoses',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='diagnoses',
    )
    icd10_code = models.CharField(max_length=20)
    description = models.CharField(max_length=255)
    diagnosis_type = models.CharField(max_length=20, choices=DIAGNOSIS_TYPES, default='primary')
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='recorded_by_id',
        related_name='clinical_diagnoses_recorded',
    )
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'diagnosis'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_diag_org_patient'),
            models.Index(fields=['encounter'], name='idx_diag_encounter'),
            models.Index(fields=['icd10_code'], name='idx_diag_icd10'),
        ]

    def __str__(self):
        return f'{self.icd10_code}: {self.description}'


class Prescription(TenantModel):
    STATUS_CHOICES = [
        ('active', 'Active'),
        ('dispensed', 'Dispensed'),
        ('cancelled', 'Cancelled'),
    ]

    encounter = models.ForeignKey(
        Encounter,
        on_delete=models.CASCADE,
        db_column='encounter_id',
        related_name='prescriptions',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='prescriptions',
    )
    prescribed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='prescribed_by_id',
        related_name='clinical_prescriptions',
    )
    medication_name = models.CharField(max_length=200)
    dosage = models.CharField(max_length=100)
    frequency = models.CharField(max_length=100)
    duration_days = models.PositiveIntegerField()
    quantity_prescribed = models.PositiveIntegerField(null=True, blank=True)
    assigned_organization = models.ForeignKey(
        'core.Organization', null=True, blank=True, on_delete=models.PROTECT,
        related_name='assigned_prescriptions',
    )
    instructions = models.TextField(blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='active')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'prescription'
        ordering = ['-created_at']
        constraints = [
            models.CheckConstraint(
                condition=models.Q(quantity_prescribed__isnull=True) | models.Q(quantity_prescribed__gt=0),
                name='ck_rx_quantity_positive',
            ),
        ]
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_rx_org_patient'),
            models.Index(fields=['encounter'], name='idx_rx_encounter'),
            models.Index(fields=['organization', 'status'], name='idx_rx_org_status'),
        ]

    def __str__(self):
        return f'{self.medication_name} for patient {self.patient_id}'


class ClinicalOrder(TenantModel):
    ORDER_TYPES = [
        ('lab', 'Lab'),
        ('radiology', 'Radiology'),
        ('procedure', 'Procedure'),
    ]
    PRIORITY_CHOICES = [
        ('routine', 'Routine'),
        ('urgent', 'Urgent'),
        ('stat', 'STAT'),
    ]
    STATUS_CHOICES = [
        ('pending', 'Pending'),
        ('in_progress', 'In progress'),
        ('completed', 'Completed'),
        ('cancelled', 'Cancelled'),
    ]

    encounter = models.ForeignKey(
        Encounter,
        on_delete=models.CASCADE,
        db_column='encounter_id',
        related_name='clinical_orders',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='clinical_orders',
    )
    ordered_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='ordered_by_id',
        related_name='clinical_orders',
    )
    assigned_organization = models.ForeignKey(
        'core.Organization', on_delete=models.PROTECT, null=True, blank=True,
        related_name='assigned_clinical_orders',
    )
    order_type = models.CharField(max_length=20, choices=ORDER_TYPES)
    loinc_code = models.CharField(max_length=30, null=True, blank=True)
    test_name = models.CharField(max_length=200)
    priority = models.CharField(max_length=20, choices=PRIORITY_CHOICES, default='routine')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='pending')
    notes = models.TextField(blank=True, default='')
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'clinical_order'
        ordering = ['-created_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_order_org_patient'),
            models.Index(fields=['encounter'], name='idx_order_encounter'),
            models.Index(fields=['loinc_code'], name='idx_order_loinc'),
            models.Index(fields=['organization', 'status'], name='idx_order_org_status'),
        ]

    def __str__(self):
        return f'{self.test_name} ({self.order_type})'
