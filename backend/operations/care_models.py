from django.conf import settings
from django.db import models
from core.models import TenantModel, Department, Organization
from clinical.models import Encounter, ClinicalOrder


class EmergencyVisit(TenantModel):
    encounter = models.OneToOneField(Encounter, on_delete=models.PROTECT)
    priority = models.CharField(max_length=20, choices=[
        ('immediate', 'Immediate'), ('urgent', 'Urgent'), ('standard', 'Standard'),
    ])
    status = models.CharField(max_length=20, default='waiting', choices=[
        ('waiting', 'Waiting'), ('in_care', 'In care'), ('admitted', 'Admitted'), ('closed', 'Closed'),
    ])
    recorded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'emergency_visit'


class SurgeryRoom(TenantModel):
    department = models.ForeignKey(Department, on_delete=models.PROTECT)
    name = models.CharField(max_length=150)
    is_active = models.BooleanField(default=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        db_table = 'surgery_room'


class SurgeryBooking(TenantModel):
    encounter = models.ForeignKey(Encounter, on_delete=models.PROTECT)
    room = models.ForeignKey(SurgeryRoom, on_delete=models.PROTECT)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    status = models.CharField(max_length=20, default='scheduled', choices=[
        ('scheduled', 'Scheduled'), ('in_progress', 'In progress'), ('completed', 'Completed'), ('cancelled', 'Cancelled'),
    ])
    team = models.ManyToManyField(settings.AUTH_USER_MODEL, related_name='+', db_table='surgery_team')
    procedure = models.CharField(max_length=255)
    notes = models.TextField(blank=True, default='')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'surgery_booking'
        constraints = [models.CheckConstraint(condition=models.Q(ends_at__gt=models.F('starts_at')), name='ck_surgery_time')]


class ImagingReport(TenantModel):
    order = models.OneToOneField(ClinicalOrder, on_delete=models.PROTECT)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    report = models.TextField()
    status = models.CharField(max_length=20, default='draft', choices=[('draft', 'Draft'), ('final', 'Final')])
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'imaging_report'


class CareReferral(TenantModel):
    encounter = models.ForeignKey(Encounter, on_delete=models.PROTECT)
    patient_id_snapshot = models.BigIntegerField()
    target = models.ForeignKey(Organization, on_delete=models.PROTECT, related_name='+')
    reason = models.TextField()
    status = models.CharField(max_length=20, default='requested', choices=[
        ('requested', 'Requested'), ('accepted', 'Accepted'), ('rejected', 'Rejected'), ('cancelled', 'Cancelled'),
    ])
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = 'care_referral'
        ordering = ['-created_at']
