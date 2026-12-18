from datetime import timedelta

import pytest
from django.utils import timezone

from accounts.models import MinistryGovernorateScope
from clinical.models import Diagnosis, Encounter, Prescription
from core.context import set_current_tenant_id
from operations.models import MedicationStock
from patients.models import MasterPatient
from pharmacy.models import MedicationDispense
from tests.rls_fixtures import create_fixture_department
from tests.test_ministry_and_ai import api_for, ministry_world


pytestmark = pytest.mark.django_db


def test_insights_aggregate_scoped_data_and_detect_review_signal(ministry_world):
    organization, _, ministry_user, local_user, suffix = ministry_world
    department = create_fixture_department(organization=organization, name='Test department', code=suffix[:12])
    patients = [MasterPatient.objects.create(full_name=f'Insight {suffix} {i}', date_of_birth='1990-01-01')
                for i in range(10)]
    set_current_tenant_id(organization.pk)
    now = timezone.now()
    for index, patient in enumerate(patients):
        encounter = Encounter.all_objects.create(
            organization=organization, department=department, patient=patient,
            provider=local_user, encounter_type='outpatient',
        )
        Diagnosis.all_objects.create(organization=organization, encounter=encounter, patient=patient,
                                     icd10_code='A09', description='Synthetic', recorded_by=local_user)
        Diagnosis.all_objects.create(organization=organization, encounter=encounter, patient=patient,
                                     icd10_code='B05', description='Synthetic', recorded_by=local_user)
        if index < 5:
            for week in range(4):
                diagnosis = Diagnosis.all_objects.create(
                    organization=organization, encounter=encounter, patient=patient,
                    icd10_code='A09', description='Synthetic', recorded_by=local_user,
                )
                Diagnosis.all_objects.filter(pk=diagnosis.pk).update(created_at=now - timedelta(days=8 + 7 * week))
            prescription = Prescription.all_objects.create(
                organization=organization, encounter=encounter, patient=patient, prescribed_by=local_user,
                medication_name='Synthetic medicine', dosage='1', frequency='daily', duration_days=1,
            )
            MedicationDispense.all_objects.create(organization=organization, prescription=prescription,
                patient=patient, dispensed_by=local_user, quantity_dispensed=2)
    MedicationStock.all_objects.create(organization=organization, medication_name='Synthetic stock',
        batch_number='test', quantity_available=3, unit_price=1, expiry_date=timezone.localdate() + timedelta(days=10))
    set_current_tenant_id(None)
    response = api_for(ministry_user).get('/api/ministry/statistics/insights/', {'organization': organization.pk})
    assert response.status_code == 200, response.data
    assert response.data['drugs'] == [{'name': 'Synthetic medicine', 'quantity': 10}]
    assert response.data['operations']['low_stock_batches'] == 1
    assert response.data['operations']['expiring_batches'] == 1
    disease = next(row for row in response.data['diseases'] if row['code'] == 'A09')
    assert disease['current'] == 10 and disease['baseline_weekly'] == 5 and disease['signal'] == 'review'
    new_disease = next(row for row in response.data['diseases'] if row['code'] == 'B05')
    assert new_disease['signal'] == 'new_activity' and new_disease['baseline_weekly'] is None
    assert api_for(local_user).get('/api/ministry/statistics/insights/').status_code == 403


def test_insights_requires_statistics_scope(ministry_world):
    _, _, ministry_user, _, _ = ministry_world
    MinistryGovernorateScope.objects.filter(user=ministry_user).update(permissions={})
    assert api_for(ministry_user).get('/api/ministry/statistics/insights/').status_code == 403
    assert api_for(ministry_user).get('/api/ministry/statistics/report/').status_code == 403


def test_scorecard_compares_periods_and_exports_scoped_report(ministry_world):
    organization, _, ministry_user, local_user, suffix = ministry_world
    department = create_fixture_department(organization=organization, name='Reporting department', code=suffix[:12])
    patients = [MasterPatient.objects.create(full_name=f'Report {suffix} {i}', date_of_birth='1990-01-01')
                for i in range(5)]
    set_current_tenant_id(organization.pk)
    now = timezone.now()
    for patient in patients:
        for days_ago in (5, 35, 36):
            encounter = Encounter.all_objects.create(
                organization=organization, department=department, patient=patient,
                provider=local_user, encounter_type='outpatient',
            )
            Encounter.all_objects.filter(pk=encounter.pk).update(created_at=now - timedelta(days=days_ago))
    set_current_tenant_id(None)
    client = api_for(ministry_user)
    params = {'organization': organization.pk}
    response = client.get('/api/ministry/statistics/insights/', params)
    assert response.status_code == 200, response.data
    scorecard = response.data['scorecard']
    metric = next(row for row in scorecard['metrics'] if row['key'] == 'encounters')
    assert metric['current']['value'] == 5
    assert metric['previous']['value'] == 10
    assert metric['change_percent'] == -50
    assert scorecard['coverage']['facilities_with_activity'] == 1
    assert scorecard['regions'][0]['name'] == organization.governorate
    assert scorecard['regions'][0]['current']['value'] == 5
    weekly = next(row for row in scorecard['weekly_trends'] if row['key'] == 'encounters')
    assert len(weekly['weeks']) == 8
    assert sum(week['count']['value'] for week in weekly['weeks'] if not week['count']['suppressed']) >= 10
    report = client.get('/api/ministry/statistics/report/', params)
    assert report.status_code == 200 and report['Content-Type'].startswith('text/csv')
    assert '-50.0' in report.content.decode('utf-8-sig')


def test_scorecard_suppresses_repeated_records_for_one_patient(ministry_world):
    organization, _, ministry_user, local_user, suffix = ministry_world
    department = create_fixture_department(organization=organization, name='Privacy department', code=suffix[:12])
    patient = MasterPatient.objects.create(full_name=f'Privacy {suffix}', date_of_birth='1990-01-01')
    set_current_tenant_id(organization.pk)
    for _ in range(5):
        encounter = Encounter.all_objects.create(
            organization=organization, department=department, patient=patient,
            provider=local_user, encounter_type='outpatient',
        )
        Encounter.all_objects.filter(pk=encounter.pk).update(created_at=timezone.now() - timedelta(days=12))
    set_current_tenant_id(None)
    response = api_for(ministry_user).get('/api/ministry/statistics/insights/', {'organization': organization.pk})
    assert response.status_code == 200
    metric = next(row for row in response.data['scorecard']['metrics'] if row['key'] == 'encounters')
    assert metric['current']['suppressed'] and metric['change_percent'] is None
    assert response.data['scorecard']['regions'] == []
    weekly = next(row for row in response.data['scorecard']['weekly_trends'] if row['key'] == 'encounters')
    assert any(week['count']['suppressed'] for week in weekly['weeks'])
