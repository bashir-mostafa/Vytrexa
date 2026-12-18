from io import BytesIO

import pytest
from PIL import Image
from django.core.files.uploadedfile import SimpleUploadedFile

from core.models import Governorate
from patients.models import PatientIdentityPhoto
from tests.test_facility_identity import token_client
from tests.test_ministry_and_ai import ministry_world

pytestmark = pytest.mark.django_db


def image_file():
    buffer = BytesIO()
    Image.new('RGB', (800, 1000), 'white').save(buffer, format='PNG')
    return SimpleUploadedFile('portrait.png', buffer.getvalue(), content_type='image/png')


def test_identity_photo_upload_print_and_remove(ministry_world):
    org, _, ministry_user, facility_user, suffix = ministry_world
    ministry = token_client(ministry_user)
    governorate = Governorate.objects.get(name=org.governorate)
    payload = {'first_name': 'Test', 'father_name': 'Father', 'family_name': 'Family',
               'date_of_birth': '1990-01-01', 'gender': 'female', 'vytrexa_uid': f'PHOTO-{suffix}',
               'governorate_id': governorate.pk, 'photo': image_file()}
    created = ministry.post('/api/patients/national-registry/', payload, format='multipart')
    assert created.status_code == 201, created.data
    assert created.data['has_photo']
    patient_id = created.data['id']
    url = f'/api/patients/national-registry/{patient_id}/'
    response = ministry.get(url + 'photo/')
    assert response.status_code == 200, getattr(response, 'data', None)
    assert token_client(facility_user, org.pk).get(url + 'photo/').status_code == 403
    printed = ministry.post('/api/patients/national-registry/print/', {'patient_ids': [patient_id], 'edition': 1}, format='json')
    assert printed.data['cards'][0]['photo'].startswith('data:image/jpeg;base64,')
    invalid = SimpleUploadedFile('bad.png', b'not an image', content_type='image/png')
    assert ministry.patch(url, {'photo': invalid}, format='multipart').status_code == 400
    removed = ministry.patch(url, {'remove_photo': True}, format='json')
    assert removed.status_code == 200 and not removed.data['has_photo']
    assert not PatientIdentityPhoto.objects.filter(patient_id=patient_id).exists()
