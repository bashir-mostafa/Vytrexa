import json
from urllib.error import URLError
from urllib.request import Request, urlopen

from django.conf import settings
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import Diagnosis, Encounter, Prescription
from core.context import get_current_tenant_id
from diagnostics.models import LabResult
from patients.access_history import record_patient_reads


ADVISORY_DISCLAIMER = (
    'Advisory only: this AI-generated summary is not a diagnosis or treatment '
    'recommendation. A qualified clinician must review all source records and '
    'make independent clinical decisions.'
)


class EncounterSummaryView(APIView):
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    required_module = 'ai_assistant'
    required_permission = 'ai_assistant.summarize'

    def post(self, request, encounter_id):
        tenant_id = current_tenant_id(request)
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')

        encounter = Encounter.all_objects.filter(
            pk=encounter_id,
            deleted_at__isnull=True,
            patient_id__in=accessible_patient_ids(tenant_id, 'encounters'),
        ).first()
        if encounter is None:
            raise PermissionDenied(
                'Patient access requires an active local link, consent, or emergency access.'
            )

        patient_id = encounter.patient_id
        clinical_data = {
            'encounter': {
                'type': encounter.encounter_type,
                'status': encounter.status,
                'chief_complaint': encounter.chief_complaint,
                'clinical_notes': encounter.clinical_notes,
                'vital_signs': encounter.vital_signs,
            },
            'diagnoses': [],
            'prescriptions': [],
            'lab_results': [],
        }

        if patient_id in accessible_patient_ids(tenant_id, 'diagnoses'):
            clinical_data['diagnoses'] = list(
                Diagnosis.all_objects.filter(
                    encounter=encounter,
                    deleted_at__isnull=True,
                ).values('icd10_code', 'description', 'diagnosis_type')
            )
        if patient_id in accessible_patient_ids(tenant_id, 'prescriptions'):
            clinical_data['prescriptions'] = list(
                Prescription.all_objects.filter(
                    encounter=encounter,
                    deleted_at__isnull=True,
                ).values(
                    'medication_name',
                    'dosage',
                    'frequency',
                    'duration_days',
                    'instructions',
                    'status',
                )
            )
        if patient_id in accessible_patient_ids(tenant_id, 'lab_results'):
            clinical_data['lab_results'] = list(
                LabResult.all_objects.filter(
                    clinical_order__encounter=encounter,
                    deleted_at__isnull=True,
                ).values(
                    'loinc_code',
                    'result_value',
                    'unit',
                    'reference_range',
                    'is_abnormal',
                    'is_critical',
                    'interpretation',
                    'status',
                )
            )

        AuditLog.objects.create(
            user=request.user,
            organization_id=tenant_id,
            action='AI_SUMMARY',
            resource='encounter',
            resource_id=str(encounter.pk),
            metadata={'encounter_id': encounter.pk},
        )
        record_patient_reads(request, [patient_id], 'ai_summary', 'encounters', 'summarize')
        for field in ('diagnoses', 'prescriptions', 'lab_results'):
            if clinical_data[field]:
                record_patient_reads(request, [patient_id], 'ai_summary', field, 'summarize')

        prompt = (
            'Create a concise, factual clinical encounter summary using only the '
            'provided data. Do not infer missing facts or provide diagnosis or '
            'treatment advice. Return plain text.\n\n'
            f'Encounter data:\n{json.dumps(clinical_data, default=str, ensure_ascii=False)}'
        )
        payload = json.dumps({
            'model': settings.OLLAMA_MODEL,
            'prompt': prompt,
            'stream': False,
        }).encode('utf-8')
        ollama_request = Request(
            settings.OLLAMA_URL,
            data=payload,
            headers={'Content-Type': 'application/json'},
            method='POST',
        )
        try:
            with urlopen(ollama_request, timeout=20) as ollama_response:
                result = json.loads(ollama_response.read().decode('utf-8'))
        except (URLError, TimeoutError, OSError):
            return Response(
                {
                    'summary': None,
                    'error': 'The local AI service is unavailable.',
                    'disclaimer': ADVISORY_DISCLAIMER,
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        except (json.JSONDecodeError, UnicodeDecodeError):
            return Response(
                {
                    'summary': None,
                    'error': 'The local AI service returned an invalid response.',
                    'disclaimer': ADVISORY_DISCLAIMER,
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )

        summary = result.get('response')
        if not isinstance(summary, str) or not summary.strip():
            return Response(
                {
                    'summary': None,
                    'error': 'The local AI service did not return a summary.',
                    'disclaimer': ADVISORY_DISCLAIMER,
                },
                status=status.HTTP_502_BAD_GATEWAY,
            )
        return Response({
            'summary': summary.strip(),
            'disclaimer': ADVISORY_DISCLAIMER,
        })
