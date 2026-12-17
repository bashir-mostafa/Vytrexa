from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import AuditLog, Membership, User
from core.context import set_current_tenant_id, set_current_user_id
from core.models import Organization
from patients.models import AccessRequest, Consent, EmergencyAccess, MasterPatient, PatientAccessEvent, PatientLink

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
    suffix = uuid4().hex
    ministry = User.objects.create(
        username=f'fixture-{suffix}', email=f'{suffix}@example.test',
        full_name='Fixture administrator', is_ministry_staff=True, is_superuser=True,
    )
    set_current_user_id(ministry.pk)
    try:
        return Organization.objects.create(name=name, org_type=org_type, enabled_modules={'patients': True})
    finally:
        set_current_user_id(None)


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
        {'patient': patient.pk, 'reason': 'Continuity of care', 'requested_scope': {'lab_results': True}},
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
        {'scope': {'lab_results': True}, 'expires_at': expiry.isoformat(), 'authorization_reference': 'recorded-test-consent'},
        format='json',
        **tenant_headers(organization_a),
    )
    assert approved.status_code == 200, approved.data
    assert approved.data['request']['status'] == 'approved'
    consent_id = approved.data['consent']['id']

    verified = client_b.get(
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=lab_results',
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
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=lab_results',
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
        scope={'lab_results': True},
        expires_at=timezone.now() - timedelta(minutes=1),
    )
    assert expired.is_valid is False
    set_current_tenant_id(None)
    verified_expired = client_b.get(
        f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=lab_results',
        **tenant_headers(organization_b),
    )
    assert verified_expired.status_code == 200
    assert verified_expired.data['active'] is False
    expired.refresh_from_db()
    assert expired.status == Consent.STATUS_EXPIRED

    rejected_request = client_b.post(
        '/api/patients/access-requests/',
        {'patient': patient.pk, 'reason': 'Second opinion', 'requested_scope': {'lab_results': True}},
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
        {'patient': patient.pk, 'reason': 'Expired request', 'requested_scope': {'lab_results': True}},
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


def test_patient_portal_decides_only_own_scoped_requests(world):
    org_a, user_a, org_b, user_b = world
    suffix = uuid4().hex
    citizen = User.objects.create_user(
        email=f'{suffix}@example.test', username=f'citizen-{suffix}', full_name='Portal Patient',
    )
    other = User.objects.create_user(
        email=f'other-{suffix}@example.test', username=f'other-{suffix}', full_name='Other Patient',
    )
    patient = MasterPatient.objects.create(
        full_name='Portal Patient', date_of_birth='1990-01-01', portal_user=citizen,
    )
    MasterPatient.objects.create(full_name='Other Patient', date_of_birth='1991-01-01', portal_user=other)
    set_current_tenant_id(org_a.pk)
    PatientLink.all_objects.create(patient=patient, organization=org_a, local_mrn=f'A-{suffix}', is_primary=True)
    set_current_tenant_id(None)
    staff = api_for(user_b)
    created = staff.post('/api/patients/access-requests/', {
        'patient': patient.pk, 'reason': 'Care continuity',
        'requested_scope': {'encounters': True, 'lab_results': True},
        'requested_expires_at': (timezone.now() + timedelta(days=2)).isoformat(),
    }, format='json', **tenant_headers(org_b))
    assert created.status_code == 201, created.data
    request_id = created.data['id']
    blocked = api_for(user_a).post(f'/api/patients/access-requests/{request_id}/approve/', {
        'scope': {'encounters': True}, 'authorization_reference': 'test',
    }, format='json', **tenant_headers(org_a))
    assert blocked.status_code == 403

    def portal_client(user):
        client = APIClient()
        token = AccessToken.for_user(user)
        token['org_id'] = None
        client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
        return client

    portal, stranger = portal_client(citizen), portal_client(other)
    listing = portal.get('/api/patients/portal/')
    assert listing.status_code == 200, listing.data
    assert [item['id'] for item in listing.data['requests']] == [request_id]
    assert listing.data['requests'][0]['organization'] == org_b.name
    assert stranger.get('/api/patients/portal/').data['requests'] == []
    decision_url = f'/api/patients/portal/requests/{request_id}/decision/'
    assert stranger.post(decision_url, {'decision': 'approve'}, format='json').status_code == 404
    invalid = portal.post(decision_url, {'decision': 'approve', 'scope': {'prescriptions': True}}, format='json')
    assert invalid.status_code == 400
    approved = portal.post(decision_url, {'decision': 'approve', 'scope': {'lab_results': True}}, format='json')
    assert approved.status_code == 200, approved.data
    assert portal.post(decision_url, {'decision': 'approve'}, format='json').status_code == 409
    listing = portal.get('/api/patients/portal/')
    consent_id = listing.data['consents'][0]['id']
    assert listing.data['consents'][0]['scope'] == {'lab_results': True}
    verified = staff.get(f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=lab_results', **tenant_headers(org_b))
    assert verified.data['active'] is True
    assert stranger.post(f'/api/patients/portal/consents/{consent_id}/revoke/', {}, format='json').status_code == 404
    revoked = portal.post(f'/api/patients/portal/consents/{consent_id}/revoke/', {}, format='json')
    assert revoked.status_code == 200, revoked.data
    verified = staff.get(f'/api/patients/consents/verify/?patient_id={patient.pk}&scope=lab_results', **tenant_headers(org_b))
    assert verified.data['active'] is False


def test_facility_privacy_sections_are_scoped_and_permission_checked(world):
    org_a, user_a, org_b, user_b = world
    patient_a = MasterPatient.objects.create(full_name='Local Patient', date_of_birth='1990-01-01')
    patient_b = MasterPatient.objects.create(full_name='Other Facility Patient', date_of_birth='1991-01-01')
    set_current_tenant_id(org_a.pk)
    PatientLink.all_objects.create(patient=patient_a, organization=org_a, local_mrn='A-privacy')
    emergency = EmergencyAccess.all_objects.create(
        patient=patient_a, organization=org_a, accessed_by=user_a, reason='Urgent care',
        justification_code='urgent', expires_at=timezone.now() + timedelta(hours=1),
    )
    PatientAccessEvent.objects.create(
        patient=patient_a, organization=org_a, organization_name=org_a.name, actor=user_a,
        resource='encounter', operation='retrieve', access_basis='local',
    )
    set_current_tenant_id(org_b.pk)
    PatientLink.all_objects.create(patient=patient_b, organization=org_b, local_mrn='B-privacy')
    incoming = AccessRequest.all_objects.create(
        patient=patient_a, requesting_org=org_b, requested_by=user_b, reason='Follow-up',
        requested_scope={'encounters': True},
    )
    Consent.all_objects.create(
        patient=patient_b, granted_by_org=org_b, granted_to_org=org_b, granted_by_user=user_b,
        scope={'encounters': True},
    )
    set_current_tenant_id(org_a.pk)
    shared = Consent.all_objects.create(
        patient=patient_a, granted_by_org=org_a, granted_to_org=org_b, granted_by_user=user_a,
        scope={'encounters': True}, access_request=incoming,
    )
    set_current_tenant_id(None)
    client = api_for(user_a)
    url = '/api/patients/facility-privacy/'
    metadata = client.get(url, **tenant_headers(org_a))
    assert metadata.status_code == 200
    assert 'access' not in metadata.data['sections']
    assert client.get(url, {'section': 'access'}, **tenant_headers(org_a)).status_code == 403
    requests = client.get(url, {'section': 'requests', 'status': 'pending'}, **tenant_headers(org_a))
    assert requests.status_code == 200
    assert any(row['id'] == incoming.pk and row['can_review_here'] for row in requests.data['results'])
    consents = client.get(url, {'section': 'consents'}, **tenant_headers(org_a))
    assert consents.status_code == 200
    assert all(row['patient_id'] != patient_b.pk for row in consents.data['results'])
    assert any(row['id'] == shared.pk and row['can_revoke'] for row in consents.data['results'])
    assert api_for(user_b).post(
        f'/api/patients/consents/{shared.pk}/revoke/', {'reason': 'test'},
        format='json', **tenant_headers(org_b),
    ).status_code == 403
    assert client.post(
        f'/api/patients/consents/{shared.pk}/revoke/', {'reason': 'Authorization ended'},
        format='json', **tenant_headers(org_a),
    ).status_code == 200
    emergencies = client.get(url, {'section': 'emergency', 'status': 'active'}, **tenant_headers(org_a))
    assert emergencies.status_code == 200
    assert any(row['id'] == emergency.pk and row['can_revoke'] for row in emergencies.data['results'])
    revoked = client.post(
        f'/api/patients/emergency-access/{emergency.pk}/revoke/', {'reason': 'Care completed'},
        format='json', **tenant_headers(org_a),
    )
    assert revoked.status_code == 200
    assert AuditLog.objects.filter(resource='emergency_access', resource_id=str(emergency.pk), metadata__reason='Care completed').exists()
    set_current_tenant_id(org_a.pk)
    Membership.objects.filter(user=user_a, organization=org_a).update(extra_permissions={**PATIENT_PERMISSIONS, 'audit.view': True})
    set_current_tenant_id(None)
    access = client.get(url, {'section': 'access'}, **tenant_headers(org_a))
    assert access.status_code == 200
    assert all(row['patient_id'] == patient_a.pk for row in access.data['results'])


def test_link_existing_professional_to_patient_portal(world):
    _, professional, _, _ = world
    professional.national_id = f'ID-{uuid4().hex}'
    professional.save(update_fields=['national_id'])
    patient = MasterPatient.objects.create(
        full_name=professional.full_name, date_of_birth='1985-01-01', vytrexa_uid=professional.national_id,
    )
    suffix = uuid4().hex
    admin = User.objects.create_superuser(
        email=f'{suffix}@example.test', username=f'admin-{suffix}', full_name='Test Admin',
    )
    token = AccessToken.for_user(admin)
    token['org_id'] = None
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
    url = f'/api/patients/national-registry/{patient.pk}/account/link/'
    assert client.post(url, {'email': admin.email}, format='json').status_code == 400
    linked = client.post(url, {'email': professional.email}, format='json')
    assert linked.status_code == 200, linked.data
    patient.refresh_from_db()
    assert patient.portal_user_id == professional.pk
    assert client.post(url, {'email': professional.email}, format='json').status_code == 400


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
