from django.conf import settings
from django.db import models
from django.utils import timezone

from clinical.models import ClinicalOrder
from core.models import TenantModel
from patients.models import MasterPatient


class LabResult(TenantModel):
    STATUS_CHOICES = [
        ('preliminary', 'Preliminary'),
        ('final', 'Final'),
        ('amended', 'Amended'),
    ]

    clinical_order = models.ForeignKey(
        ClinicalOrder,
        on_delete=models.PROTECT,
        db_column='clinical_order_id',
        related_name='results',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='lab_results',
    )
    performed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='performed_by_id',
        related_name='lab_results_performed',
    )
    verified_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        null=True,
        blank=True,
        db_column='verified_by_id',
        related_name='lab_results_verified',
    )
    loinc_code = models.CharField(max_length=30)
    result_value = models.TextField()
    unit = models.CharField(max_length=50, blank=True, default='')
    reference_range = models.CharField(max_length=100, blank=True, default='')
    is_abnormal = models.BooleanField(default=False)
    is_critical = models.BooleanField(default=False)
    interpretation = models.TextField(blank=True, default='')
    status = models.CharField(max_length=20, choices=STATUS_CHOICES, default='preliminary')
    reported_at = models.DateTimeField(default=timezone.now)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'lab_result'
        ordering = ['-reported_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_lab_result_org_patient'),
            models.Index(fields=['clinical_order'], name='idx_lab_result_order'),
            models.Index(fields=['loinc_code'], name='idx_lab_result_loinc'),
            models.Index(fields=['status'], name='idx_lab_result_status'),
        ]

    def __str__(self):
        return f'{self.loinc_code}: {self.result_value}'


class LabResultRevision(TenantModel):
    result = models.ForeignKey(LabResult, on_delete=models.PROTECT, related_name='revisions')
    revised_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    reason = models.TextField()
    previous_values = models.JSONField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'lab_result_revision'
        ordering = ['-created_at']
