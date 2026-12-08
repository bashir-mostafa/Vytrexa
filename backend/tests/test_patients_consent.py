from datetime import datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, Membership, User
from core.context import set_current_tenant_id
from core.models import Organization
from patients.models import AccessRequest, Consent, MasterPatient, PatientLink

pytestmark = pytest.mark.django_db


PATIENT_PERMISSIONS = {
    'patients.view': True,
    'patients.create': True,
    'patients.manage': True,
    'patients.matches.resolve': True,
    'patients.access_requests.view': True,
    'patients.access_requests.create': True,
    'patients.access_requests.approve': True,
    'patients.consents.view': True,
    'patients.consents.manage': True,
    'patients.emergency_access.view': True,
    'patients.emergency_access': True,
}


@pytest.fixture
def world(db):
    set_current_tenant_id(None)
    suffix = uuid4().hex
    organization_a = create_organization(f'Patient Tenant A {suffix}', 'hospital')
    organization_b = create_organization(f'Patient Tenant B {suffix}', 'clinic')
    user_a = User.objects.create(
        username=f'patient-a-{suffix}',
        email=f'patient-a-{suffix}@example.test',
        full_name='Patient Tenant A User',
        organization=organization_a,
    )
    user_b = User.objects.create(
        username=f'patient-b-{suffix}',
        email=f'patient-b-{suffix}@example.test',
        full_name='Patient Tenant B User',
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
            extra_permissions=PATIENT_PERMISSIONS,
            is_active=True,
        )
    set_current_tenant_id(None)
    yield organization_a, user_a, organization_b, user_b
    set_current_tenant_id(None)


def create_organization(name, org_type):
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO organization
                (name, org_type, enabled_modules, is_active, deleted_at, created_at, updated_at)
            VALUES (%s, %s, '{"patients": true}'::jsonb, true, NULL, NOW(), NOW())
            """,
            [name, org_type],
        )
        cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
        organization_id = cursor.fetchone()[0]
    return Organization(id=organization_id, name=name, org_type=org_type)


def api_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def tenant_headers(organization):
    return {'HTTP_X_TENANT_ID': str(organization.pk)}


def register_patient(client, organization, name, dob='1980-04-03', **fields):
    data = {
        'full_name': name,
        'date_of_birth': dob,
        'gender': 'female',
        **fields,
    }
    return client.post(
        '/api/patients/master-patients/',
        data,
        format='json',
        **tenant_headers(organization),
    )


def test_master_patient_search_and_match_resolution(world):
    organization, user, _, _ = world
    client = api_for(user)

    first = register_patient(
        client,
        organization,
        'Alicia Example',
        phone='+1 555 100 2000',
    )
    assert first.status_code == 201
    second = register_patient(
        client,
        organization,
        'Alice Example',
        phone='+1 555 100 2000',
    )
    assert second.status_code == 201

    search = client.get(
        '/api/patients/master-patients/?search=Alicia',
        **tenant_headers(organization),
    )
    assert search.status_code == 200
    assert len(search.data) == 1
    assert search.data[0]['id'] == first.data['id']

    candidates = client.get(
        '/api/patients/match-candidates/',
        **tenant_headers(organization),
    )
    assert candidates.status_code == 200
    assert len(candidates.data) == 1
    candidate_id = candidates.data[0]['id']
    assert 'date_of_birth' in candidates.data[0]['match_reasons']
    assert Decimal(candidates.data[0]['similarity_score']) > Decimal('0.8')

    confirmed = client.post(
        f'/api/patients/match-candidates/{candidate_id}/confirm/',
        {},
        format='json',
        **tenant_headers(organization),
    )
    assert confirmed.status_code == 200
    assert confirmed.data['status'] == 'confirmed'
    merged_patient = MasterPatient.objects.get(pk=second.data['id'])
    assert merged_patient.merged_into_id == first.data['id']

    third = register_patient(
        client,
        organization,
        'Alicia Example',
        phone='+1 555 100 2000',
    )
    assert third.status_code == 201
    pending = client.get(
        '/api/patients/match-candidates/',
        **tenant_headers(organization),
    )
    candidate_to_reject = next(
        item for item in pending.data if item['source_patient'] == third.data['id']
    )
    rejected = client.post(
        f"/api/patients/match-candidates/{candidate_to_reject['id']}/reject/",
        {},
        format='json',
        **tenant_headers(organization),
    )
    assert rejected.status_code == 200
    assert rejected.data['status'] == 'rejected'


def test_patient_link_and_consent_rls_isolation(world):
    organization_a, user_a, organization_b, user_b = world
    patient = MasterPatient.objects.create(
        full_name='RLS Patient',
        date_of_birth='1975-08-12',
    )
    client_a = api_for(user_a)
    created = client_a.post(
        '/api/patients/links/',
        {'patient': patient.pk, 'local_mrn': 'A-100'},
        format='json',
        **tenant_headers(organization_a),
    )
    assert created.status_code == 201
    assert created.data['organization'] == organization_a.pk
    assert created.data['patient_summary']['full_name'] == patient.full_name

    set_current_tenant_id(organization_b.pk)
    link_b = PatientLink.all_objects.create(
        patient=patient,
        organization=organization_b,
        local_mrn='B-200',
        linked_by=user_b,
    )
    consent_b = Consent.all_objects.create(
        patient=patient,
        granted_by_org=organization_b,
        granted_to_org=organization_b,
        granted_by_user=user_b,
        scope={'labs': True},
    )

    set_current_tenant_id(organization_a.pk)
    assert not PatientLink.all_objects.filter(pk=link_b.pk).exists()
    assert not Consent.all_objects.filter(pk=consent_b.pk).exists()

    with pytest.raises(DatabaseError):
        with transaction.atomic():
            PatientLink.all_objects.create(
                patient=patient,
                organization=organization_b,
                local_mrn='A-unauthorized',
                linked_by=user_a,
            )

    with pytest.raises(DatabaseError):
        with transaction.atomic():
            Consent.all_objects.create(
                patient=patient,
                granted_by_org=organization_b,
                granted_to_org=organization_b,
                granted_by_user=user_a,
                scope={'labs': True},
            )

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT relname, relrowsecurity, relforcerowsecurity
            FROM pg_class
            WHERE relname IN ('patient_link', 'access_request', 'consent', 'emergency_access')
            """
        )
        rls_state = {name: (enabled, forced) for name, enabled, forced in cursor.fetchall()}
    assert rls_state == {
        'patient_link': (True, True),
        'access_request': (True, True),
        'consent': (True, True),
        'emergency_access': (True, True),
    }
    set_current_tenant_id(None)


def test_access_request_consent_grant_verify_revoke_and_expiration(world):
    organization_a, user_a, organization_b, user_b = world
    patient = MasterPatient.objects.create(
        full_name='Consent Patient',
        date_of_birth='1990-10-11',
    )
    set_current_tenant_id(organization_a.pk)
    PatientLink.all_objects.create(
        patient=patient,
        organization=organization_a,
        local_mrn='A-300',
        linked_by=user_a,
    )
    set_current_tenant_id(None)

    client_b = api_for(user_b)
    request_response = client_b.post(
        '/api/patients/access-requests/',
        {'patient': patient.pk, 'reason': 'Continuity of care'},
        format='json',
        **tenant_headers(organization_b),
    )
    assert request_response.status_code == 201
    assert request_response.data['status'] == 'pending'

    expiry = timezone.now() + timedelta(days=2)
    client_a = api_for(user_a)
    owner_requests = client_a.get(
        '/api/patients/access-requests/',
        **tenant_headers(organization_a),
    )
    assert owner_requests.status_code == 200
    assert any(item['id'] == request_response.data['id'] for item in owner_requests.data)
    approved = client_a.post(
        f"/api/patients/access-requests/{request_response.data['id']}/approve/",
        {'scope': {'labs': True}, 'expires_at': expiry.isoformat()},
        format='json',
        **tenant_headers(organization_a),
    )
    assert approved.status_code == 200, approved.data
    assert approved.data['request']['status'] == 'approved'
    consent_id = approved.data['consent']['id']

    verified = client_b.get(
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=labs',
        **tenant_headers(organization_b),
    )
    assert verified.status_code == 200
    assert verified.data['active'] is True
    assert verified.data['consent_id'] == consent_id

    revoked = client_a.post(
        f'/api/patients/consents/{consent_id}/revoke/',
        {},
        format='json',
        **tenant_headers(organization_a),
    )
    assert revoked.status_code == 200
    assert revoked.data['status'] == 'revoked'
    verified_after_revoke = client_b.get(
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=labs',
        **tenant_headers(organization_b),
    )
    assert verified_after_revoke.status_code == 200
    assert verified_after_revoke.data['active'] is False

    set_current_tenant_id(organization_a.pk)
    expired = Consent.all_objects.create(
        patient=patient,
        granted_by_org=organization_a,
        granted_to_org=organization_b,
        granted_by_user=user_a,
        scope={'labs': True},
        expires_at=timezone.now() - timedelta(minutes=1),
    )
    assert expired.is_valid is False
    set_current_tenant_id(None)
    verified_expired = client_b.get(
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=labs',
        **tenant_headers(organization_b),
    )
    assert verified_expired.status_code == 200
    assert verified_expired.data['active'] is False
    expired.refresh_from_db()
    assert expired.status == Consent.STATUS_EXPIRED

    rejected_request = client_b.post(
        '/api/patients/access-requests/',
        {'patient': patient.pk, 'reason': 'Second opinion'},
        format='json',
        **tenant_headers(organization_b),
    )
    rejected = client_a.post(
        f"/api/patients/access-requests/{rejected_request.data['id']}/reject/",
        {},
        format='json',
        **tenant_headers(organization_a),
    )
    assert rejected.status_code == 200
    assert rejected.data['status'] == 'rejected'

    expired_request = client_b.post(
        '/api/patients/access-requests/',
        {'patient': patient.pk, 'reason': 'Expired request'},
        format='json',
        **tenant_headers(organization_b),
    )
    set_current_tenant_id(organization_b.pk)
    request_record = AccessRequest.all_objects.get(pk=expired_request.data['id'])
    request_record.expires_at = timezone.now() - timedelta(minutes=1)
    request_record.save(update_fields=['expires_at', 'updated_at'])
    set_current_tenant_id(None)
    expired_approval = client_a.post(
        f"/api/patients/access-requests/{expired_request.data['id']}/approve/",
        {'scope': {'labs': True}},
        format='json',
        **tenant_headers(organization_a),
    )
    assert expired_approval.status_code == 409
    assert expired_approval.data['status'] == 'expired'


def test_emergency_access_is_time_limited_and_audited_immutably(world):
    organization, user, _, _ = world
    patient = MasterPatient.objects.create(
        full_name='Emergency Patient',
        date_of_birth='1965-02-14',
    )
    client = api_for(user)

    response = client.post(
        '/api/patients/emergency-access/',
        {
            'patient': patient.pk,
            'reason': 'Unconscious patient requiring urgent treatment',
            'justification_code': 'UNRESPONSIVE',
        },
        format='json',
        **tenant_headers(organization),
    )
    assert response.status_code == 201
    expires_at = datetime.fromisoformat(response.data['expires_at'])
    remaining = expires_at - timezone.now()
    assert timedelta(hours=3, minutes=59) < remaining <= timedelta(hours=4)

    audit = AuditLog.objects.get(
        action='BTG',
        resource='emergency_access',
        resource_id=str(response.data['id']),
    )
    with pytest.raises(PermissionError, match='append-only'):
        audit.save()
    with pytest.raises(PermissionError, match='append-only'):
        audit.delete()


def test_patient_endpoints_enforce_rbac(world):
    organization, _, _, _ = world
    user = User.objects.create(
        username=f'no-patient-permission-{uuid4().hex}',
        email=f'no-patient-permission-{uuid4().hex}@example.test',
        full_name='Restricted User',
        organization=organization,
    )
    set_current_tenant_id(organization.pk)
    Membership.objects.create(
        user=user,
        organization=organization,
        extra_permissions={},
        is_active=True,
    )
    set_current_tenant_id(None)

    response = api_for(user).get(
        '/api/patients/master-patients/',
        **tenant_headers(organization),
    )
    assert response.status_code == 403
