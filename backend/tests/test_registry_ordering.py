import pytest

from core.models import Governorate
from patients.models import MasterPatient
from tests.test_facility_identity import token_client
from tests.test_ministry_and_ai import ministry_world

pytestmark = pytest.mark.django_db


def test_registry_ordering_applies_before_pagination(ministry_world):
    org, _, ministry_user, _, suffix = ministry_world
    governorate = Governorate.objects.get(name=org.governorate)
    for index in range(12):
        MasterPatient.objects.create(
            full_name=f'Ordering {suffix} {index:02}', date_of_birth='1990-01-01',
            vytrexa_uid=f'ORDER-{suffix}-{index:02}', registration_governorate=governorate,
        )
    client = token_client(ministry_user)
    url = '/api/patients/national-registry/'
    first = client.get(url, {'search': suffix, 'ordering': '-vytrexa_uid'})
    assert first.status_code == 200
    assert first.data['count'] == 12
    assert len(first.data['results']) == 10
    assert first.data['results'][0]['vytrexa_uid'].endswith('-11')
    second = client.get(url, {'search': suffix, 'ordering': '-vytrexa_uid', 'page': 2})
    assert second.data['results'][0]['vytrexa_uid'].endswith('-01')
    expanded = client.get(url, {'search': suffix, 'ordering': '-vytrexa_uid', 'page_size': 20})
    assert expanded.status_code == 200
    assert len(expanded.data['results']) == 12
    assert client.get(url, {'ordering': 'invalid_field'}).status_code == 200
