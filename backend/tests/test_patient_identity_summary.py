import pytest

from core.context import set_current_tenant_id
from patients.models import MasterPatient, PatientLink
from tests.test_facility_identity import token_client
from tests.test_ministry_and_ai import ministry_world

pytestmark = pytest.mark.django_db


def test_facility_identity_summary_excludes_clinical_data(ministry_world):
    org, other_org, ministry_user, facility_user, suffix = ministry_world
    patient = MasterPatient.objects.create(
        full_name='Test Father Family', first_name='Test', father_name='Father', family_name='Family',
        date_of_birth='1990-01-01', gender='female', vytrexa_uid=f'IDENTITY-{suffix}',
        allergies=['private'], chronic_conditions=['private'], blood_type='A+',
    )
    set_current_tenant_id(org.pk)
    PatientLink.objects.create(patient=patient, organization=org, local_mrn=f'MRN-{suffix}', linked_by=facility_user)
    set_current_tenant_id(None)
    url = f'/api/patients/master-patients/{patient.pk}/identity/'
    response = token_client(facility_user, org.pk).get(url)
    assert response.status_code == 200, response.data
    assert response.data['full_name'] == patient.full_name
    assert not {'allergies', 'chronic_conditions', 'blood_type'}.intersection(response.data)
    assert token_client(facility_user, other_org.pk).get(url).status_code == 403
    assert token_client(ministry_user).get(url).status_code == 403
