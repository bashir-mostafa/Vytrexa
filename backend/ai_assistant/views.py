import json
from urllib.error import URLError
from urllib.request import Request, urlopen
from urllib.parse import urlsplit, urlunsplit

from django.conf import settings
from rest_framework import status
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import BasePermission, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog
from accounts.governorate_access import allowed_governorates
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from clinical.access import accessible_patient_ids, current_tenant_id
from clinical.models import Diagnosis, Encounter, Prescription
from core.context import get_current_tenant_id
from diagnostics.models import LabResult
from patients.access_history import record_patient_reads
from .model_service import active_model, canonical_name


ADVISORY_DISCLAIMER = (
    'Advisory only: this AI-generated summary is not a diagnosis or treatment '
    'recommendation. A qualified clinician must review all source records and '
    'make independent clinical decisions.'
)


class CanInspectAI(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated:
            return False
        if user.is_superuser:
            return True
        if user.is_ministry_staff:
            return bool(allowed_governorates(user, 'statistics.view'))
        return (
            IsModuleEnabled().has_permission(request, view)
            and HasOrgPermission().has_permission(request, view)
        )


class AIStatusView(APIView):
    permission_classes = [IsAuthenticated, CanInspectAI]
    required_module = 'ai_assistant'
    required_permission = 'ai_assistant.summarize'

    def get(self, request):
        url = urlsplit(settings.OLLAMA_URL)
        tags_url = urlunsplit((url.scheme, url.netloc, '/api/tags', '', ''))
        try:
            with urlopen(tags_url, timeout=3) as response:
                data = json.loads(response.read().decode('utf-8'))
            if not isinstance(data, dict) or not isinstance(data.get('models'), list):
                raise ValueError('Invalid model list')
            names = {
                canonical_name(model['name'])
                for model in data['models']
                if isinstance(model, dict) and isinstance(model.get('name'), str)
            }
            state = 'ready' if canonical_name(active_model()) in names else 'model_missing'
        except (URLError, OSError, TimeoutError, ValueError, UnicodeDecodeError):
            state = 'unavailable'
        return Response({'status': state})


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
            'model': active_model(),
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
            with urlopen(ollama_request, timeout=settings.OLLAMA_TIMEOUT_SECONDS) as ollama_response:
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

        summary = result.get('response') if isinstance(result, dict) else None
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
