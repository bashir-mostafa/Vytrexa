from django.db import connection

from clinical.models import ClinicalOrder, Encounter
from operations.models import BedAdmission
from pharmacy.models import MedicationDispense


def service_sources(organization_id, patient_id):
    base = {'organization_id': organization_id, 'patient_id': patient_id, 'deleted_at__isnull': True}
    return {
        'encounter': (Encounter.all_objects.filter(**base, status='completed'), 'encounter_type'),
        'lab': (ClinicalOrder.all_objects.filter(**base, order_type='lab', status='completed'), 'test_name'),
        'pharmacy': (MedicationDispense.all_objects.filter(
            **base, status__in=['dispensed', 'partially_dispensed']), 'prescription_id'),
        'bed': (BedAdmission.all_objects.filter(**base, discharged_at__isnull=False), 'bed_id'),
    }


def lock_service(organization_id, item_type, reference_id):
    with connection.cursor() as cursor:
        cursor.execute('SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))',
                       [f'billing-service:{organization_id}:{item_type}:{reference_id}'])
