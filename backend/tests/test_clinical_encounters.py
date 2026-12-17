from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
from datetime import timedelta
from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import AuditLog, Membership, User
from core.context import set_current_tenant_id, set_current_user_id
from core.models import Department, Organization
from clinical.models import ClinicalOrder, Diagnosis, Encounter, Prescription
from operations.models import Appointment
from patients.models import (
    AccessRequest, Consent, EmergencyAccess, MasterPatient, PatientAccessEvent, PatientAccessNotification, PatientLink,
)

pytestmark = pytest.mark.django_db


CLINICAL_PERMISSIONS = {
    'clinical.view': True,
    'clinical.create': True,
    'clinical.update': True,
}


def create_organization(name, org_type):
    suffix = uuid4().hex
    admin = User.objects.create(
        username=f'fixture-{suffix}', email=f'{suffix}@example.test',
        full_name='Fixture administrator', is_ministry_staff=True, is_superuser=True,
    )
    set_current_user_id(admin.pk)
    try:
        return Organization.objects.create(name=name, org_type=org_type, enabled_modules={'clinical': True, 'operations': True})
    finally:
        set_current_user_id(None)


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
    department_a = create_fixture_department(
        organization=organization_a,
        name='General Medicine A',
        code=f'GM-A-{suffix[:8]}',
    )
    set_current_tenant_id(organization_b.pk)
    department_b = create_fixture_department(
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


def test_appointment_encounter_lifecycle(clinical_world):
    org, user, department, other_org, other_user, _ = clinical_world
    set_current_tenant_id(org.pk)
    Membership.objects.filter(user=user, organization=org).update(extra_permissions={
        **CLINICAL_PERMISSIONS,
        'operations.appointments.view': True,
        'operations.appointments.manage': True,
    })
    patient = create_patient()
    create_local_link(org, user, patient, f'APPT-{uuid4().hex}')
    appointment = Appointment.all_objects.create(
        organization=org, department=department, patient=patient, appointment_date=timezone.now(),
    )
    client = api_for(user)
    headers = tenant_headers(org)
    start_url = '/api/clinical/encounters/from-appointment/'
    transition_url = f'/api/operations/appointments/{appointment.pk}/transition/'
    assert client.post(start_url, {'appointment': appointment.pk}, format='json', **headers).status_code == 400
    assert client.post(transition_url, {'status': 'checked_in'}, format='json', **headers).status_code == 200
    started = client.post(start_url, {'appointment': appointment.pk}, format='json', **headers)
    assert started.status_code == 201, started.data
    encounter_id = started.data['id']
    assert started.data['appointment'] == appointment.pk
    assert started.data['provider'] == user.pk
    repeated = client.post(start_url, {'appointment': appointment.pk}, format='json', **headers)
    assert repeated.status_code == 200 and repeated.data['id'] == encounter_id
    queue = client.get('/api/operations/appointments/queue/', **headers)
    assert queue.status_code == 200, queue.data
    row = next(item for item in queue.data['results'] if item['id'] == appointment.pk)
    assert row['encounter_id'] == encounter_id
    assert client.post(transition_url, {'status': 'completed'}, format='json', **headers).status_code == 400
    assert client.delete(f'/api/clinical/encounters/{encounter_id}/', **headers).status_code == 400
    completed = client.patch(f'/api/clinical/encounters/{encounter_id}/', {
        'status': 'completed', 'clinical_notes': 'Visit documented',
    }, format='json', **headers)
    assert completed.status_code == 200, completed.data
    assert completed.data['ended_at']
    set_current_tenant_id(org.pk)
    appointment.refresh_from_db()
    assert appointment.status == 'completed' and appointment.completed_at
    assert api_for(other_user).post(
        start_url, {'appointment': appointment.pk}, format='json', **tenant_headers(other_org),
    ).status_code in (403, 404)
    set_current_tenant_id(org.pk)
    second = Appointment.all_objects.create(
        organization=org, department=department, patient=patient, appointment_date=timezone.now(),
    )
    assert client.post(f'/api/operations/appointments/{second.pk}/transition/', {
        'status': 'checked_in',
    }, format='json', **headers).status_code == 200
    started = client.post(start_url, {'appointment': second.pk}, format='json', **headers)
    assert started.status_code == 201, started.data
    cancelled = client.patch(f"/api/clinical/encounters/{started.data['id']}/", {
        'status': 'cancelled',
    }, format='json', **headers)
    assert cancelled.status_code == 200, cancelled.data
    set_current_tenant_id(org.pk)
    second.refresh_from_db()
    assert second.status == 'cancelled' and second.cancelled_at


def test_patient_access_history_is_scoped_and_records_emergency(clinical_world):
    org_a, user_a, department, org_b, user_b, _ = clinical_world
    suffix = uuid4().hex
    citizen = User.objects.create_user(email=f'{suffix}@example.test', username=f'portal-{suffix}', full_name='Patient')
    stranger = User.objects.create_user(email=f'other-{suffix}@example.test', username=f'other-{suffix}', full_name='Other')
    patient = MasterPatient.objects.create(full_name='Portal Patient', date_of_birth='1990-01-01', portal_user=citizen)
    patient.blood_type = 'A+'
    patient.allergies = ['Example allergy']
    patient.save(update_fields=['blood_type', 'allergies'])
    MasterPatient.objects.create(full_name='Other Patient', date_of_birth='1991-01-01', portal_user=stranger)
    create_local_link(org_a, user_a, patient, f'PORTAL-{suffix}')
    client_a = api_for(user_a)
    # Identity lookup does not expose clinical profile fields to an unlinked facility.
    # The clinical fixture grants clinical permissions only, so use the serializer directly.
    from patients.serializers import MasterPatientSerializer
    from types import SimpleNamespace
    set_current_tenant_id(org_b.pk)
    unlinked = MasterPatientSerializer(patient, context={'request': SimpleNamespace(method='GET', user=user_b)}).data
    assert unlinked['blood_type'] == '' and unlinked['allergies'] == []
    set_current_tenant_id(org_a.pk)
    linked = MasterPatientSerializer(patient, context={'request': SimpleNamespace(method='GET', user=user_a)}).data
    assert linked['blood_type'] == 'A+' and linked['allergies'] == ['Example allergy']
    created = post_encounter(client_a, org_a, patient, department)
    assert created.status_code == 201, created.data
    encounter_id = created.data['id']
    assert client_a.get(f'/api/clinical/encounters/{encounter_id}/', **tenant_headers(org_a)).status_code == 200
    assert client_a.get('/api/clinical/encounters/', **tenant_headers(org_a)).status_code == 200
    set_current_tenant_id(org_b.pk)
    EmergencyAccess.all_objects.create(
        patient=patient, organization=org_b, accessed_by=user_b, reason='Urgent care',
        justification_code='urgent', expires_at=timezone.now() + timedelta(hours=1),
    )
    emergency_read = api_for(user_b).get(f'/api/clinical/encounters/{encounter_id}/', **tenant_headers(org_b))
    assert emergency_read.status_code == 200, emergency_read.data
    set_current_tenant_id(org_b.pk)
    access_request = AccessRequest.all_objects.create(
        patient=patient, requesting_org=org_b, requested_by=user_b, reason='Follow-up care',
        requested_scope={'encounters': True}, status='approved',
    )
    set_current_tenant_id(org_a.pk)
    Consent.all_objects.create(
        patient=patient, granted_by_org=org_a, granted_to_org=org_b, granted_by_user=user_a,
        scope={'encounters': True}, access_request=access_request,
    )
    consent_read = api_for(user_b).get(f'/api/clinical/encounters/{encounter_id}/', **tenant_headers(org_b))
    assert consent_read.status_code == 200, consent_read.data
    set_current_tenant_id(None)

    def portal(user):
        client = APIClient()
        token = AccessToken.for_user(user)
        token['org_id'] = None
        client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
        return client

    history = portal(citizen).get('/api/patients/portal/access-history/')
    assert history.status_code == 200, history.data
    events = history.data['results']
    assert len(events) == 4
    assert events[0]['organization'] == org_b.name
    assert events[0]['basis'] == 'consent'
    assert events[0]['reason'] == 'Follow-up care'
    assert events[1]['basis'] == 'emergency'
    assert events[1]['reason'] == 'Urgent care'
    assert all(event['resource'] == 'encounter' for event in events)
    assert portal(stranger).get('/api/patients/portal/access-history/').data['count'] == 0
    notices_url = '/api/patients/portal/notifications/'
    patient_client = portal(citizen)
    notices = patient_client.get(notices_url)
    assert notices.status_code == 200, notices.data
    assert notices.data['count'] == 2
    assert notices.data['unread_count'] == 2
    assert {item['organization'] for item in notices.data['results']} == {org_a.name, org_b.name}
    notice_id = notices.data['results'][0]['id']
    assert portal(stranger).get(notices_url).data['count'] == 0
    assert portal(stranger).post(f'{notices_url}{notice_id}/read/', {}, format='json').status_code == 404
    assert patient_client.post(f'{notices_url}{notice_id}/read/', {}, format='json').data['updated'] == 1
    assert patient_client.post(f'{notices_url}{notice_id}/read/', {}, format='json').data['updated'] == 0
    assert patient_client.get(notices_url, {'summary': 1}).data['unread_count'] == 1
    assert patient_client.post(f'{notices_url}read-all/', {}, format='json').data['updated'] == 1
    assert patient_client.get(notices_url, {'summary': 1}).data['unread_count'] == 0
    assert api_for(user_a).get('/api/patients/portal/access-history/', **tenant_headers(org_a)).status_code == 403
    set_current_tenant_id(org_b.pk)
    with connection.cursor() as cursor:
        cursor.execute('UPDATE patient_access_event SET reason = %s WHERE id = %s', ['changed', events[0]['id']])
        assert cursor.rowcount == 0
    set_current_tenant_id(None)


def test_existing_clinical_access_does_not_send_new_facility_notice(clinical_world):
    org, user, department, _, _, _ = clinical_world
    patient = create_patient()
    create_local_link(org, user, patient, f'OLD-{uuid4().hex}')
    PatientAccessEvent.objects.create(
        patient=patient, organization=org, organization_name=org.name, actor=user,
        resource='encounter', operation='retrieve', access_basis='local',
    )
    client = api_for(user)
    created = post_encounter(client, org, patient, department)
    assert created.status_code == 201
    assert client.get(f"/api/clinical/encounters/{created.data['id']}/", **tenant_headers(org)).status_code == 200
    set_current_tenant_id(org.pk)
    assert not PatientAccessNotification.objects.filter(patient=patient, organization=org).exists()
    set_current_tenant_id(None)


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
            'quantity_prescribed': 30,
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
