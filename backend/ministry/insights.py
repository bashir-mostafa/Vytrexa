from datetime import timedelta

from django.db.models import Count, Q, Sum
from django.db.models.functions import Substr, Upper
from django.utils import timezone

from clinical.models import Diagnosis, Prescription
from operations.models import Appointment, Bed, MedicationStock, PurchaseOrder
from pharmacy.models import MedicationDispense


MIN_GROUP = 5


def protected(value):
    return {'value': '<5' if 0 < value < MIN_GROUP else value,
            'suppressed': 0 < value < MIN_GROUP}


def dashboard_insights(organizations):
    from ministry.scorecard import management_scorecard
    now = timezone.now()
    today = timezone.localdate(now)
    month_start = now - timedelta(days=30)
    week_start = now - timedelta(days=7)
    ids = organizations.values('pk')

    def scoped(model):
        return model.all_objects.filter(organization_id__in=ids)

    dispenses = scoped(MedicationDispense).filter(
        deleted_at__isnull=True, status__in=['dispensed', 'partially_dispensed'],
        dispensed_at__gte=month_start, dispensed_at__lt=now,
        prescription__organization_id__in=ids, prescription__deleted_at__isnull=True,
    )
    drugs = list(dispenses.order_by().values('prescription__medication_name').annotate(
        patients=Count('patient_id', distinct=True), quantity=Sum('quantity_dispensed'),
    ).filter(patients__gte=MIN_GROUP).exclude(prescription__medication_name='')
        .order_by('-quantity', 'prescription__medication_name')[:10])

    stock = scoped(MedicationStock).filter(deleted_at__isnull=True, quantity_available__gt=0)
    stock_counts = stock.aggregate(
        low=Count('pk', filter=Q(quantity_available__lte=10, expiry_date__gte=today)),
        expiring=Count('pk', filter=Q(expiry_date__gte=today, expiry_date__lte=today + timedelta(days=30))),
        expired=Count('pk', filter=Q(expiry_date__lt=today)),
    )
    appointments = scoped(Appointment).filter(deleted_at__isnull=True)
    appointment_counts = appointments.aggregate(
        upcoming=Count('pk', filter=Q(appointment_date__gte=now, appointment_date__lt=now + timedelta(days=7),
                                     status__in=['scheduled', 'checked_in', 'in_progress'])),
        no_show=Count('pk', filter=Q(appointment_date__gte=month_start, appointment_date__lt=now, status='no_show')),
    )
    beds = scoped(Bed).filter(deleted_at__isnull=True)
    bed_counts = beds.aggregate(total=Count('pk'), occupied=Count('pk', filter=Q(status='occupied')),
                                maintenance=Count('pk', filter=Q(status='maintenance')))
    occupied = protected(bed_counts['occupied'])
    occupancy = None if occupied['suppressed'] or not bed_counts['total'] else round(
        bed_counts['occupied'] / bed_counts['total'] * 100, 1)

    return {
        'scorecard': management_scorecard(organizations, now),
        'as_of': now,
        'period_start': month_start,
        'week_start': week_start,
        'drugs': [{'name': row['prescription__medication_name'], 'quantity': row['quantity']} for row in drugs],
        'operations': {
            'low_stock_batches': stock_counts['low'], 'expiring_batches': stock_counts['expiring'],
            'expired_batches': stock_counts['expired'],
            'upcoming_appointments': protected(appointment_counts['upcoming']),
            'no_show_appointments': protected(appointment_counts['no_show']),
            'pending_orders': scoped(PurchaseOrder).filter(status__in=['submitted', 'approved', 'partial']).count(),
            'total_beds': bed_counts['total'], 'occupied_beds': occupied,
            'maintenance_beds': bed_counts['maintenance'], 'occupancy_rate': occupancy,
        },
        **surveillance_data(organizations, now),
    }


def surveillance_data(organizations, now, *, regional_only=False):
    week_start = now - timedelta(days=7)
    # Primary diagnoses in selected infectious disease categories, by recording time.
    # Each patient contributes at most once to each category in each seven-day window.
    primary_diagnoses = Diagnosis.all_objects.filter(organization_id__in=organizations.values("pk"),
        deleted_at__isnull=True, diagnosis_type='primary',
        created_at__gte=week_start - timedelta(days=28), created_at__lt=now,
    )
    reporting_windows = {
        f'week_{index}': Count('pk', filter=Q(
            created_at__gte=week_start - timedelta(days=7 * (index + 1)),
            created_at__lt=week_start - timedelta(days=7 * index),
        )) for index in range(4)
    }
    diagnoses = primary_diagnoses.annotate(code=Substr(Upper('icd10_code'), 1, 3)).filter(
        code__regex=r'^([AB][0-9][0-9]|U07|J09|J10|J11)$',
    )
    windows = {'current': Count('patient_id', distinct=True, filter=Q(created_at__gte=week_start))}
    for index in range(4):
        end = week_start - timedelta(days=7 * index)
        windows[f'week_{index}'] = Count('patient_id', distinct=True, filter=Q(
            created_at__gte=end - timedelta(days=7), created_at__lt=end))
    regional_reporting = primary_diagnoses.order_by().values('organization__governorate').annotate(**reporting_windows)
    reporting = {r['organization__governorate'] for r in regional_reporting if all(r[key] for key in reporting_windows)}
    regional = diagnoses.exclude(organization__governorate='').order_by().values(
        'organization__governorate', 'code').annotate(**windows).filter(current__gte=MIN_GROUP)
    data = {'regional_diseases': surveillance_rows(regional, reporting)}
    if regional_only:
        return data
    has_prior_recording = all(primary_diagnoses.aggregate(**reporting_windows).values())
    disease_rows = diagnoses.order_by().values('code').annotate(**windows).filter(current__gte=MIN_GROUP)
    diseases = surveillance_rows(disease_rows, {None} if has_prior_recording else set())
    diseases.sort(key=lambda row: (row['signal'] not in ['review', 'new_activity'], -row['current'], row['code']))

    data['diseases'] = diseases
    return data


def surveillance_rows(disease_rows, reporting):
    diseases = []
    for row in disease_rows:
        history = [row[f'week_{index}'] for index in range(4)]
        baseline = sum(history) / 4 if all(value >= MIN_GROUP for value in history) else None
        ratio = row['current'] / baseline if baseline else None
        signal = 'insufficient_data' if baseline is None else (
            'review' if row['current'] >= 10 and ratio >= 2 else 'no_signal')
        if row.get("organization__governorate") in reporting and not any(history) and row['current'] >= 10:
            signal = 'new_activity'
        diseases.append({'governorate': row.get('organization__governorate'), 'code': row['code'], 'current': row['current'],
                         'baseline_weekly': round(baseline, 1) if baseline is not None else None,
                         'ratio': round(ratio, 2) if ratio is not None else None, 'signal': signal})
    return diseases


def map_summary(rows, response):
    import json
    labels = {'review': 'ارتفاع للمراجعة', 'new_activity': 'تسجيل حديث للمراجعة',
              'no_signal': 'لا توجد إشارة ارتفاع', 'insufficient_data': 'بيانات المقارنة غير كافية'}
    try:
        order = json.loads(response)['order']
        if not isinstance(order, list) or not all(type(i) is int for i in order) or sorted(order) != list(range(len(rows))):
            order = None
    except (ValueError, KeyError, TypeError):
        order = None
    indices = order if order is not None else sorted(range(len(rows)), key=lambda i: -rows[i]['current'])
    indices.sort(key=lambda i: rows[i]['signal'] not in ('review', 'new_activity'))
    lines = ['ترتيب مقترح بمساعدة النموذج مع تقديم إشارات المراجعة.' if order is not None
             else 'تعذّر اعتماد ترتيب النموذج. عُرضت النتائج حسب الإشارات والأعداد المسجلة.']
    for i in indices:
        row = rows[i]
        baseline = row['baseline_weekly']
        comparison = f'متوسط الأسابيع الأربعة السابقة {baseline:g}' if baseline is not None else 'لا يتوفر متوسط قابل للعرض'
        lines.append(f"• {row['governorate']} ({row['code']}) — {labels[row['signal']]}، "
                     f"عدد المرضى المسجلين خلال ٧ أيام {row['current']}، {comparison}.")
    lines.append('تحتاج الإشارات مراجعة بشرية لجودة التسجيل ولا تثبت تفشّيًا.')
    return '\n'.join(lines)
