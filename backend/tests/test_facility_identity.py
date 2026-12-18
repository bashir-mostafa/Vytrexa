import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import Membership
from core.context import set_current_tenant_id
from patients.models import FacilityIdentityRequest, MasterPatient, PatientLink
from tests.test_ministry_and_ai import ministry_world, USER_PERMISSIONS


pytestmark = pytest.mark.django_db


def token_client(user, organization_id=None):
    token = AccessToken.for_user(user)
    token['org_id'] = organization_id
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
    return client


def test_facility_confirms_number_for_ministry_request(ministry_world):
    organization, other_organization, ministry_user, local_user, suffix = ministry_world
    set_current_tenant_id(organization.pk)
    Membership.objects.filter(user=local_user, organization=organization).update(
        extra_permissions={**USER_PERMISSIONS, 'patients.manage': True})
    set_current_tenant_id(None)
    ministry = token_client(ministry_user)
    facility = token_client(local_user, organization.pk)
    payload = {'first_name': 'Synthetic', 'father_name': 'Father', 'family_name': 'Family', 'mother_name': 'Mother',
               'vytrexa_uid': f'ID-{suffix}', 'gender': 'male',
               'date_of_birth': '1990-01-01', 'organization_id': organization.pk}
    rejected = ministry.post('/api/patients/national-registry/', {**payload, 'local_mrn': 'FORGED'}, format='json')
    assert rejected.status_code == 400
    created = ministry.post('/api/patients/national-registry/', payload, format='json')
    assert created.status_code == 201, created.data
    patient_id = created.data['id']
    url = f'/api/patients/national-registry/{patient_id}/link/'
    pending = ministry.get(url, {'organization_id': organization.pk})
    assert pending.status_code == 200 and pending.data['status'] == 'pending'
    assert ministry.post(url, {'organization_id': organization.pk, 'local_mrn': 'FORGED'}, format='json').status_code == 400
    requests = facility.get('/api/patients/facility-identity-requests/')
    assert requests.status_code == 200, requests.data
    request_id = next(row['id'] for row in requests.data if row['national_id'] == f'ID-{suffix}')
    assert ministry.get('/api/patients/facility-identity-requests/').status_code == 403
    confirmed = facility.post(f'/api/patients/facility-identity-requests/{request_id}/',
                              {'local_mrn': 'FAC-123'}, format='json')
    assert confirmed.status_code == 200, confirmed.data
    linked = ministry.get(url, {'organization_id': organization.pk})
    assert linked.data == {'status': 'linked', 'local_mrn': 'FAC-123'}
    assert FacilityIdentityRequest.objects.filter(pk=request_id, status='linked').exists()
    other = ministry.post(url, {'organization_id': other_organization.pk}, format='json')
    assert other.status_code == 202
    assert facility.post(f"/api/patients/facility-identity-requests/{other.data['request_id']}/",
                         {'local_mrn': 'FORGED'}, format='json').status_code == 404


def test_legacy_ministry_number_requires_facility_confirmation(ministry_world):
    organization, _, ministry_user, local_user, suffix = ministry_world
    set_current_tenant_id(organization.pk)
    Membership.objects.filter(user=local_user, organization=organization).update(
        extra_permissions={**USER_PERMISSIONS, 'patients.manage': True})
    patient = MasterPatient.objects.create(full_name='Legacy identity', date_of_birth='1990-01-01',
                                           vytrexa_uid=f'LEGACY-{suffix}')
    PatientLink.objects.create(patient=patient, organization=organization, local_mrn='OLD',
                               linked_by=ministry_user, is_primary=True)
    set_current_tenant_id(None)
    ministry = token_client(ministry_user)
    facility = token_client(local_user, organization.pk)
    url = f'/api/patients/national-registry/{patient.pk}/link/'
    pending = ministry.post(url, {'organization_id': organization.pk}, format='json')
    assert pending.status_code == 202
    request_id = pending.data['request_id']
    confirmed = facility.post(f'/api/patients/facility-identity-requests/{request_id}/',
                              {'local_mrn': 'VERIFIED'}, format='json')
    assert confirmed.status_code == 200, confirmed.data
    assert ministry.get(url, {'organization_id': organization.pk}).data['local_mrn'] == 'VERIFIED'


def test_standalone_identity_and_scoped_batch_print(ministry_world):
    organization, _, ministry_user, _, suffix = ministry_world
    ministry = token_client(ministry_user)
    governors = ministry.get('/api/patients/national-registry/governorates/')
    assert governors.status_code == 200
    governorate_id = next(row['id'] for row in governors.data if row['name'] == organization.governorate)
    payload = {'first_name': 'Standalone', 'father_name': 'Father', 'family_name': 'Family', 'mother_name': 'Mother',
               'vytrexa_uid': f'SOLO-{suffix}',
               'date_of_birth': '1991-01-01', 'governorate_id': governorate_id, 'gender': 'female'}
    assert ministry.post('/api/patients/national-registry/', {**payload, 'gender': 'other'}, format='json').status_code == 400
    created = ministry.post('/api/patients/national-registry/', payload, format='json')
    assert created.status_code == 201, created.data
    patient_id = created.data['id']
    assert not PatientLink.all_objects.filter(patient_id=patient_id).exists()
    printed = ministry.post('/api/patients/national-registry/print/',
                            {'patient_ids': [patient_id], 'edition': 2}, format='json')
    assert printed.status_code == 200, printed.data
    assert printed.data['edition'] == 2 and printed.data['cards'][0]['national_id'] == f'SOLO-{suffix}'
    assert ministry.post('/api/patients/national-registry/print/',
                         {'patient_ids': [patient_id, patient_id], 'edition': 2}, format='json').status_code == 400
    unrelated = MasterPatient.objects.create(full_name='Unrelated identity', date_of_birth='1990-01-01')
    assert ministry.post('/api/patients/national-registry/print/',
                         {'patient_ids': [patient_id, unrelated.pk], 'edition': 2}, format='json').status_code == 403
