from django.utils import timezone
from rest_framework.exceptions import ValidationError

from operations.models import Appointment


TIMESTAMP_FIELDS = {
    'checked_in': 'checked_in_at', 'in_progress': 'started_at', 'completed': 'completed_at',
    'cancelled': 'cancelled_at', 'no_show': 'no_show_at',
}


def transition_appointment(appointment, target, reason='', clinical_sync=False):
    previous = appointment.status
    allowed = target in Appointment.TRANSITIONS.get(previous, ())
    if clinical_sync and previous == 'in_progress' and target == 'cancelled':
        allowed = True
    if not allowed:
        raise ValidationError({'status': 'هذا الانتقال غير مسموح من حالة الموعد الحالية.'})
    if target in ('completed', 'cancelled') and previous == 'in_progress':
        encounter = getattr(appointment, 'clinical_encounter', None)
        if encounter and encounter.status != target:
            raise ValidationError({'status': 'أنهِ الزيارة السريرية المرتبطة أولًا.'})
    if target == 'no_show' and appointment.appointment_date > timezone.now():
        raise ValidationError({'status': 'لا يمكن تسجيل عدم الحضور قبل وقت الموعد.'})
    timestamp = TIMESTAMP_FIELDS[target]
    setattr(appointment, timestamp, timezone.now())
    appointment.status = target
    appointment.status_reason = reason
    appointment.save(update_fields=['status', timestamp, 'status_reason', 'updated_at'])
    return previous
