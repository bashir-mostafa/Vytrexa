from datetime import timedelta
import json
from io import BytesIO
from unittest.mock import patch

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
    organization, child, ministry_user, local_user, suffix = ministry_world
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
        if index < 4:
            Diagnosis.all_objects.create(organization=organization, encounter=encounter, patient=patient,
                                         icd10_code='J10', description='Synthetic', recorded_by=local_user)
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
    with patch('ministry.insights.dashboard_insights', side_effect=AssertionError), patch('urllib.request.urlopen', side_effect=AssertionError):
        url = '/api/ministry/statistics/insights/'
        params = {'organization': organization.pk}
        with patch('ministry.insights.surveillance_data', side_effect=AssertionError):
            sites = api_for(ministry_user).get(url, {**params, 'layer': 'sites'})
            assert sites.data == {'facilities': [], 'regional_diseases': []}
        cases = api_for(ministry_user).get(url, {**params, 'layer': 'cases'})
        assert cases.data == {'regional_diseases': response.data['regional_diseases']}
    assert 'simulation' not in response.data
    regional = {row['code']: row for row in response.data['regional_diseases']}
    assert 'J10' not in regional
    assert regional['A09']['governorate'] == organization.governorate
    assert regional['A09']['signal'] == 'review'
    assert regional['B05']['signal'] == 'new_activity'
    assert response.data['facilities'] == []  # Administrative headquarters
    client = api_for(ministry_user)
    url = f'/api/ministry/facilities/{child.pk}/'
    assert client.patch(url, {'latitude': 33.51}, format='json').status_code == 400
    result = client.patch(url, {'latitude': 33.51, 'longitude': 36.29}, format='json')
    assert result.status_code == 200, result.data
    sites = client.get('/api/ministry/statistics/insights/', {'organization': child.pk}).data['facilities']
    assert [f['id'] for f in sites] == [child.pk]
    assert sites[0]['latitude'] == 33.51 and sites[0]['longitude'] == 36.29
    with patch('urllib.request.urlopen', return_value=BytesIO(b'{"response":"map summary"}')) as ollama:
        result = api_for(ministry_user).post(
            f'/api/ministry/statistics/ai-summary/?organization={organization.pk}',
            {'map_only': True, 'region': organization.governorate, 'code': 'A09'}, format='json')
        assert result.status_code == 200
        prompt = json.loads(ollama.call_args.args[0].data)['prompt']
        assert 'A09' in result.data['summary'] and 'B05' not in result.data['summary']
        assert 'map summary' not in result.data['summary']
        assert 'J10' not in prompt
        assert 'Insight ' not in prompt and organization.name not in prompt
    with patch('urllib.request.urlopen', return_value=BytesIO(b'{"response":"example"}')):
        filtered = api_for(ministry_user).post(
            f'/api/ministry/statistics/ai-summary/?organization={organization.pk}',
            {'map_only': True, 'signal': 'new_activity'}, format='json')
        assert filtered.status_code == 200
        assert 'B05' in filtered.data['summary'] and 'A09' not in filtered.data['summary']
    MinistryGovernorateScope.objects.filter(user=ministry_user).update(permissions={'statistics.view': True})
    restricted = api_for(ministry_user).get('/api/ministry/statistics/insights/', {'organization': child.pk})
    assert restricted.data['facilities'] == []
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


def test_map_includes_inactive_nodes_and_visible_parent_only(ministry_world):
    from tests.test_ministry_and_ai import create_organization
    _, child, user, _, suffix = ministry_world
    branch = create_organization('Map branch ' + suffix, parent=child)
    client = api_for(user)
    response = client.patch(f'/api/ministry/facilities/{branch.pk}/', {'is_active': False}, format='json')
    assert response.status_code == 200
    url = '/api/ministry/statistics/insights/'
    result = client.get(url, {'layer': 'sites'})
    by_id = {row['id']: row for row in result.data['facilities']}
    assert by_id[branch.pk]['is_active'] is False
    assert by_id[branch.pk]['parent_id'] == child.pk
    assert by_id[child.pk]['parent_id'] is None
    limited = client.get(url, {'layer': 'sites', 'organization': branch.pk})
    assert limited.data['facilities'][0]['parent_id'] is None
    MinistryGovernorateScope.objects.filter(user=user).update(permissions={'statistics.view': True})
    assert client.get(url, {'layer': 'sites'}).data['facilities'] == []
