from datetime import datetime, time, timedelta

from django.db.models import Count, Q
from django.db.models.functions import TruncWeek
from django.utils import timezone

from clinical.models import ClinicalOrder, Encounter
from operations.models import BedAdmission, EmergencyVisit


INDICATORS = (
    ('encounters', 'الزيارات السريرية المسجلة', Encounter, 'created_at', ~Q(status='cancelled')),
    ('emergency', 'زيارات الطوارئ المسجلة', EmergencyVisit, 'created_at', Q()),
    ('admissions', 'حالات التنويم', BedAdmission, 'admitted_at', Q()),
    ('lab', 'طلبات المختبر', ClinicalOrder, 'created_at', Q(order_type='lab')),
)
DEFINITIONS = {
    'encounters': 'عدد سجلات الزيارات غير الملغاة حسب تاريخ إنشاء السجل.',
    'emergency': 'عدد سجلات زيارات الطوارئ حسب تاريخ التسجيل.',
    'admissions': 'عدد حالات التنويم حسب وقت الدخول.',
    'lab': 'عدد طلبات المختبر حسب تاريخ إنشاء الطلب.',
}


def public_count(value):
    return {'value': '<5' if 0 < value < 5 else value, 'suppressed': 0 < value < 5}


def protected_records(records, patients):
    if 0 < patients < 5:
        return {'value': 'محجوب', 'suppressed': True}
    return public_count(records)


def weekly_trends(organizations, today, zone):
    monday = today - timedelta(days=today.weekday())
    starts = [monday - timedelta(weeks=week) for week in range(8, 0, -1)]
    boundaries = [timezone.make_aware(datetime.combine(day, time.min), zone) for day in starts + [monday]]
    series = []
    for key, label, model, date_field, condition in INDICATORS:
        rows = model.all_objects.filter(
            organization_id__in=organizations.values('pk'),
            **{date_field + '__gte': boundaries[0], date_field + '__lt': boundaries[-1]},
        ).filter(condition)
        if any(field.name == 'deleted_at' for field in model._meta.fields):
            rows = rows.filter(deleted_at__isnull=True)
        patient_field = 'encounter__patient_id' if model is EmergencyVisit else 'patient_id'
        grouped = rows.order_by().annotate(week=TruncWeek(date_field, tzinfo=zone)).values('week').annotate(
            count=Count('pk'), patients=Count(patient_field, distinct=True),
        )
        counts = {row['week'].date(): protected_records(row['count'], row['patients']) for row in grouped}
        series.append({'key': key, 'label': label, 'weeks': [
            {'start': day.isoformat(), 'count': counts.get(day, public_count(0))} for day in starts
        ]})
    return series


def management_scorecard(organizations, now=None):
    # Compare complete local calendar days. The current partial day is excluded.
    today = timezone.localdate(now or timezone.now())
    zone = timezone.get_current_timezone()
    end = timezone.make_aware(datetime.combine(today, time.min), zone)
    start = timezone.make_aware(datetime.combine(today - timedelta(days=30), time.min), zone)
    previous_start = timezone.make_aware(datetime.combine(today - timedelta(days=60), time.min), zone)
    ids = organizations.values('pk')
    metrics = []
    for key, label, model, date_field, condition in INDICATORS:
        rows = model.all_objects.filter(organization_id__in=ids).filter(condition)
        if any(field.name == 'deleted_at' for field in model._meta.fields):
            rows = rows.filter(deleted_at__isnull=True)
        counts = rows.aggregate(
            current=Count('pk', filter=Q(**{date_field + '__gte': start, date_field + '__lt': end})),
            previous=Count('pk', filter=Q(**{date_field + '__gte': previous_start, date_field + '__lt': start})),
            current_patients=Count('encounter__patient_id' if model is EmergencyVisit else 'patient_id', distinct=True,
                filter=Q(**{date_field + '__gte': start, date_field + '__lt': end})),
            previous_patients=Count('encounter__patient_id' if model is EmergencyVisit else 'patient_id', distinct=True,
                filter=Q(**{date_field + '__gte': previous_start, date_field + '__lt': start})),
        )
        current, previous = counts['current'], counts['previous']
        current_public = protected_records(current, counts['current_patients'])
        previous_public = protected_records(previous, counts['previous_patients'])
        change = round((current - previous) / previous * 100, 1) if previous >= 5 and not (
            current_public['suppressed'] or previous_public['suppressed']) else None
        metrics.append({'key': key, 'label': label, 'definition': DEFINITIONS[key], 'current': current_public,
                        'previous': previous_public, 'change_percent': change})

    eligible = organizations.filter(is_active=True, enabled_modules__clinical=True)
    eligible_count = eligible.count()
    active_reporting = Encounter.all_objects.filter(
        organization_id__in=eligible.values('pk'), deleted_at__isnull=True,
        created_at__gte=start, created_at__lt=end,
    ).exclude(status='cancelled').order_by().values('organization_id').annotate(
        patients=Count('patient_id', distinct=True),
    ).filter(patients__gte=5).count()
    current_window = Q(created_at__gte=start, created_at__lt=end)
    previous_window = Q(created_at__gte=previous_start, created_at__lt=start)
    regional_rows = Encounter.all_objects.filter(
        organization_id__in=ids, deleted_at__isnull=True,
        created_at__gte=previous_start, created_at__lt=end,
    ).exclude(status='cancelled').exclude(organization__governorate='').order_by().values(
        'organization__governorate',
    ).annotate(
        current=Count('pk', filter=current_window), previous=Count('pk', filter=previous_window),
        current_patients=Count('patient_id', distinct=True, filter=current_window),
        previous_patients=Count('patient_id', distinct=True, filter=previous_window),
    )
    regions = []
    for row in regional_rows:
        if max(row['current_patients'], row['previous_patients']) < 5:
            continue
        current = public_count(1) if 0 < row['current_patients'] < 5 else public_count(row['current'])
        previous = public_count(1) if 0 < row['previous_patients'] < 5 else public_count(row['previous'])
        regions.append({'name': row['organization__governorate'], 'current': current, 'previous': previous})
    regions.sort(key=lambda row: (row['current']['suppressed'], -(row['current']['value'] if not row['current']['suppressed'] else 0)))
    return {
        'period': {'timezone': str(zone), 'start': start.date().isoformat(), 'end_exclusive': end.date().isoformat(),
                   'previous_start': previous_start.date().isoformat()},
        'metrics': metrics,
        'coverage': {'eligible_facilities': eligible_count, 'facilities_with_activity': active_reporting,
                     'percent': round(active_reporting / eligible_count * 100, 1) if eligible_count else None},
        'regions': regions,
        'weekly_trends': weekly_trends(organizations, today, zone),
    }
