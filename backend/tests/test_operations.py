from datetime import timedelta
from decimal import Decimal
from uuid import uuid4

import pytest
from django.core.exceptions import ValidationError
from django.db import DatabaseError, connection, transaction
from django.utils import timezone
from rest_framework.test import APIClient

from accounts.models import AuditLog, Membership, User
from clinical.models import Encounter, Prescription
from core.context import set_current_tenant_id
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
from patients.models import MasterPatient, PatientLink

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
}


def create_organization(name):
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO organization
                (name, org_type, enabled_modules, is_active, deleted_at, created_at, updated_at)
            VALUES (%s, 'hospital', '{"clinical": true, "operations": true, "pharmacy": true}'::jsonb, true, NULL, NOW(), NOW())
            """,
            [name],
        )
        cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
        organization_id = cursor.fetchone()[0]
    return Organization(id=organization_id, name=name, org_type='hospital')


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
    department_a = Department.objects.create(
        organization=organization_a,
        name='Operations A',
        code=f'OPS-A-{suffix[:8]}',
    )
    set_current_tenant_id(organization_b.pk)
    department_b = Department.objects.create(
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
        {},
        format='json',
        **headers,
    )
    assert discharge_response.status_code == 200, discharge_response.data
    world['bed'].refresh_from_db()
    assert world['bed'].status == 'available'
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
        {},
        format='json',
        **headers,
    )
    assert discharged.status_code == 200, discharged.data
    assert client.delete(f"/api/operations/beds/{world['bed'].pk}/", **headers).status_code == 204
    assert client.delete(f"/api/operations/wards/{world['ward'].pk}/", **headers).status_code == 204
