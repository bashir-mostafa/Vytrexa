from tests.rls_fixtures import create_fixture_department, execute_as_fixture_admin
from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.core.exceptions import ValidationError
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import AuditLog, Membership, User
from clinical.models import Encounter, Prescription, ClinicalOrder
from core.context import set_current_tenant_id, set_current_user_id
from core.models import Department, Organization
from operations.models import (
    Appointment,
    Bed,
    BedAdmission,
    Invoice,
    InvoiceItem,
    MedicationStock,
    Payment,
    Ward,
)
from patients.models import MasterPatient, PatientLink, Consent

pytestmark = pytest.mark.django_db


OPERATIONS_PERMISSIONS = {
    'operations.stock.view': True,
    'operations.stock.manage': True,
    'operations.appointments.view': True,
    'operations.appointments.manage': True,
    'operations.billing.view': True,
    'operations.billing.manage': True,
    'operations.beds.view': True,
    'operations.beds.manage': True,
    'pharmacy.view': True,
    'pharmacy.dispense': True,
    'clinical.view': True,
    'clinical.create': True,
    'clinical.update': True,
    'workforce.view': True,
    'workforce.manage': True,
    'workforce.approve': True,
    'workforce.attend': True,
    'supply.view': True,
    'supply.manage': True,
    'supply.approve': True,
}


def create_organization(name):
    suffix = uuid4().hex
    admin = User.objects.create(
        username=f'fixture-{suffix}', email=f'{suffix}@example.test',
        full_name='Fixture administrator', is_ministry_staff=True, is_superuser=True,
    )
    set_current_user_id(admin.pk)
    try:
        return Organization.objects.create(
            name=name, org_type='hospital', enabled_modules={'clinical': True, 'operations': True, 'pharmacy': True},
        )
    finally:
        set_current_user_id(None)


def api_for(user):
    client = APIClient()
    client.force_authenticate(user=user)
    return client


def tenant_headers(organization):
    return {'HTTP_X_TENANT_ID': str(organization.pk)}


@pytest.fixture
def operations_world(db):
    set_current_tenant_id(None)
    suffix = uuid4().hex
    organization_a = create_organization(f'Operations A {suffix}')
    organization_b = create_organization(f'Operations B {suffix}')

    users = []
    for organization, label in ((organization_a, 'a'), (organization_b, 'b')):
        set_current_tenant_id(organization.pk)
        user = User.objects.create(
            username=f'operations-{label}-{suffix}',
            email=f'operations-{label}-{suffix}@example.test',
            full_name=f'Operations User {label.upper()}',
            organization=organization,
        )
        Membership.objects.create(
            user=user,
            organization=organization,
            extra_permissions=OPERATIONS_PERMISSIONS,
            is_active=True,
        )
        users.append(user)

    set_current_tenant_id(organization_a.pk)
    department_a = create_fixture_department(
        organization=organization_a,
        name='Operations A',
        code=f'OPS-A-{suffix[:8]}',
    )
    set_current_tenant_id(organization_b.pk)
    department_b = create_fixture_department(
        organization=organization_b,
        name='Operations B',
        code=f'OPS-B-{suffix[:8]}',
    )
    set_current_tenant_id(None)
    patient = MasterPatient.objects.create(
        full_name=f'Operations Patient {suffix[:8]}',
        date_of_birth='1981-02-03',
    )

    set_current_tenant_id(organization_a.pk)
    PatientLink.all_objects.create(
        patient=patient,
        organization=organization_a,
        local_mrn=f'MRN-{suffix[:12]}',
        linked_by=users[0],
    )
    encounter = Encounter.all_objects.create(
        organization=organization_a,
        department=department_a,
        patient=patient,
        provider=users[0],
        encounter_type='inpatient',
        status='in_progress',
    )
    prescription = Prescription.all_objects.create(
        organization=organization_a,
        encounter=encounter,
        patient=patient,
        prescribed_by=users[0],
        medication_name=f'Medicine {suffix[:8]}',
        dosage='10 mg',
        frequency='daily',
        duration_days=5,
        quantity_prescribed=30,
    )
    ward = Ward.all_objects.create(
        organization=organization_a,
        department=department_a,
        name=f'Ward {suffix[:8]}',
        floor='1',
    )
    bed = Bed.all_objects.create(
        organization=organization_a,
        ward=ward,
        bed_number=f'BED-{suffix[:6]}',
    )

    set_current_tenant_id(None)
    yield {
        'organization_a': organization_a,
        'organization_b': organization_b,
        'user_a': users[0],
        'user_b': users[1],
        'department_a': department_a,
        'department_b': department_b,
        'patient': patient,
        'encounter': encounter,
        'prescription': prescription,
        'ward': ward,
        'bed': bed,
        'suffix': suffix,
    }
    set_current_tenant_id(None)


def test_appointment_queue_is_sequential_per_org_department_and_day(operations_world):
    world = operations_world
    date = timezone.localtime(timezone.now()).replace(
        hour=9,
        minute=0,
        second=0,
        microsecond=0,
    )

    set_current_tenant_id(world['organization_a'].pk)
    first = Appointment.all_objects.create(
        organization=world['organization_a'],
        department=world['department_a'],
        patient=world['patient'],
        appointment_date=date,
    )
    second = Appointment.all_objects.create(
        organization=world['organization_a'],
        department=world['department_a'],
        patient=world['patient'],
        appointment_date=date + timedelta(minutes=30),
    )
    assert first.queue_number == 1
    assert second.queue_number == 2

    set_current_tenant_id(world['organization_b'].pk)
    other_tenant = Appointment.all_objects.create(
        organization=world['organization_b'],
        department=world['department_b'],
        patient=world['patient'],
        appointment_date=date,
    )
    assert other_tenant.queue_number == 1
    set_current_tenant_id(None)


def test_reception_workflow_and_queue_are_scoped(operations_world):
    world = operations_world
    org = world['organization_a']
    client = api_for(world['user_a'])
    headers = tenant_headers(org)
    moment = timezone.now().replace(microsecond=0)
    created = client.post('/api/operations/appointments/', {
        'department': world['department_a'].pk, 'patient': world['patient'].pk,
        'appointment_date': moment.isoformat(), 'reason': 'Review',
    }, format='json', **headers)
    assert created.status_code == 201, created.data
    appointment_id = created.data['id']
    url = f'/api/operations/appointments/{appointment_id}/'
    assert client.post(f'{url}transition/', {'status': 'completed'}, format='json', **headers).status_code == 400
    assert client.patch(url, {'status': 'in_progress'}, format='json', **headers).status_code == 400
    assert api_for(world['user_b']).post(
        f'{url}transition/', {'status': 'checked_in'}, format='json', **tenant_headers(world['organization_b']),
    ).status_code == 404
    for status, timestamp in [('checked_in', 'checked_in_at'), ('in_progress', 'started_at'), ('completed', 'completed_at')]:
        response = client.post(f'{url}transition/', {'status': status}, format='json', **headers)
        assert response.status_code == 200, response.data
        assert response.data['status'] == status
        assert response.data[timestamp]
    assert client.post(f'{url}transition/', {'status': 'cancelled'}, format='json', **headers).status_code == 400
    queue = client.get('/api/operations/appointments/queue/', {
        'date': timezone.localdate(moment).isoformat(), 'department': world['department_a'].pk,
        'status': 'completed', 'search': world['patient'].full_name,
    }, **headers)
    assert queue.status_code == 200, queue.data
    assert queue.data['counts']['completed'] == 1
    assert [row['id'] for row in queue.data['results']] == [appointment_id]
    assert queue.data['results'][0]['next_statuses'] == ()
    assert client.get('/api/operations/appointments/queue/', {
        'department': world['department_b'].pk,
    }, **headers).status_code == 400
    assert client.get('/api/operations/appointments/queue/', {'date': 'bad'}, **headers).status_code == 400
    assert client.patch(url, {'reason': 'late edit'}, format='json', **headers).status_code == 400
    future = client.post('/api/operations/appointments/', {
        'department': world['department_a'].pk, 'patient': world['patient'].pk,
        'appointment_date': (moment + timedelta(days=1)).isoformat(),
    }, format='json', **headers)
    assert future.status_code == 201
    future_url = f"/api/operations/appointments/{future.data['id']}/"
    assert client.post(f'{future_url}transition/', {'status': 'no_show'}, format='json', **headers).status_code == 400
    moved = client.patch(future_url, {'appointment_date': (moment + timedelta(days=1, minutes=30)).isoformat()}, format='json', **headers)
    assert moved.status_code == 200
    assert moved.data['queue_number'] == future.data['queue_number']


def test_invoice_items_and_payments_update_totals_and_status(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    invoice = Invoice.all_objects.create(
        organization=world['organization_a'],
        patient=world['patient'],
        encounter=world['encounter'],
    )
    item = InvoiceItem.all_objects.create(
        organization=world['organization_a'],
        invoice=invoice,
        item_type='lab',
        description='Complete blood count',
        quantity=2,
        unit_price=Decimal('12.50'),
    )
    invoice.refresh_from_db()
    assert item.total_price == Decimal('25.00')
    assert invoice.total_amount == Decimal('25.00')
    assert invoice.status == 'unpaid'

    Payment.all_objects.create(
        organization=world['organization_a'],
        invoice=invoice,
        amount=Decimal('10.00'),
        payment_method='cash',
        received_by=world['user_a'],
    )
    invoice.refresh_from_db()
    assert invoice.status == 'partial'

    Payment.all_objects.create(
        organization=world['organization_a'],
        invoice=invoice,
        amount=Decimal('15.00'),
        payment_method='card',
        received_by=world['user_a'],
    )
    invoice.refresh_from_db()
    assert invoice.status == 'paid'
    with pytest.raises(ValidationError):
        Payment.all_objects.create(
            organization=world['organization_a'],
            invoice=invoice,
            amount=Decimal('0.01'),
            payment_method='cash',
            received_by=world['user_a'],
        )
    set_current_tenant_id(None)


def test_bed_admission_prevents_double_booking_and_discharge_releases_bed(operations_world):
    world = operations_world
    client = api_for(world['user_a'])
    headers = tenant_headers(world['organization_a'])
    payload = {
        'bed': world['bed'].pk,
        'patient': world['patient'].pk,
        'encounter': world['encounter'].pk,
    }

    admission_response = client.post(
        '/api/operations/bed-admissions/',
        payload,
        format='json',
        **headers,
    )
    assert admission_response.status_code == 201, admission_response.data
    admission_id = admission_response.data['id']
    world['bed'].refresh_from_db()
    assert world['bed'].status == 'occupied'

    duplicate_response = client.post(
        '/api/operations/bed-admissions/',
        payload,
        format='json',
        **headers,
    )
    assert duplicate_response.status_code == 400

    discharge_response = client.post(
        f'/api/operations/bed-admissions/{admission_id}/discharge/',
        {'summary': 'Discharge documented'},
        format='json',
        **headers,
    )
    assert discharge_response.status_code == 200, discharge_response.data
    world['bed'].refresh_from_db()
    assert world['bed'].status == 'cleaning'
    assert AuditLog.objects.filter(
        resource='bed_admission',
        resource_id=str(admission_id),
        action__in=['CREATE', 'UPDATE'],
    ).count() == 2


def test_pharmacy_dispense_deducts_unexpired_stock_and_rejects_expired_batch(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    stock = MedicationStock.all_objects.create(
        organization=world['organization_a'],
        medication_name=world['prescription'].medication_name,
        batch_number='VALID-BATCH',
        quantity_available=20,
        unit_price=Decimal('1.25'),
        expiry_date=timezone.localdate() + timedelta(days=30),
    )
    expired = MedicationStock.all_objects.create(
        organization=world['organization_a'],
        medication_name=world['prescription'].medication_name,
        batch_number='EXPIRED-BATCH',
        quantity_available=20,
        unit_price=Decimal('1.00'),
        expiry_date=timezone.localdate() - timedelta(days=1),
    )
    set_current_tenant_id(None)

    client = api_for(world['user_a'])
    headers = tenant_headers(world['organization_a'])
    response = client.post(
        '/api/pharmacy/dispenses/',
        {
            'prescription': world['prescription'].pk,
            'quantity_dispensed': 5,
        },
        format='json',
        **headers,
    )
    assert response.status_code == 201, response.data
    assert response.data['batch_number'] == stock.batch_number
    stock.refresh_from_db()
    assert stock.quantity_available == 15

    rejected = client.post(
        '/api/pharmacy/dispenses/',
        {
            'prescription': world['prescription'].pk,
            'quantity_dispensed': 1,
            'batch_number': expired.batch_number,
            'status': 'partially_dispensed',
        },
        format='json',
        **headers,
    )
    assert rejected.status_code == 400
    expired.refresh_from_db()
    assert expired.quantity_available == 20


def test_operations_rls_blocks_cross_tenant_stock_read_and_write(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    stock = MedicationStock.all_objects.create(
        organization=world['organization_a'],
        medication_name='Tenant-isolated medicine',
        batch_number=f'RLS-{world["suffix"][:8]}',
        quantity_available=8,
        unit_price=Decimal('2.00'),
        expiry_date=timezone.localdate() + timedelta(days=60),
    )

    set_current_tenant_id(world['organization_b'].pk)
    assert not MedicationStock.all_objects.filter(pk=stock.pk).exists()
    with pytest.raises(DatabaseError):
        with transaction.atomic():
            MedicationStock.all_objects.create(
                organization=world['organization_a'],
                medication_name='Cross-tenant write',
                batch_number=f'BLOCKED-{world["suffix"][:8]}',
                quantity_available=1,
                unit_price=Decimal('1.00'),
                expiry_date=timezone.localdate() + timedelta(days=1),
            )
    set_current_tenant_id(None)


def test_operations_endpoints_require_permissions(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    user = User.objects.create(
        username=f'operations-denied-{world["suffix"]}',
        email=f'operations-denied-{world["suffix"]}@example.test',
        full_name='No Operations Permission',
        organization=world['organization_a'],
    )
    Membership.objects.create(
        user=user,
        organization=world['organization_a'],
        extra_permissions={},
        is_active=True,
    )
    set_current_tenant_id(None)

    response = api_for(user).get(
        '/api/operations/appointments/',
        **tenant_headers(world['organization_a']),
    )
    assert response.status_code == 403


def test_care_services_and_referral_consent(operations_world):
    world = operations_world
    org, target = world['organization_a'], world['organization_b']
    client, receiver = api_for(world['user_a']), api_for(world['user_b'])
    headers, other_headers = tenant_headers(org), tenant_headers(target)
    encounter = world['encounter']
    emergency = client.post('/api/operations/emergency-visits/', {
        'encounter': encounter.pk, 'priority': 'standard',
    }, format='json', **headers)
    assert emergency.status_code == 201, emergency.data
    assert client.post(f"/api/operations/emergency-visits/{emergency.data['id']}/transition/",
                       {'status': 'in_care'}, format='json', **headers).status_code == 200
    set_current_tenant_id(org.pk)
    imaging_order = ClinicalOrder.all_objects.create(
        organization=org, encounter=encounter, patient=world['patient'], ordered_by=world['user_a'],
        order_type='radiology', test_name='Imaging study',
    )
    report = client.post('/api/operations/imaging-reports/', {
        'order': imaging_order.pk, 'report': 'Documented findings',
    }, format='json', **headers)
    assert report.status_code == 201, report.data
    finalized = client.post(f"/api/operations/imaging-reports/{report.data['id']}/finalize/",
                            {}, format='json', **headers)
    assert finalized.status_code == 200, finalized.data
    imaging_order.refresh_from_db()
    assert imaging_order.status == 'completed'
    room = client.post('/api/operations/surgery-rooms/', {'department': world['ward'].department_id,
                       'name': 'Room 1'}, format='json', **headers)
    assert room.status_code == 201, room.data
    start = timezone.now() + timedelta(days=1)
    booking = {'encounter': encounter.pk, 'room': room.data['id'], 'starts_at': start.isoformat(),
               'ends_at': (start + timedelta(hours=2)).isoformat(), 'procedure': 'Procedure',
               'team': [world['user_a'].pk]}
    booked = client.post('/api/operations/surgery-bookings/', booking, format='json', **headers)
    assert booked.status_code == 201, booked.data
    assert client.post('/api/operations/surgery-bookings/', booking, format='json', **headers).status_code == 400
    token = AccessToken.for_user(world['user_a'])
    token['org_id'] = org.pk
    directory_client = APIClient()
    directory_client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
    referral = directory_client.post('/api/operations/care-referrals/', {
        'encounter': encounter.pk, 'target': target.pk, 'reason': 'Referral',
    }, format='json', **headers)
    assert referral.status_code == 201, referral.data
    path = f"/api/operations/care-referrals/{referral.data['id']}/transition/"
    assert receiver.post(path, {'status': 'accepted'}, format='json', **other_headers).status_code == 404
    set_current_tenant_id(org.pk)
    Consent.all_objects.create(patient=world['patient'], granted_by_org=org, granted_to_org=target,
        granted_by_user=world['user_a'], scope={'encounters': True}, expires_at=timezone.now() + timedelta(hours=2))
    accepted = receiver.post(path, {'status': 'accepted'}, format='json', **other_headers)
    assert accepted.status_code == 200, accepted.data


def test_supply_purchase_receipt_and_transfer(operations_world):
    world = operations_world
    org = world['organization_a']
    set_current_tenant_id(org.pk)
    reviewer = User.objects.create(username=f'reviewer-{uuid4().hex}', email=f'{uuid4().hex}@example.test',
                                  full_name='Reviewer', organization=org)
    Membership.objects.create(user=reviewer, organization=org, extra_permissions=OPERATIONS_PERMISSIONS, is_active=True)
    client, approver, headers = api_for(world['user_a']), api_for(reviewer), tenant_headers(org)
    supplier = client.post('/api/operations/suppliers/', {'name': 'Supplier'}, format='json', **headers)
    warehouse = client.post('/api/operations/warehouses/', {'name': 'Main'}, format='json', **headers)
    second = client.post('/api/operations/warehouses/', {'name': 'Second'}, format='json', **headers)
    item = client.post('/api/operations/supply-items/', {'name': 'Gloves', 'code': 'G1', 'unit': 'box'},
                       format='json', **headers)
    assert all(r.status_code == 201 for r in (supplier, warehouse, second, item))
    order = client.post('/api/operations/purchase-orders/', {
        'supplier': supplier.data['id'], 'warehouse': warehouse.data['id'],
        'lines': [{'item': item.data['id'], 'quantity': 10, 'unit_price': '2.00'}],
    }, format='json', **headers)
    assert order.status_code == 201, order.data
    path = f"/api/operations/purchase-orders/{order.data['id']}"
    edited = client.put(path + '/', {
        'supplier': supplier.data['id'], 'warehouse': warehouse.data['id'],
        'lines': [{'item': item.data['id'], 'quantity': 10, 'unit_price': '3.00'}],
    }, format='json', **headers)
    assert edited.status_code == 200 and edited.data['lines'][0]['unit_price'] == '3.00', edited.data
    assert client.post(path + '/transition/', {'status': 'submitted'}, format='json', **headers).status_code == 200
    assert client.post(path + '/transition/', {'status': 'approved'}, format='json', **headers).status_code == 403
    assert approver.post(path + '/transition/', {'status': 'approved'}, format='json', **headers).status_code == 200
    receipt = {'item': item.data['id'], 'quantity': 6, 'reference': 'R-1'}
    assert client.post(path + '/receive/', receipt, format='json', **headers).status_code == 200
    assert client.post(path + '/receive/', receipt, format='json', **headers).status_code == 400
    transfer = {'item': item.data['id'], 'from_warehouse': warehouse.data['id'],
                'to_warehouse': second.data['id'], 'quantity': 4, 'reference': 'T-1'}
    assert client.post('/api/operations/supply-stock/transfer/', transfer, format='json', **headers).status_code == 200
    assert client.post('/api/operations/supply-stock/transfer/', transfer, format='json', **headers).status_code == 400
    balances = client.get('/api/operations/supply-stock/', **headers)
    assert sorted(b['quantity'] for b in balances.data) == [2, 4]


def test_workforce_scheduling_and_leave_conflicts(operations_world):
    world = operations_world
    org = world['organization_a']
    client = api_for(world['user_a'])
    headers = tenant_headers(org)
    start = timezone.now() + timedelta(days=2)
    payload = {'user': world['user_a'].pk, 'department': world['ward'].department_id,
               'starts_at': start.isoformat(), 'ends_at': (start + timedelta(hours=8)).isoformat()}
    shift = client.post('/api/operations/staff-shifts/', payload, format='json', **headers)
    assert shift.status_code == 201, shift.data
    assert client.post('/api/operations/staff-shifts/', payload, format='json', **headers).status_code == 400
    path = f"/api/operations/staff-shifts/{shift.data['id']}"
    assert client.post(path + '/attendance/', {'operation': 'check_in'}, format='json', **headers).status_code == 200
    assert client.post(path + '/cancel/', {}, format='json', **headers).status_code == 400
    assert client.post(path + '/attendance/', {'operation': 'check_out'}, format='json', **headers).status_code == 200
    leave = client.post('/api/operations/staff-leaves/', {
        'starts_at': payload['starts_at'], 'ends_at': payload['ends_at'], 'reason': 'Leave',
    }, format='json', **headers)
    assert leave.status_code == 201, leave.data
    assert client.post(f"/api/operations/staff-leaves/{leave.data['id']}/review/",
                       {'status': 'approved'}, format='json', **headers).status_code == 403
    other = api_for(world['user_b']).get('/api/operations/staff-shifts/', **tenant_headers(world['organization_b']))
    assert other.status_code == 200 and other.data == []


def test_inpatient_transfer_notes_and_discharge(operations_world):
    world = operations_world
    org = world['organization_a']
    client = api_for(world['user_a'])
    headers = tenant_headers(org)
    set_current_tenant_id(org.pk)
    second = Bed.all_objects.create(organization=org, ward=world['ward'], bed_number='SECOND')
    admission = client.post('/api/operations/bed-admissions/', {
        'bed': world['bed'].pk, 'patient': world['patient'].pk, 'encounter': world['encounter'].pk,
    }, format='json', **headers)
    assert admission.status_code == 201, admission.data
    path = f"/api/operations/bed-admissions/{admission.data['id']}"
    note = client.post(path + '/notes/', {'note_type': 'nursing', 'text': 'Observation',
                                         'measurements': {'temperature': 37}}, format='json', **headers)
    assert note.status_code == 201, note.data
    moved = client.post(path + '/transfer/', {'bed': second.pk, 'reason': 'Ward transfer'},
                        format='json', **headers)
    assert moved.status_code == 200 and moved.data['bed'] == second.pk, moved.data
    world['bed'].refresh_from_db()
    assert world['bed'].status == 'cleaning'
    assert len(client.get(path + '/movements/', **headers).data) == 1
    assert len(client.get(path + '/notes/', **headers).data) == 1
    assert client.post(path + '/discharge/', {}, format='json', **headers).status_code == 400
    closed = client.post(path + '/discharge/', {'summary': 'Discharge documented'}, format='json', **headers)
    assert closed.status_code == 200, closed.data
    second.refresh_from_db()
    assert second.status == 'cleaning'
    assert client.post(path + '/transfer/', {'bed': world['bed'].pk, 'reason': 'test'},
                       format='json', **headers).status_code == 400
    assert client.get('/api/operations/bed-admissions/statistics/', **headers).status_code == 200
    other = api_for(world['user_b']).get(path + '/notes/', **tenant_headers(world['organization_b']))
    assert other.status_code == 404


def test_insurance_claim_lifecycle_and_settlement(operations_world):
    world = operations_world
    org = world['organization_a']
    client = api_for(world['user_a'])
    headers = tenant_headers(org)
    set_current_tenant_id(org.pk)
    invoice = Invoice.all_objects.create(organization=org, patient=world['patient'])
    InvoiceItem.all_objects.create(organization=org, invoice=invoice, item_type='encounter',
                                   description='Visit', quantity=1, unit_price=Decimal('100.00'))
    payload = {'invoice': invoice.pk, 'insurer_name': 'Insurer', 'policy_number': 'P-123',
               'requested_amount': '80.00'}
    assert client.post('/api/operations/insurance-claims/', {**payload, 'requested_amount': '101.00'},
                       format='json', **headers).status_code == 400
    created = client.post('/api/operations/insurance-claims/', payload, format='json', **headers)
    assert created.status_code == 201, created.data
    claim_id = created.data['id']
    path = f'/api/operations/insurance-claims/{claim_id}/transition/'
    assert client.post(path, {'status': 'settled'}, format='json', **headers).status_code == 400
    assert client.post(path, {'status': 'submitted'}, format='json', **headers).status_code == 200
    assert client.post(path, {'status': 'approved', 'approved_amount': '81.00'},
                       format='json', **headers).status_code == 400
    approved = client.post(path, {'status': 'approved', 'approved_amount': '70.00'}, format='json', **headers)
    assert approved.status_code == 200, approved.data
    assert client.post('/api/operations/invoice-items/', {
        'invoice': invoice.pk, 'item_type': 'encounter', 'description': 'Extra', 'quantity': 1, 'unit_price': '1.00',
    }, format='json', **headers).status_code == 400
    settled = client.post(path, {'status': 'settled'}, format='json', **headers)
    assert settled.status_code == 200 and settled.data['payment'], settled.data
    assert client.post(path, {'status': 'settled'}, format='json', **headers).status_code == 400
    invoice.refresh_from_db()
    assert invoice.status == 'partial'
    assert Payment.all_objects.filter(invoice_id=invoice.pk, amount=Decimal('70.00')).count() == 1
    other = api_for(world['user_b']).get('/api/operations/insurance-claims/', **tenant_headers(world['organization_b']))
    assert other.status_code == 200 and other.data == []


def test_billing_workspace_links_services_and_preserves_paid_invoices(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    encounter = world['encounter']
    encounter.status = 'completed'
    encounter.save(update_fields=['status', 'updated_at'])
    client = api_for(world['user_a'])
    headers = tenant_headers(world['organization_a'])
    created = client.post('/api/operations/invoices/', {
        'patient': world['patient'].pk, 'encounter': encounter.pk,
    }, format='json', **headers)
    assert created.status_code == 201, created.data
    invoice_id = created.data['id']
    options = client.get(f'/api/operations/invoices/{invoice_id}/service-options/',
                         {'type': 'encounter'}, **headers)
    assert options.status_code == 200 and encounter.pk in [r['id'] for r in options.data]
    payload = {'item_type': 'encounter', 'reference_id': encounter.pk,
               'description': 'Visit', 'quantity': 1, 'unit_price': '40.00'}
    added = client.post(f'/api/operations/invoices/{invoice_id}/add-service/', payload, format='json', **headers)
    assert added.status_code == 201, added.data
    duplicate = client.post(f'/api/operations/invoices/{invoice_id}/add-service/', payload, format='json', **headers)
    assert duplicate.status_code == 400
    payment = client.post('/api/operations/payments/', {
        'invoice': invoice_id, 'amount': '15.00', 'payment_method': 'cash',
    }, format='json', **headers)
    assert payment.status_code == 201, payment.data
    workspace = client.get('/api/operations/invoices/workspace/', {'search': str(invoice_id)}, **headers)
    assert workspace.status_code == 200
    row = next(r for r in workspace.data['results'] if r['id'] == invoice_id)
    assert row['paid_amount'] == '15.00' and row['balance'] == '25.00'
    assert client.post(f'/api/operations/invoices/{invoice_id}/add-service/', payload,
                       format='json', **headers).status_code == 400
    assert client.get('/api/operations/invoices/summary/', **headers).status_code == 200
    assert len(client.get('/api/operations/payments/', {'invoice': invoice_id}, **headers).data) == 1


def test_unpaid_invoice_items_can_be_edited_removed_and_voided(operations_world):
    world = operations_world
    set_current_tenant_id(world['organization_a'].pk)
    invoice = Invoice.all_objects.create(
        organization=world['organization_a'],
        patient=world['patient'],
        encounter=world['encounter'],
    )
    item = InvoiceItem.all_objects.create(
        organization=world['organization_a'],
        invoice=invoice,
        item_type='lab',
        description='Initial panel',
        quantity=1,
        unit_price=Decimal('12.00'),
    )
    set_current_tenant_id(None)
    client = api_for(world['user_a'])
    headers = tenant_headers(world['organization_a'])

    updated = client.patch(
        f'/api/operations/invoice-items/{item.pk}/',
        {'quantity': 3, 'unit_price': '10.00'},
        format='json',
        **headers,
    )
    assert updated.status_code == 200, updated.data
    invoice.refresh_from_db()
    assert invoice.total_amount == Decimal('30.00')

    removed = client.delete(f'/api/operations/invoice-items/{item.pk}/', **headers)
    assert removed.status_code == 204
    item.refresh_from_db()
    invoice.refresh_from_db()
    assert item.deleted_at is not None
    assert invoice.total_amount == Decimal('0.00')
    assert client.delete(f'/api/operations/invoices/{invoice.pk}/', **headers).status_code == 204
    invoice.refresh_from_db()
    assert invoice.deleted_at is not None


def test_beds_and_wards_cannot_be_removed_with_active_admissions(operations_world):
    world = operations_world
    client = api_for(world['user_a'])
    headers = tenant_headers(world['organization_a'])
    payload = {
        'bed': world['bed'].pk,
        'patient': world['patient'].pk,
        'encounter': world['encounter'].pk,
    }
    admission = client.post(
        '/api/operations/bed-admissions/',
        payload,
        format='json',
        **headers,
    )
    assert admission.status_code == 201, admission.data
    assert client.delete(f"/api/operations/beds/{world['bed'].pk}/", **headers).status_code == 400
    assert client.delete(f"/api/operations/wards/{world['ward'].pk}/", **headers).status_code == 400

    discharged = client.post(
        f"/api/operations/bed-admissions/{admission.data['id']}/discharge/",
        {'summary': 'Discharge documented'},
        format='json',
        **headers,
    )
    assert discharged.status_code == 200, discharged.data
    assert client.delete(f"/api/operations/beds/{world['bed'].pk}/", **headers).status_code == 204
    assert client.delete(f"/api/operations/wards/{world['ward'].pk}/", **headers).status_code == 204
