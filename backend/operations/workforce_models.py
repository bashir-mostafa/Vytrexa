from django.conf import settings
from django.db import models
from django.db.models import Q

from core.models import Department, TenantModel


class StaffShift(TenantModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    department = models.ForeignKey(Department, on_delete=models.PROTECT)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    status = models.CharField(max_length=20, default='scheduled', choices=[
        ('scheduled', 'Scheduled'), ('cancelled', 'Cancelled'),
    ])
    checked_in_at = models.DateTimeField(null=True, blank=True)
    checked_out_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'staff_shift'
        ordering = ['starts_at']
        constraints = [models.CheckConstraint(condition=Q(ends_at__gt=models.F('starts_at')), name='ck_shift_time')]


class StaffLeave(TenantModel):
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    starts_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    reason = models.TextField()
    status = models.CharField(max_length=20, default='pending', choices=[
        ('pending', 'Pending'), ('approved', 'Approved'), ('rejected', 'Rejected'),
    ])
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name='+')
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'staff_leave'
        ordering = ['-created_at']
        constraints = [models.CheckConstraint(condition=Q(ends_at__gt=models.F('starts_at')), name='ck_leave_time')]


class ShiftHandover(TenantModel):
    from_shift = models.ForeignKey(StaffShift, on_delete=models.PROTECT, related_name='+')
    to_shift = models.ForeignKey(StaffShift, on_delete=models.PROTECT, related_name='+')
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name='+')
    summary = models.TextField()
    acknowledged_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = 'shift_handover'
        ordering = ['-created_at']
