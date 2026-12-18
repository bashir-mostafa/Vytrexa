import base64

import pytest

from accounts.models import Membership
from core.context import set_current_tenant_id
from core.models import Governorate
from patients.emergency_cards import CARD_PREFIX
from patients.models import MasterPatient, PatientAccessEvent, PatientAccessNotification
from tests.test_facility_identity import token_client
from tests.test_ministry_and_ai import ministry_world, USER_PERMISSIONS


pytestmark = pytest.mark.django_db


def test_card_scan_is_scoped_audited_and_requires_emergency_permission(ministry_world):
    organization, _, ministry_user, local_user, suffix = ministry_world
    patient = MasterPatient.objects.create(first_name='Test', father_name='Father', family_name='Family',
        full_name='Test Father Family', date_of_birth='1990-01-01', gender='female',
        vytrexa_uid=f'QR-{suffix}', allergies=['Penicillin'])
    code = CARD_PREFIX + str(patient.emergency_card_token)
    facility = token_client(local_user, organization.pk)
    url = '/api/patients/emergency-card/scan/'
    payload = {'code': code, 'reason': 'Emergency department assessment'}
    assert facility.post(url, payload, format='json').status_code == 403
    assert token_client(ministry_user).post(url, payload, format='json').status_code == 403
    set_current_tenant_id(organization.pk)
    Membership.objects.filter(user=local_user, organization=organization).update(
        extra_permissions={**USER_PERMISSIONS, 'patients.emergency_card.scan': True})
    set_current_tenant_id(None)
    assert facility.post(url, {'code': code}, format='json').status_code == 400
    response = facility.post(url, payload, format='json')
    assert response.status_code == 200, response.data
    assert response.data['allergies'] == ['Penicillin']
    set_current_tenant_id(organization.pk)
    assert PatientAccessEvent.objects.filter(patient=patient, organization=organization, access_basis='emergency').exists()
    assert PatientAccessNotification.objects.filter(patient=patient, organization=organization).exists()
    set_current_tenant_id(None)


def test_print_includes_svg_qr_without_allergies(ministry_world):
    organization, _, ministry_user, _, suffix = ministry_world
    patient = MasterPatient.objects.create(full_name='Test Father Family', first_name='Test', father_name='Father',
        family_name='Family', mother_name='Mother', date_of_birth='1990-01-01', gender='male',
        registration_governorate=Governorate.objects.get(name=organization.governorate), allergies=['Private allergy'])
    response = token_client(ministry_user).post('/api/patients/national-registry/print/',
        {'patient_ids': [patient.pk], 'edition': 1}, format='json')
    assert response.status_code == 200, response.data
    card = response.data['cards'][0]
    assert card['mother_name'] == 'Mother' and 'allergies' not in card
    svg = base64.b64decode(card['qr_image'].split(',', 1)[1])
    assert b'<svg' in svg and b'<path' in svg and b'Private allergy' not in svg
