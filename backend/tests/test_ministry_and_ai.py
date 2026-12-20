from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
import json
from datetime import date
from io import BytesIO
from uuid import uuid4
from unittest.mock import patch

import pytest
from django.db import connection
from urllib.error import URLError
from rest_framework.test import APIClient

from accounts.models import AuditLog, Membership, MinistryGovernorateScope, ProfessionalLicense, User
from accounts.governorate_access import SCOPE_PERMISSIONS
from ai_assistant.models import AIModelConfiguration
from clinical.models import ClinicalOrder, Diagnosis, Encounter
from core.context import set_current_tenant_id
from core.models import Governorate, Organization
from patients.models import MasterPatient, PatientLink
from rest_framework_simplejwt.tokens import AccessToken

pytestmark = pytest.mark.django_db


MODULES = {
    'patients': True,
    'clinical': True,
    'diagnostics': True,
    'pharmacy': True,
    'operations': True,
    'ai_assistant': True,
}

USER_PERMISSIONS = {
    'patients.view': True,
    'clinical.view': True,
    'clinical.create': True,
    'ai_assistant.summarize': True,
}


def create_organization(name, org_type='hospital', enabled_modules=None, parent=None):
    from tests.rls_fixtures import fixture_administrator
    with fixture_administrator():
        return Organization.objects.create(
            name=name, org_type=org_type, parent=parent, governorate='دمشق',
            enabled_modules=MODULES if enabled_modules is None else enabled_modules,
        )


def create_user(organization, suffix, ministry=False):
    set_current_tenant_id(organization.pk if organization else None)
    user = User.objects.create(
        username=f'user-{suffix}',
        email=f'user-{suffix}@example.test',
        full_name=f'User {suffix}',
        organization=organization,
        is_ministry_staff=ministry,
    )
    if ministry:
        MinistryGovernorateScope.objects.create(
            user=user, governorate=Governorate.objects.get(name='دمشق'),
            permissions={permission: True for permission in SCOPE_PERMISSIONS},
        )
    if organization is not None:
        Membership.objects.create(
            user=user,
            organization=organization,
            extra_permissions=USER_PERMISSIONS,
            is_active=True,
        )
    return user


@pytest.fixture
def ministry_world(db):
    set_current_tenant_id(None)
    suffix = uuid4().hex
    parent = create_organization(f'Ministry Parent {suffix}', 'hq')
    child = create_organization(f'Ministry Child {suffix}', 'clinic', parent=parent)
    ministry_user = create_user(None, f'ministry-{suffix}', ministry=True)
    local_user = create_user(parent, f'local-{suffix}')
    set_current_tenant_id(None)
    return parent, child, ministry_user, local_user, suffix


def api_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def tenant_headers(organization):
    return {'HTTP_X_TENANT_ID': str(organization.pk)}


def test_ministry_aggregate_export_and_ai_summary(ministry_world):
    _, _, ministry_user, local_user, _ = ministry_world
    client = api_for(ministry_user)
    export = client.get('/api/ministry/statistics/export/')
    assert export.status_code == 200 and export['Content-Type'].startswith('text/csv')
    AIModelConfiguration.objects.create(pk=1, active_model='selected-test-model')
    with patch('urllib.request.urlopen', return_value=BytesIO(b'{"response":"Aggregate summary"}')) as ollama:
        summary = client.post('/api/ministry/statistics/ai-summary/', {}, format='json')
    assert summary.status_code == 200 and summary.data['summary'] == 'Aggregate summary'
    assert json.loads(ollama.call_args.args[0].data)['model'] == 'selected-test-model'
    assert api_for(local_user).post('/api/ministry/statistics/ai-summary/', {}, format='json').status_code == 403


def test_ai_status_reports_model_and_service_state(ministry_world, settings):
    settings.OLLAMA_MODEL = 'llama3.2'
    organization, _, ministry_user, local_user, _ = ministry_world
    with patch('ai_assistant.views.urlopen', return_value=BytesIO(b'{"models":[{"name":"llama3.2:latest"}]}')):
        ready = api_for(ministry_user).get('/api/ai/status/')
    assert ready.status_code == 200 and ready.data['status'] == 'ready'

    with patch('ai_assistant.views.urlopen', return_value=BytesIO(b'{"models":[]}')):
        missing = api_for(local_user).get('/api/ai/status/', **tenant_headers(organization))
    assert missing.status_code == 200 and missing.data['status'] == 'model_missing'

    with patch('ai_assistant.views.urlopen', side_effect=URLError('offline')):
        offline = api_for(ministry_user).get('/api/ai/status/')
    assert offline.status_code == 200 and offline.data['status'] == 'unavailable'

    MinistryGovernorateScope.objects.filter(user=ministry_user).update(permissions={})
    assert api_for(ministry_user).get('/api/ai/status/').status_code == 403


def test_ministry_audit_requires_scoped_permission(ministry_world):
    organization, _, ministry_user, _, _ = ministry_world
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(ministry_user)}')
    MinistryGovernorateScope.objects.filter(user=ministry_user).update(permissions={'statistics.view': True})
    assert client.get('/api/auth/audit-logs/').status_code == 403
    MinistryGovernorateScope.objects.filter(user=ministry_user).update(permissions={'audit.view': True})
    AuditLog.objects.create(user=ministry_user, organization=organization, action='READ', resource='demo-test')
    response = client.get('/api/auth/audit-logs/')
    assert response.status_code == 200
    records = response.data if isinstance(response.data, list) else response.data['results']
    assert any(record['resource'] == 'demo-test' for record in records)
    allowed_ids = set(Organization.all_objects.filter(governorate='دمشق').values_list('pk', flat=True))
    assert all(record['organization'] in allowed_ids for record in records)


def test_ministry_facility_tree_and_non_ministry_restriction(ministry_world):
    parent, child, ministry_user, local_user, _ = ministry_world
    response = api_for(ministry_user).get('/api/ministry/facilities/')
    assert response.status_code == 200, response.data
    parent_node = next(node for node in response.data if node['id'] == parent.pk)
    assert parent_node['status'] == 'active'
    assert parent_node['enabled_modules'] == MODULES
    assert any(node['id'] == child.pk for node in parent_node['children'])

    denied = api_for(local_user).get('/api/ministry/facilities/')
    assert denied.status_code == 403
    ehr_denied = api_for(ministry_user).get('/api/ministry/patients/1/')
    assert ehr_denied.status_code == 403
    assert 'patient' not in ehr_denied.data


def test_ministry_account_is_denied_all_individual_record_apis(ministry_world):
    organization, _, ministry_user, _, _ = ministry_world
    client = api_for(ministry_user)
    endpoints = [
        '/api/patients/master-patients/',
        '/api/patients/master-patients/999999/',
        '/api/clinical/encounters/',
        '/api/clinical/diagnoses/',
        '/api/clinical/prescriptions/',
        '/api/clinical/orders/',
        '/api/diagnostics/results/',
        '/api/pharmacy/dispenses/',
        '/api/operations/appointments/',
        '/api/operations/bed-admissions/',
    ]
    for endpoint in endpoints:
        response = client.get(endpoint, **tenant_headers(organization))
        assert response.status_code == 403, (endpoint, response.status_code)
        assert 'individual' in str(response.data).lower()


def test_ministry_license_verify_and_suspend(ministry_world):
    parent, _, ministry_user, local_user, suffix = ministry_world
    license_record = ProfessionalLicense.objects.create(
        user=local_user,
        license_number=f'LIC-{suffix}',
        specialty='Internal Medicine',
        status='suspended',
        expires_at=date(2035, 1, 1),
        issuing_authority='National Board',
    )
    client = api_for(ministry_user)

    verified = client.post(f'/api/ministry/licenses/{license_record.pk}/verify/')
    assert verified.status_code == 200, verified.data
    assert verified.data['status'] == 'active'
    assert verified.data['organization_id'] == parent.pk

    suspended = client.post(f'/api/ministry/licenses/{license_record.pk}/suspend/')
    assert suspended.status_code == 200, suspended.data
    assert suspended.data['status'] == 'suspended'
    assert AuditLog.objects.filter(
        resource='professional_license',
        resource_id=str(license_record.pk),
        action='UPDATE',
    ).count() == 2

    expired = ProfessionalLicense.objects.create(
        user=local_user,
        organization=parent,
        license_number=f'EXPIRED-{suffix}',
        specialty='Surgery',
        status='active',
        expires_at=date(2020, 1, 1),
        issuing_authority='National Board',
    )
    expired_response = client.post(f'/api/ministry/licenses/{expired.pk}/verify/')
    assert expired_response.status_code == 400


def test_ministry_statistics_suppress_small_cells_and_show_counts(ministry_world):
    parent, _, ministry_user, local_user, suffix = ministry_world
    patient = MasterPatient.objects.create(
        full_name=f'Aggregate patient {suffix}',
        date_of_birth='1982-03-04',
    )
    set_current_tenant_id(parent.pk)
    encounter = Encounter.all_objects.create(
        organization=parent,
        department_id=local_user.default_department_id,
        patient=patient,
        provider=local_user,
        encounter_type='outpatient',
        clinical_notes='not returned by aggregate endpoint',
    ) if local_user.default_department_id else None
    if encounter is None:
        from core.models import Department

        department = create_fixture_department(
            organization=parent,
            name=f'Department {suffix}',
            code=f'DEP-{suffix[:8]}',
        )
        encounter = Encounter.all_objects.create(
            organization=parent,
            department=department,
            patient=patient,
            provider=local_user,
            encounter_type='outpatient',
            clinical_notes='not returned by aggregate endpoint',
        )
    # Prefixes are randomly selected to avoid colliding with existing test data.
    shown_prefix = f'X{suffix[:2].upper()}'
    hidden_prefix = f'Y{suffix[2:4].upper()}'
    for index in range(5):
        Diagnosis.all_objects.create(
            organization=parent,
            encounter=encounter,
            patient=patient,
            icd10_code=f'{shown_prefix}{index}',
            description='Aggregate-only diagnosis',
            recorded_by=local_user,
        )
    Diagnosis.all_objects.create(
        organization=parent,
        encounter=encounter,
        patient=patient,
        icd10_code=f'{hidden_prefix}1',
        description='Suppressed diagnosis',
        recorded_by=local_user,
    )
    for index in range(5):
        ClinicalOrder.all_objects.create(
            organization=parent,
            encounter=encounter,
            patient=patient,
            ordered_by=local_user,
            order_type='lab',
            test_name=f'Aggregate lab {index}',
        )
    set_current_tenant_id(None)

    response = api_for(ministry_user).get('/api/ministry/statistics/')
    assert response.status_code == 200, response.data
    data = response.data
    assert data['facilities_by_type'][parent.org_type]['suppressed'] is False
    assert data['facilities_by_type'][parent.org_type]['value'] >= 1
    assert data['diagnoses_by_icd10_category'][shown_prefix] == {
        'value': 5,
        'suppressed': False,
    }
    assert data['diagnoses_by_icd10_category'][hidden_prefix] == {
        'value': '<5',
        'suppressed': True,
    }
    # The suite intentionally reuses the configured database, which may contain
    # seeded lab orders. Verify that the five records created above are visible
    # without assuming the aggregate starts at zero.
    assert data['lab_orders']['suppressed'] is False
    assert data['lab_orders']['value'] >= 5
    assert data['encounters']['suppressed'] is True
    facility_metric = next(metric for metric in data['facility_metrics'] if metric['organization_id'] == parent.pk)
    assert facility_metric['organization_name'] == parent.name
    assert facility_metric['encounters']['suppressed'] is True
    assert 'patient' not in json.dumps(facility_metric).lower()
    assert 'clinical_notes' not in json.dumps(data)
    assert 'patient' not in json.dumps(data).lower()


def test_ai_encounter_summary_audits_and_disclaims(ministry_world):
    AIModelConfiguration.objects.create(pk=1, active_model='selected-test-model')
    organization, _, _, user, suffix = ministry_world
    patient = MasterPatient.objects.create(
        full_name=f'AI patient {suffix}',
        date_of_birth='1978-10-11',
    )
    set_current_tenant_id(organization.pk)
    from core.models import Department

    department = create_fixture_department(
        organization=organization,
        name=f'AI Department {suffix}',
        code=f'AI-{suffix[:8]}',
    )
    encounter = Encounter.all_objects.create(
        organization=organization,
        department=department,
        patient=patient,
        provider=user,
        encounter_type='outpatient',
        chief_complaint='Headache',
        clinical_notes='Patient reports headache for two days.',
        vital_signs={'temperature': 37.2},
    )
    PatientLink.all_objects.create(
        patient=patient,
        organization=organization,
        local_mrn=f'AI-MRN-{suffix[:8]}',
        linked_by=user,
    )
    set_current_tenant_id(None)

    response_body = BytesIO(json.dumps({'response': 'A brief clinical summary.'}).encode())
    with patch('ai_assistant.views.urlopen', return_value=response_body) as ollama:
        response = api_for(user).post(
            f'/api/ai/summarize-encounter/{encounter.pk}/',
            {},
            format='json',
            **tenant_headers(organization),
        )
    assert response.status_code == 200, response.data
    assert response.data['summary'] == 'A brief clinical summary.'
    assert 'advisory only' in response.data['disclaimer'].lower()
    assert ollama.called
    assert json.loads(ollama.call_args.args[0].data)['model'] == 'selected-test-model'
    from django.conf import settings
    assert ollama.call_args.kwargs['timeout'] == settings.OLLAMA_TIMEOUT_SECONDS
    audit = AuditLog.objects.get(
        action='AI_SUMMARY',
        resource='encounter',
        resource_id=str(encounter.pk),
    )
    assert audit.user_id == user.pk
    assert audit.organization_id == organization.pk


def test_ai_summary_denies_patient_without_link_or_consent(ministry_world):
    organization, _, _, user, suffix = ministry_world
    patient = MasterPatient.objects.create(
        full_name=f'Unlinked AI patient {suffix}',
        date_of_birth='1977-08-09',
    )
    set_current_tenant_id(organization.pk)
    from core.models import Department

    department = create_fixture_department(
        organization=organization,
        name=f'No Link Department {suffix}',
        code=f'NL-{suffix[:8]}',
    )
    encounter = Encounter.all_objects.create(
        organization=organization,
        department=department,
        patient=patient,
        provider=user,
        encounter_type='outpatient',
    )
    set_current_tenant_id(None)

    with patch('ai_assistant.views.urlopen') as ollama:
        response = api_for(user).post(
            f'/api/ai/summarize-encounter/{encounter.pk}/',
            {},
            format='json',
            **tenant_headers(organization),
        )
    assert response.status_code == 403
    ollama.assert_not_called()


def test_ai_summary_returns_advisory_error_when_ollama_is_offline(ministry_world):
    organization, _, _, user, suffix = ministry_world
    patient = MasterPatient.objects.create(
        full_name=f'Offline AI patient {suffix}',
        date_of_birth='1976-06-07',
    )
    set_current_tenant_id(organization.pk)
    from core.models import Department

    department = create_fixture_department(
        organization=organization,
        name=f'Offline AI Department {suffix}',
        code=f'OFF-{suffix[:8]}',
    )
    encounter = Encounter.all_objects.create(
        organization=organization,
        department=department,
        patient=patient,
        provider=user,
        encounter_type='outpatient',
    )
    PatientLink.all_objects.create(
        patient=patient,
        organization=organization,
        local_mrn=f'OFF-MRN-{suffix[:8]}',
        linked_by=user,
    )
    set_current_tenant_id(None)

    with patch('ai_assistant.views.urlopen', side_effect=URLError('connection refused')):
        response = api_for(user).post(
            f'/api/ai/summarize-encounter/{encounter.pk}/',
            {},
            format='json',
            **tenant_headers(organization),
        )
    assert response.status_code == 503
    assert response.data['summary'] is None
    assert 'advisory only' in response.data['disclaimer'].lower()
    assert AuditLog.objects.filter(
        action='AI_SUMMARY',
        resource_id=str(encounter.pk),
    ).exists()

    with patch('ai_assistant.views.urlopen', return_value=BytesIO(b'[]')):
        invalid = api_for(user).post(
            f'/api/ai/summarize-encounter/{encounter.pk}/',
            {},
            format='json',
            **tenant_headers(organization),
        )
    assert invalid.status_code == 502
    assert invalid.data['summary'] is None


def test_disabled_domain_module_rejects_requests(ministry_world):
    _, _, _, local_user, suffix = ministry_world
    disabled = create_organization(
        f'Disabled Patients {suffix}',
        enabled_modules={'patients': False},
    )

    response = api_for(local_user).get(
        '/api/patients/master-patients/',
        **tenant_headers(disabled),
    )
    assert response.status_code == 403


def test_ministry_jwt_claim_does_not_override_user_record(ministry_world):
    organization, _, ministry_user, local_user, _ = ministry_world
    set_current_tenant_id(organization.pk)
    Membership.objects.filter(user=local_user).update(extra_permissions={})
    set_current_tenant_id(None)

    token = AccessToken.for_user(local_user)
    token['org_id'] = organization.pk
    token['is_ministry_staff'] = True
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f'Bearer {token}',
        HTTP_X_TENANT_ID=str(organization.pk),
        HTTP_X_USER_ID=str(ministry_user.pk),
    )
    response = client.get('/api/patients/master-patients/')
    assert response.status_code == 403


def test_manager_picker(ministry_world):
    from accounts.permission_presets import seed_permission_groups
    seed_permission_groups()
    parent, child, ministry, employee, suffix = ministry_world
    client = api_for(ministry)
    url = f'/api/ministry/facilities/{child.pk}/managers/'
    params = {'candidates': '1', 'search': employee.email}
    result = client.get(url, params)
    assert result.status_code == 200, result.data
    assert result.data['results'][0]['id'] == employee.pk
    assert not result.data['results'][0]['local']
    assert client.post(url, {'user_id': ministry.pk}, format='json').status_code == 400
    result = client.post(url, {'user_id': employee.pk}, format='json')
    assert result.status_code == 200, result.data
    assert not client.get(url, params).data['results']
    assert client.delete(url, {'membership_id': result.data['membership_id']}, format='json').status_code == 204
    assert client.get(url, params).data['results'][0]['local']
    MinistryGovernorateScope.objects.filter(user=ministry).update(permissions={'managers.view': True})
    assert client.get(url, params).status_code == 404
