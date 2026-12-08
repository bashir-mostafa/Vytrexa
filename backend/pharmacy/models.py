from django.conf import settings
from django.db import models
from django.db.models import Q

from clinical.models import Prescription
from core.models import TenantModel
from patients.models import MasterPatient


class MedicationDispense(TenantModel):
    STATUS_CHOICES = [
        ('dispensed', 'Dispensed'),
        ('partially_dispensed', 'Partially dispensed'),
        ('cancelled', 'Cancelled'),
    ]

    prescription = models.ForeignKey(
        Prescription,
        on_delete=models.PROTECT,
        db_column='prescription_id',
        related_name='dispenses',
    )
    patient = models.ForeignKey(
        MasterPatient,
        on_delete=models.PROTECT,
        db_column='patient_id',
        related_name='medication_dispenses',
    )
    dispensed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        db_column='dispensed_by_id',
        related_name='medication_dispenses',
    )
    quantity_dispensed = models.PositiveIntegerField()
    batch_number = models.CharField(max_length=100, null=True, blank=True)
    notes = models.TextField(blank=True, default='')
    status = models.CharField(max_length=30, choices=STATUS_CHOICES, default='dispensed')
    dispensed_at = models.DateTimeField(auto_now_add=True)
    deleted_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'medication_dispense'
        ordering = ['-dispensed_at']
        indexes = [
            models.Index(fields=['organization', 'patient'], name='idx_dispense_org_patient'),
            models.Index(fields=['prescription'], name='idx_dispense_prescription'),
            models.Index(fields=['status'], name='idx_dispense_status'),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(quantity_dispensed__gt=0),
                name='ck_dispense_quantity_positive',
            ),
        ]

    def __str__(self):
        return f'{self.quantity_dispensed} dispensed for prescription {self.prescription_id}'
