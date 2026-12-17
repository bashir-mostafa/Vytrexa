from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
from datetime import timedelta
from uuid import uuid4

import pytest
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import AuditLog, Membership, User
from clinical.models import ClinicalOrder, Encounter, Prescription
from core.context import set_current_tenant_id
from core.models import Department, Organization
from diagnostics.models import LabResult, LabResultRevision
from patients.models import Consent, MasterPatient, PatientLink
from pharmacy.models import MedicationDispense
from operations.models import MedicationStock

pytestmark = pytest.mark.django_db


FULFILLMENT_PERMISSIONS = {
    'clinical.view': True,
    'clinical.create': True,
    'clinical.update': True,
    'lab.view': True,
    'lab.create': True,
    'lab.verify': True,
    'pharmacy.view': True,
    'pharmacy.dispense': True,
}


def create_organization(name, org_type):
    with connection.cursor() as cursor:
        execute_as_fixture_admin(cursor,
            """
            INSERT INTO organization
                (name, org_type, enabled_modules, is_active, deleted_at, created_at, updated_at)
            VALUES (%s, %s, '{"clinical": true, "diagnostics": true, "pharmacy": true}'::jsonb, true, NULL, NOW(), NOW())
            """,
            [name, org_type],
        )
        cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
        organization_id = cursor.fetchone()[0]
    return Organization(id=organization_id, name=name, org_type=org_type)


@pytest.fixture
def fulfillment_world(db):
    set_current_tenant_id(None)
    suffix = uuid4().hex
    lab_org = create_organization(f'Fulfillment Lab {suffix}', 'lab')
    clinic_org = create_organization(f'Fulfillment Clinic {suffix}', 'clinic')
    lab_user = User.objects.create(
        username=f'fulfillment-lab-{suffix}',
        email=f'fulfillment-lab-{suffix}@example.test',
        full_name='Lab and Pharmacy Provider',
        organization=lab_org,
    )
    clinic_user = User.objects.create(
        username=f'fulfillment-clinic-{suffix}',
        email=f'fulfillment-clinic-{suffix}@example.test',
        full_name='Clinic Provider',
        organization=clinic_org,
    )
    for organization, user in ((lab_org, lab_user), (clinic_org, clinic_user)):
        set_current_tenant_id(organization.pk)
        Membership.objects.create(
            user=user,
            organization=organization,
            extra_permissions=FULFILLMENT_PERMISSIONS,
            is_active=True,
        )
    set_current_tenant_id(lab_org.pk)
    lab_department = create_fixture_department(
        organization=lab_org,
        name='Diagnostics',
        code=f'LAB-{suffix[:8]}',
    )
    set_current_tenant_id(clinic_org.pk)
    clinic_department = create_fixture_department(
        organization=clinic_org,
        name='Primary Care',
        code=f'PC-{suffix[:8]}',
    )
    set_current_tenant_id(None)
    yield lab_org, lab_user, lab_department, clinic_org, clinic_user, clinic_department
    set_current_tenant_id(None)


def api_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def token_api_for(user, organization):
    token = AccessToken.for_user(user)
    token['org_id'] = organization.pk
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
    return client


def tenant_headers(organization):
    return {'HTTP_X_TENANT_ID': str(organization.pk)}


def create_patient():
    return MasterPatient.objects.create(
        full_name=f'Fulfillment Patient {uuid4().hex[:8]}',
        date_of_birth='1979-07-14',
    )


def create_local_link(organization, user, patient, mrn):
    set_current_tenant_id(organization.pk)
    return PatientLink.all_objects.create(
        patient=patient,
        organization=organization,
        local_mrn=mrn,
        linked_by=user,
    )


def create_order_and_prescription(organization, user, department, patient, suffix):
    set_current_tenant_id(organization.pk)
    encounter = Encounter.all_objects.create(
        organization=organization,
        department=department,
        patient=patient,
        provider=user,
        encounter_type='outpatient',
        status='completed',
    )
    order = ClinicalOrder.all_objects.create(
        organization=organization,
        encounter=encounter,
        patient=patient,
        ordered_by=user,
        order_type='lab',
        loinc_code='2345-7',
        test_name='Glucose',
        status='pending',
    )
    prescription = Prescription.all_objects.create(
        organization=organization,
        encounter=encounter,
        patient=patient,
        prescribed_by=user,
        medication_name=f'Medicine {suffix}',
        dosage='10 mg',
        frequency='daily',
        duration_days=5,
        quantity_prescribed=30,
    )
    return encounter, order, prescription


def create_stock(organization, prescription):
    set_current_tenant_id(organization.pk)
    return MedicationStock.all_objects.create(
        organization=organization, medication_name=prescription.medication_name,
        batch_number='BATCH-123', quantity_available=100, unit_price='1.00',
        expiry_date=timezone.localdate() + timedelta(days=30),
    )


def submit_lab_result(client, organization, order, result_value='98', **fields):
    return client.post(
        '/api/diagnostics/results/',
        {
            'clinical_order': order.pk,
            'result_value': result_value,
            'unit': 'mg/dL',
            'reference_range': '70-100',
            **fields,
        },
        format='json',
        **tenant_headers(organization),
    )


def create_dispense(client, organization, prescription, quantity=30, **fields):
    return client.post(
        '/api/pharmacy/dispenses/',
        {
            'prescription': prescription.pk,
            'quantity_dispensed': quantity,
            'batch_number': 'BATCH-123',
            **fields,
        },
        format='json',
        **tenant_headers(organization),
    )


def test_lab_result_submission_verification_and_order_completion(fulfillment_world):
    lab_org, lab_user, lab_department, _, _, _ = fulfillment_world
    patient = create_patient()
    create_local_link(lab_org, lab_user, patient, 'LAB-LOCAL-100')
    _, order, _ = create_order_and_prescription(
        lab_org, lab_user, lab_department, patient, 'local'
    )
    client = api_for(lab_user)

    result = submit_lab_result(
        client,
        lab_org,
        order,
        result_value='180',
        is_abnormal=True,
        is_critical=True,
        interpretation='Critical elevated result',
    )
    assert result.status_code == 201, result.data
    assert result.data['loinc_code'] == '2345-7'
    assert result.data['status'] == 'preliminary'
    assert result.data['is_abnormal'] is True
    assert result.data['is_critical'] is True
    assert ClinicalOrder.all_objects.get(pk=order.pk).status == 'in_progress'

    verified = client.post(
        f"/api/diagnostics/results/{result.data['id']}/verify/",
        {},
        format='json',
        **tenant_headers(lab_org),
    )
    assert verified.status_code == 200, verified.data
    assert verified.data['status'] == 'final'
    assert verified.data['verified_by'] == lab_user.pk
    assert ClinicalOrder.all_objects.get(pk=order.pk).status == 'completed'
    amend_url = f"/api/diagnostics/results/{result.data['id']}/amend/"
    assert client.post(amend_url, {'result_value': '175'}, format='json', **tenant_headers(lab_org)).status_code == 400
    amended = client.post(amend_url, {
        'result_value': '175', 'reason': 'Corrected transcription',
    }, format='json', **tenant_headers(lab_org))
    assert amended.status_code == 200 and amended.data['status'] == 'amended'
    revision = LabResultRevision.all_objects.get(result_id=result.data['id'])
    assert revision.previous_values['result_value'] == '180'
    history = client.get(f"/api/diagnostics/results/{result.data['id']}/history/", **tenant_headers(lab_org))
    assert history.status_code == 200 and history.data[0]['reason'] == 'Corrected transcription'
    assert AuditLog.objects.filter(
        organization_id=lab_org.pk,
        resource='lab_result',
        resource_id=str(result.data['id']),
        action='CREATE',
    ).exists()
    assert AuditLog.objects.filter(
        organization_id=lab_org.pk,
        resource='lab_result',
        resource_id=str(result.data['id']),
        action='UPDATE',
    ).exists()
    other_order = ClinicalOrder.all_objects.create(
        organization=lab_org,
        encounter_id=order.encounter_id,
        patient=patient,
        ordered_by=lab_user,
        order_type='lab',
        loinc_code='718-7',
        test_name='Hemoglobin',
    )
    reassignment = client.post(
        f"/api/diagnostics/results/{result.data['id']}/amend/",
        {'clinical_order': other_order.pk},
        format='json',
        **tenant_headers(lab_org),
    )
    assert reassignment.status_code == 400
    assert LabResult.all_objects.get(pk=result.data['id']).clinical_order_id == order.pk


def test_preliminary_lab_results_can_be_edited_and_soft_deleted(fulfillment_world):
    lab_org, lab_user, lab_department, _, _, _ = fulfillment_world
    patient = create_patient()
    create_local_link(lab_org, lab_user, patient, 'LAB-LOCAL-EDIT')
    _, order, _ = create_order_and_prescription(
        lab_org, lab_user, lab_department, patient, 'preliminary-edit'
    )
    client = api_for(lab_user)
    created = submit_lab_result(client, lab_org, order, result_value='100')
    assert created.status_code == 201, created.data

    updated = client.patch(
        f"/api/diagnostics/results/{created.data['id']}/",
        {'result_value': '102', 'interpretation': 'Reviewed before verification'},
        format='json',
        **tenant_headers(lab_org),
    )
    assert updated.status_code == 200, updated.data
    assert updated.data['result_value'] == '102'
    assert updated.data['status'] == 'preliminary'
    assert AuditLog.objects.filter(
        organization_id=lab_org.pk,
        resource='lab_result',
        resource_id=str(created.data['id']),
        action='UPDATE',
    ).exists()

    removed = client.delete(
        f"/api/diagnostics/results/{created.data['id']}/",
        **tenant_headers(lab_org),
    )
    assert removed.status_code == 204
    result = LabResult.all_objects.get(pk=created.data['id'])
    assert result.deleted_at is not None
    assert ClinicalOrder.all_objects.get(pk=order.pk).status == 'pending'

    final_candidate = submit_lab_result(client, lab_org, order, result_value='99')
    assert final_candidate.status_code == 201, final_candidate.data
    verified = client.post(
        f"/api/diagnostics/results/{final_candidate.data['id']}/verify/",
        {},
        format='json',
        **tenant_headers(lab_org),
    )
    assert verified.status_code == 200, verified.data
    rejected_update = client.patch(
        f"/api/diagnostics/results/{final_candidate.data['id']}/",
        {'result_value': '101'},
        format='json',
        **tenant_headers(lab_org),
    )
    rejected_delete = client.delete(
        f"/api/diagnostics/results/{final_candidate.data['id']}/",
        **tenant_headers(lab_org),
    )
    assert rejected_update.status_code == 400
    assert rejected_delete.status_code == 400


def test_cross_tenant_consent_fulfillment_and_dispensing_rules(fulfillment_world):
    lab_org, lab_user, _, clinic_org, clinic_user, clinic_department = fulfillment_world
    patient = create_patient()
    create_local_link(clinic_org, clinic_user, patient, 'CLINIC-201')
    encounter, order, prescription = create_order_and_prescription(
        clinic_org,
        clinic_user,
        clinic_department,
        patient,
        'cross',
    )
    lab_client = api_for(lab_user)
    pharmacy_client = api_for(lab_user)

    denied_result = submit_lab_result(lab_client, lab_org, order)
    assert denied_result.status_code == 403
    denied_dispense = create_dispense(pharmacy_client, lab_org, prescription)
    assert denied_dispense.status_code == 403

    set_current_tenant_id(clinic_org.pk)
    Consent.all_objects.create(
        patient=patient,
        granted_by_org=clinic_org,
        granted_to_org=lab_org,
        granted_by_user=clinic_user,
        scope={
            'lab_results': True,
            'prescriptions': True,
        },
        expires_at=timezone.now() + timedelta(hours=4),
    )
    set_current_tenant_id(lab_org.pk)
    assert submit_lab_result(lab_client, lab_org, order).status_code == 403
    set_current_tenant_id(clinic_org.pk)
    doctor = token_api_for(clinic_user, clinic_org)
    options = doctor.get('/api/clinical/orders/lab-options/', {'search': lab_org.name})
    assert options.status_code == 200 and lab_org.pk in [item['id'] for item in options.data]
    routed = doctor.post(f'/api/clinical/orders/{order.pk}/route-lab/', {'organization': lab_org.pk}, format='json')
    assert routed.status_code == 200, routed.data
    pharmacy_options = doctor.get('/api/clinical/prescriptions/pharmacy-options/', {'search': lab_org.name})
    assert pharmacy_options.status_code == 200 and lab_org.pk in [item['id'] for item in pharmacy_options.data]
    routed_rx = doctor.post(f'/api/clinical/prescriptions/{prescription.pk}/route-pharmacy/',
                            {'organization': lab_org.pk}, format='json')
    assert routed_rx.status_code == 200, routed_rx.data
    set_current_tenant_id(lab_org.pk)
    worklist = lab_client.get('/api/diagnostics/results/worklist/', **tenant_headers(lab_org))
    assert worklist.status_code == 200 and order.pk in [item['id'] for item in worklist.data['results']]

    cross_result = submit_lab_result(
        lab_client,
        lab_org,
        order,
        result_value='92',
        is_abnormal=False,
        is_critical=False,
    )
    assert cross_result.status_code == 201, cross_result.data
    assert doctor.get(f'/api/clinical/orders/{order.pk}/published-results/').data == []
    verified = lab_client.post(
        f"/api/diagnostics/results/{cross_result.data['id']}/verify/",
        {},
        format='json',
        **tenant_headers(lab_org),
    )
    assert verified.status_code == 200, verified.data
    published = doctor.get(f'/api/clinical/orders/{order.pk}/published-results/')
    assert published.status_code == 200 and published.data[0]['result_value'] == '92'
    set_current_tenant_id(clinic_org.pk)
    assert ClinicalOrder.all_objects.get(pk=order.pk).status == 'completed'

    set_current_tenant_id(lab_org.pk)
    assert create_dispense(pharmacy_client, lab_org, prescription).status_code == 400
    stock = create_stock(lab_org, prescription)
    worklist = pharmacy_client.get('/api/pharmacy/dispenses/worklist/', **tenant_headers(lab_org))
    assert worklist.status_code == 200 and prescription.pk in [item['id'] for item in worklist.data['results']]
    assert create_dispense(pharmacy_client, lab_org, prescription, quantity=31).status_code == 400
    dispensed = create_dispense(pharmacy_client, lab_org, prescription)
    assert dispensed.status_code == 201, dispensed.data
    assert dispensed.data['status'] == 'dispensed'
    set_current_tenant_id(clinic_org.pk)
    prescription.refresh_from_db()
    assert prescription.status == 'dispensed'

    duplicate = create_dispense(pharmacy_client, lab_org, prescription)
    assert duplicate.status_code == 400

    _, _, cancelled_prescription = create_order_and_prescription(
        clinic_org,
        clinic_user,
        clinic_department,
        patient,
        'cancelled',
    )
    cancelled_prescription.status = 'cancelled'
    cancelled_prescription.save(update_fields=['status', 'updated_at'])
    set_current_tenant_id(lab_org.pk)
    cancelled = create_dispense(pharmacy_client, lab_org, cancelled_prescription)
    assert cancelled.status_code == 403

    _, _, partial_prescription = create_order_and_prescription(
        clinic_org,
        clinic_user,
        clinic_department,
        patient,
        'partial',
    )
    routed_partial = doctor.post(f'/api/clinical/prescriptions/{partial_prescription.pk}/route-pharmacy/',
                                 {'organization': lab_org.pk}, format='json')
    assert routed_partial.status_code == 200, routed_partial.data
    create_stock(lab_org, partial_prescription)
    set_current_tenant_id(lab_org.pk)
    partial = create_dispense(
        pharmacy_client,
        lab_org,
        partial_prescription,
        quantity=5,
        status='partially_dispensed',
    )
    assert partial.status_code == 201, partial.data
    assert partial.data['status'] == 'partially_dispensed'
    assert create_dispense(pharmacy_client, lab_org, partial_prescription, quantity=26).status_code == 400
    set_current_tenant_id(clinic_org.pk)
    partial_prescription.refresh_from_db()
    assert partial_prescription.status == 'active'

    set_current_tenant_id(lab_org.pk)
    final_dispense = create_dispense(pharmacy_client, lab_org, partial_prescription, quantity=25)
    assert final_dispense.status_code == 201, final_dispense.data
    set_current_tenant_id(clinic_org.pk)
    partial_prescription.refresh_from_db()
    assert partial_prescription.status == 'dispensed'

    set_current_tenant_id(lab_org.pk)
    with pytest.raises(DatabaseError):
        with transaction.atomic():
            LabResult.all_objects.create(
                organization=clinic_org,
                clinical_order=order,
                patient=patient,
                performed_by=lab_user,
                loinc_code='2345-7',
                result_value='95',
            )
    with pytest.raises(DatabaseError):
        with transaction.atomic():
            MedicationDispense.all_objects.create(
                organization=clinic_org,
                prescription=prescription,
                patient=patient,
                dispensed_by=lab_user,
                quantity_dispensed=1,
            )

    with connection.cursor() as cursor:
        cursor.execute(
            """
            SELECT relname, relrowsecurity, relforcerowsecurity
            FROM pg_class
            WHERE relname IN ('lab_result', 'medication_dispense')
            """
        )
        rls_state = {name: (enabled, forced) for name, enabled, forced in cursor.fetchall()}
    assert rls_state == {
        'lab_result': (True, True),
        'medication_dispense': (True, True),
    }


def test_legacy_prescription_quantity_and_pharmacy_scope(fulfillment_world):
    pharmacy, pharmacist, _, clinic, doctor, department = fulfillment_world
    patient = create_patient()
    create_local_link(clinic, doctor, patient, 'LEGACY-RX')
    _, _, prescription = create_order_and_prescription(clinic, doctor, department, patient, 'legacy')
    prescription.quantity_prescribed = None
    prescription.save(update_fields=['quantity_prescribed', 'updated_at'])
    clinical = token_api_for(doctor, clinic)
    pharmacy_client = token_api_for(pharmacist, pharmacy)
    path = f'/api/clinical/prescriptions/{prescription.pk}/set-quantity/'
    assert clinical.post(path, {'quantity_prescribed': 0}, format='json').status_code == 400
    assert clinical.post(path, {'quantity_prescribed': 12}, format='json').status_code == 200
    assert clinical.post(path, {'quantity_prescribed': 15}, format='json').status_code == 400
    route = clinical.post(f'/api/clinical/prescriptions/{prescription.pk}/route-pharmacy/',
                          {'organization': pharmacy.pk}, format='json')
    assert route.status_code == 200
    worklist = pharmacy_client.get('/api/pharmacy/dispenses/worklist/')
    assert worklist.status_code == 200 and prescription.pk not in [r['id'] for r in worklist.data['results']]
    set_current_tenant_id(clinic.pk)
    Consent.all_objects.create(
        patient=patient, granted_by_org=clinic, granted_to_org=pharmacy, granted_by_user=doctor,
        scope={'prescriptions': True}, expires_at=timezone.now() + timedelta(hours=1),
    )
    worklist = pharmacy_client.get('/api/pharmacy/dispenses/worklist/', {'search': 'legacy'})
    assert worklist.status_code == 200
    row = next(r for r in worklist.data['results'] if r['id'] == prescription.pk)
    assert row['remaining_quantity'] == 12


def test_fulfillment_rbac_and_append_only_audit(fulfillment_world):
    lab_org, lab_user, lab_department, _, _, _ = fulfillment_world
    patient = create_patient()
    create_local_link(lab_org, lab_user, patient, 'LAB-RBAC-300')
    _, order, prescription = create_order_and_prescription(
        lab_org, lab_user, lab_department, patient, 'rbac'
    )
    restricted = User.objects.create(
        username=f'fulfillment-restricted-{uuid4().hex}',
        email=f'fulfillment-restricted-{uuid4().hex}@example.test',
        full_name='Restricted Fulfillment User',
        organization=lab_org,
    )
    set_current_tenant_id(lab_org.pk)
    Membership.objects.create(
        user=restricted,
        organization=lab_org,
        extra_permissions={},
        is_active=True,
    )
    client = api_for(restricted)
    assert client.get(
        '/api/diagnostics/results/',
        **tenant_headers(lab_org),
    ).status_code == 403
    assert create_dispense(client, lab_org, prescription).status_code == 403

    allowed_client = api_for(lab_user)
    result = submit_lab_result(allowed_client, lab_org, order)
    assert result.status_code == 201, result.data
    create_stock(lab_org, prescription)
    dispense = create_dispense(allowed_client, lab_org, prescription)
    assert dispense.status_code == 201, dispense.data

    result_audit = AuditLog.objects.get(
        resource='lab_result',
        resource_id=str(result.data['id']),
        action='CREATE',
    )
    dispense_audit = AuditLog.objects.get(
        resource='medication_dispense',
        resource_id=str(dispense.data['id']),
        action='CREATE',
    )
    with pytest.raises(PermissionError, match='append-only'):
        result_audit.save()
    with pytest.raises(PermissionError, match='append-only'):
        dispense_audit.delete()
