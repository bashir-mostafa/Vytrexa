from datetime import timedelta
from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, Membership, User
from core.context import set_current_tenant_id
from core.models import Department, Organization
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from patients.models import Consent, EmergencyAccess, MasterPatient, PatientLink

pytestmark = pytest.mark.django_db


CLINICAL_PERMISSIONS = {
    'clinical.view': True,
    'clinical.create': True,
    'clinical.update': True,
}


def create_organization(name, org_type):
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO organization
                (name, org_type, enabled_modules, is_active, deleted_at, created_at, updated_at)
            VALUES (%s, %s, '{"clinical": true}'::jsonb, true, NULL, NOW(), NOW())
            """,
            [name, org_type],
        )
        cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
        organization_id = cursor.fetchone()[0]
    return Organization(id=organization_id, name=name, org_type=org_type)


@pytest.fixture
def clinical_world(db):
    set_current_tenant_id(None)
    suffix = uuid4().hex
    organization_a = create_organization(f'Clinical A {suffix}', 'hospital')
    organization_b = create_organization(f'Clinical B {suffix}', 'clinic')
    user_a = User.objects.create(
        username=f'clinical-a-{suffix}',
        email=f'clinical-a-{suffix}@example.test',
        full_name='Clinical Provider A',
        organization=organization_a,
    )
    user_b = User.objects.create(
        username=f'clinical-b-{suffix}',
        email=f'clinical-b-{suffix}@example.test',
        full_name='Clinical Provider B',
        organization=organization_b,
    )
    for organization, user in (
        (organization_a, user_a),
        (organization_b, user_b),
    ):
        set_current_tenant_id(organization.pk)
        Membership.objects.create(
            user=user,
            organization=organization,
            extra_permissions=CLINICAL_PERMISSIONS,
            is_active=True,
        )
    set_current_tenant_id(organization_a.pk)
    department_a = Department.objects.create(
        organization=organization_a,
        name='General Medicine A',
        code=f'GM-A-{suffix[:8]}',
    )
    set_current_tenant_id(organization_b.pk)
    department_b = Department.objects.create(
        organization=organization_b,
        name='General Medicine B',
        code=f'GM-B-{suffix[:8]}',
    )
    set_current_tenant_id(None)
    yield organization_a, user_a, department_a, organization_b, user_b, department_b
    set_current_tenant_id(None)


def api_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def tenant_headers(organization):
    return {'HTTP_X_TENANT_ID': str(organization.pk)}


def create_patient(name='Clinical Test Patient'):
    return MasterPatient.objects.create(
        full_name=f'{name} {uuid4().hex[:8]}',
        date_of_birth='1988-05-12',
    )


def create_local_link(organization, user, patient, mrn):
    set_current_tenant_id(organization.pk)
    return PatientLink.all_objects.create(
        patient=patient,
        organization=organization,
        local_mrn=mrn,
        linked_by=user,
    )


def post_encounter(client, organization, patient, department, **fields):
    return client.post(
        '/api/clinical/encounters/',
        {
            'patient': patient.pk,
            'department': department.pk,
            'encounter_type': 'outpatient',
            'chief_complaint': 'Persistent cough',
            **fields,
        },
        format='json',
        **tenant_headers(organization),
    )


def test_encounter_diagnosis_prescription_order_and_audit(clinical_world):
    organization, user, department, _, _, _ = clinical_world
    patient = create_patient()
    create_local_link(organization, user, patient, 'CLIN-100')
    client = api_for(user)

    created = post_encounter(
        client,
        organization,
        patient,
        department,
        vital_signs={'temperature_c': 37.2, 'heart_rate': 82},
        clinical_notes='Initial assessment',
    )
    assert created.status_code == 201, created.data
    encounter_id = created.data['id']

    updated = client.patch(
        f'/api/clinical/encounters/{encounter_id}/',
        {'status': 'in_progress', 'clinical_notes': 'Assessment updated'},
        format='json',
        **tenant_headers(organization),
    )
    assert updated.status_code == 200
    assert updated.data['status'] == 'in_progress'

    diagnosis = client.post(
        '/api/clinical/diagnoses/',
        {
            'encounter': encounter_id,
            'icd10_code': 'R05.9',
            'description': 'Cough, unspecified',
            'diagnosis_type': 'primary',
        },
        format='json',
        **tenant_headers(organization),
    )
    assert diagnosis.status_code == 201, diagnosis.data
    assert diagnosis.data['patient'] == patient.pk

    prescription = client.post(
        '/api/clinical/prescriptions/',
        {
            'encounter': encounter_id,
            'medication_name': 'Example medication',
            'dosage': '10 mg',
            'frequency': 'twice daily',
            'duration_days': 5,
            'instructions': 'Take with food',
        },
        format='json',
        **tenant_headers(organization),
    )
    assert prescription.status_code == 201, prescription.data
    assert prescription.data['status'] == 'active'

    order = client.post(
        '/api/clinical/orders/',
        {
            'encounter': encounter_id,
            'order_type': 'lab',
            'loinc_code': '2345-7',
            'test_name': 'Glucose',
            'priority': 'routine',
        },
        format='json',
        **tenant_headers(organization),
    )
    assert order.status_code == 201, order.data
    assert order.data['loinc_code'] == '2345-7'

    read_response = client.get(
        f'/api/clinical/encounters/{encounter_id}/',
        **tenant_headers(organization),
    )
    assert read_response.status_code == 200
    assert AuditLog.objects.filter(
        organization_id=organization.pk,
        resource='encounter',
        resource_id=str(encounter_id),
        action__in=['CREATE', 'READ', 'UPDATE'],
    ).count() >= 3
    assert Diagnosis.all_objects.filter(encounter_id=encounter_id, icd10_code='R05.9').exists()
    assert Prescription.all_objects.filter(encounter_id=encounter_id).exists()
    assert ClinicalOrder.all_objects.filter(encounter_id=encounter_id).exists()


def test_finalized_encounters_and_clinical_children_are_immutable(clinical_world):
    organization, user, department, _, _, _ = clinical_world
    patient = create_patient('Finalized Encounter Patient')
    create_local_link(organization, user, patient, 'CLIN-FINAL')
    client = api_for(user)
    encounter_response = post_encounter(client, organization, patient, department)
    assert encounter_response.status_code == 201, encounter_response.data
    encounter_id = encounter_response.data['id']

    diagnosis_response = client.post(
        '/api/clinical/diagnoses/',
        {
            'encounter': encounter_id,
            'icd10_code': 'R05.9',
            'description': 'Cough',
            'diagnosis_type': 'primary',
        },
        format='json',
        **tenant_headers(organization),
    )
    assert diagnosis_response.status_code == 201, diagnosis_response.data

    finalized = client.patch(
        f'/api/clinical/encounters/{encounter_id}/',
        {'status': 'completed'},
        format='json',
        **tenant_headers(organization),
    )
    assert finalized.status_code == 200, finalized.data
    assert client.patch(
        f'/api/clinical/encounters/{encounter_id}/',
        {'clinical_notes': 'Attempted post-finalization edit'},
        format='json',
        **tenant_headers(organization),
    ).status_code == 400
    assert client.patch(
        f"/api/clinical/diagnoses/{diagnosis_response.data['id']}/",
        {'description': 'Attempted diagnosis edit'},
        format='json',
        **tenant_headers(organization),
    ).status_code == 400
    assert client.delete(
        f"/api/clinical/diagnoses/{diagnosis_response.data['id']}/",
        **tenant_headers(organization),
    ).status_code == 400


def test_cross_org_reads_require_link_consent_or_emergency_access(clinical_world):
    organization_a, user_a, department_a, organization_b, user_b, department_b = clinical_world
    patient = create_patient('Cross Organization Patient')
    create_local_link(organization_b, user_b, patient, 'B-CLIN-200')
    set_current_tenant_id(organization_b.pk)
    encounter = Encounter.all_objects.create(
        organization=organization_b,
        department=department_b,
        patient=patient,
        provider=user_b,
        encounter_type='outpatient',
        status='completed',
        chief_complaint='Cross-tenant record',
    )
    diagnosis = Diagnosis.all_objects.create(
        organization=organization_b,
        encounter=encounter,
        patient=patient,
        icd10_code='R05.9',
        description='Cough, unspecified',
        recorded_by=user_b,
    )
    prescription = Prescription.all_objects.create(
        organization=organization_b,
        encounter=encounter,
        patient=patient,
        prescribed_by=user_b,
        medication_name='Example medication',
        dosage='10 mg',
        frequency='daily',
        duration_days=3,
    )
    order = ClinicalOrder.all_objects.create(
        organization=organization_b,
        encounter=encounter,
        patient=patient,
        ordered_by=user_b,
        order_type='lab',
        loinc_code='2345-7',
        test_name='Glucose',
    )

    set_current_tenant_id(organization_a.pk)
    client_a = api_for(user_a)
    list_url = '/api/clinical/encounters/'
    before_consent = client_a.get(list_url, **tenant_headers(organization_a))
    assert before_consent.status_code == 200
    assert not any(item['id'] == encounter.pk for item in before_consent.data)
    assert not Encounter.all_objects.filter(pk=encounter.pk).exists()
    assert not Diagnosis.all_objects.filter(pk=diagnosis.pk).exists()
    assert not Prescription.all_objects.filter(pk=prescription.pk).exists()
    assert not ClinicalOrder.all_objects.filter(pk=order.pk).exists()

    with pytest.raises(DatabaseError):
        with transaction.atomic():
            Encounter.all_objects.create(
                organization=organization_b,
                department=department_b,
                patient=patient,
                provider=user_a,
                encounter_type='outpatient',
                status='scheduled',
            )

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT relname, relrowsecurity, relforcerowsecurity
            FROM pg_class
            WHERE relname IN ('encounter', 'diagnosis', 'prescription', 'clinical_order')
            """
        )
        rls_state = {name: (enabled, forced) for name, enabled, forced in cursor.fetchall()}
    assert rls_state == {
        'encounter': (True, True),
        'diagnosis': (True, True),
        'prescription': (True, True),
        'clinical_order': (True, True),
    }

    set_current_tenant_id(organization_b.pk)
    Consent.all_objects.create(
        patient=patient,
        granted_by_org=organization_b,
        granted_to_org=organization_a,
        granted_by_user=user_b,
        scope={'encounters': True},
        expires_at=timezone.now() + timedelta(hours=2),
    )
    set_current_tenant_id(organization_a.pk)
    with_consent = client_a.get(list_url, **tenant_headers(organization_a))
    assert with_consent.status_code == 200
    assert any(item['id'] == encounter.pk for item in with_consent.data)

    encounter_detail = client_a.get(
        f'/api/clinical/encounters/{encounter.pk}/',
        **tenant_headers(organization_a),
    )
    assert encounter_detail.status_code == 200
    diagnosis_denied_by_scope = client_a.get(
        '/api/clinical/diagnoses/',
        **tenant_headers(organization_a),
    )
    assert diagnosis_denied_by_scope.status_code == 200
    assert not any(item['id'] == diagnosis.pk for item in diagnosis_denied_by_scope.data)

    set_current_tenant_id(organization_b.pk)
    Consent.all_objects.create(
        patient=patient,
        granted_by_org=organization_b,
        granted_to_org=organization_a,
        granted_by_user=user_b,
        scope={
            'diagnoses': True,
            'prescriptions': True,
            'clinical_orders': True,
        },
        expires_at=timezone.now() + timedelta(hours=2),
    )
    set_current_tenant_id(organization_a.pk)
    for endpoint, record_id in (
        ('diagnoses', diagnosis.pk),
        ('prescriptions', prescription.pk),
        ('orders', order.pk),
    ):
        cross_org_records = client_a.get(
            f'/api/clinical/{endpoint}/',
            **tenant_headers(organization_a),
        )
        assert cross_org_records.status_code == 200
        assert any(item['id'] == record_id for item in cross_org_records.data)

    consented_creation = post_encounter(
        client_a,
        organization_a,
        patient,
        department_a,
        chief_complaint='Consent-authorized visit',
    )
    assert consented_creation.status_code == 201, consented_creation.data

    emergency_patient = create_patient('Emergency Clinical Patient')
    EmergencyAccess.all_objects.create(
        patient=emergency_patient,
        organization=organization_a,
        accessed_by=user_a,
        reason='Emergency treatment',
        justification_code='UNCONSCIOUS',
        expires_at=timezone.now() + timedelta(hours=1),
    )
    emergency_encounter = post_encounter(
        client_a,
        organization_a,
        emergency_patient,
        department_a,
    )
    assert emergency_encounter.status_code == 201, emergency_encounter.data


def test_local_patient_link_authorizes_clinical_record_creation(clinical_world):
    organization, user, department, _, _, _ = clinical_world
    patient = create_patient('Linked Clinical Patient')
    create_local_link(organization, user, patient, 'LINK-300')

    response = post_encounter(api_for(user), organization, patient, department)
    assert response.status_code == 201, response.data
    assert response.data['organization'] == organization.pk
    assert response.data['provider'] == user.pk


def test_missing_clinical_patient_access_and_rbac_are_forbidden(clinical_world):
    organization, user, department, _, _, _ = clinical_world
    patient = create_patient('Unlinked Clinical Patient')
    client = api_for(user)

    unauthorized = post_encounter(client, organization, patient, department)
    assert unauthorized.status_code == 403

    restricted = User.objects.create(
        username=f'clinical-read-only-{uuid4().hex}',
        email=f'clinical-read-only-{uuid4().hex}@example.test',
        full_name='Clinical Restricted User',
        organization=organization,
    )
    set_current_tenant_id(organization.pk)
    Membership.objects.create(
        user=restricted,
        organization=organization,
        extra_permissions={},
        is_active=True,
    )
    denied = post_encounter(api_for(restricted), organization, patient, department)
    assert denied.status_code == 403
