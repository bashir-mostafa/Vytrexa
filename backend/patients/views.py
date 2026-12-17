from collections.abc import Mapping
from datetime import timedelta
from decimal import Decimal
from difflib import SequenceMatcher

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
from core.models import Organization
from patients.models import (
    AccessRequest,
    Consent,
    EmergencyAccess,
    MasterPatient,
    MatchCandidate,
    PatientLink,
)
from patients.serializers import (
    AccessRequestApprovalSerializer,
    AccessRequestSerializer,
    ConsentSerializer,
    EmergencyAccessSerializer,
    MasterPatientSerializer,
    MatchCandidateSerializer,
    MatchResolutionSerializer,
    PatientLinkSerializer,
)
from patients.access_history import record_patient_reads, response_patient_ids


def current_tenant_id(request):
    tenant_id = get_current_tenant_id()
    if tenant_id is None and request.user.is_authenticated:
        tenant_id = request.user.organization_id
    return tenant_id


def revocation_reason(request):
    if not isinstance(request.data, Mapping):
        raise ValidationError({'reason': 'صيغة الطلب غير صالحة.'})
    reason = request.data.get('reason', '')
    if not isinstance(reason, str) or len(reason.strip()) > 500:
        raise ValidationError({'reason': 'أدخل سببًا لا يتجاوز 500 حرف.'})
    return reason.strip()


class PatientAuditMixin:
    def audit(self, action, resource, instance=None, metadata=None):
        AuditLog.objects.create(
            user=self.request.user,
            organization_id=current_tenant_id(self.request),
            action=action,
            resource=resource,
            resource_id=str(instance.pk) if instance is not None else None,
            metadata=metadata,
        )

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        self.audit('READ', self.audit_resource, metadata={'operation': 'list'})
        return response

    def retrieve(self, request, *args, **kwargs):
        instance = self.get_object()
        self.audit('READ', self.audit_resource, instance)
        serializer = self.get_serializer(instance)
        return Response(serializer.data)


class PermissionByActionMixin:
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled, HasOrgPermission]
    action_permissions = {}
    required_module = 'patients'

    @property
    def required_permission(self):
        return self.action_permissions.get(self.action, 'patients.view')


class MasterPatientViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ModelViewSet):
    queryset = MasterPatient.objects.all()
    serializer_class = MasterPatientSerializer
    audit_resource = 'master_patient'

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        record_patient_reads(request, response_patient_ids(response.data, 'id'), 'patient_identity')
        return response

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        record_patient_reads(request, [response.data['id']], 'patient_identity', operation='retrieve')
        return response
    action_permissions = {
        'list': 'patients.view',
        'retrieve': 'patients.view',
        'create': 'patients.create',
        'update': 'patients.manage',
        'partial_update': 'patients.manage',
        'destroy': 'patients.manage',
        'candidates': 'patients.view',
    }

    def get_queryset(self):
        queryset = MasterPatient.objects.filter(
            is_active=True,
            deleted_at__isnull=True,
            merged_into__isnull=True,
        )
        if current_tenant_id(self.request) is None:
            return queryset.none()
        search = self.request.query_params.get('search')
        if search:
            queryset = queryset.filter(
                Q(full_name__icontains=search)
                | Q(vytrexa_uid__iexact=search)
                | Q(phone__icontains=search)
            )
        return queryset

    def ensure_local_link(self, patient):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None or not PatientLink.all_objects.filter(
            patient_id=patient.pk,
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).exists():
            raise PermissionDenied('Patient identity can only be changed by an organization linked to the patient.')

    @transaction.atomic
    def perform_create(self, serializer):
        patient = serializer.save()
        candidates = self._find_candidates(patient)
        self.audit(
            'CREATE',
            self.audit_resource,
            patient,
            metadata={'match_candidates_created': len(candidates)},
        )

    @transaction.atomic
    def perform_update(self, serializer):
        self.ensure_local_link(serializer.instance)
        patient = serializer.save()
        self.audit('UPDATE', self.audit_resource, patient)

    @transaction.atomic
    def perform_destroy(self, instance):
        self.ensure_local_link(instance)
        instance.is_active = False
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['is_active', 'deleted_at', 'updated_at'])
        self.audit('DELETE', self.audit_resource, instance)

    def _find_candidates(self, patient):
        phone = ''.join(character for character in patient.phone if character.isdigit())
        candidates = []
        others = MasterPatient.objects.filter(
            is_active=True,
            deleted_at__isnull=True,
            merged_into__isnull=True,
        ).exclude(pk=patient.pk)
        for other in others.iterator():
            name_score = SequenceMatcher(
                None,
                patient.full_name.casefold().strip(),
                other.full_name.casefold().strip(),
            ).ratio()
            same_dob = patient.date_of_birth == other.date_of_birth
            other_phone = ''.join(character for character in other.phone if character.isdigit())
            same_phone = bool(phone and other_phone and phone == other_phone)
            if name_score < 0.72 or not (same_dob or same_phone):
                continue

            reasons = ['name']
            score = Decimal(str(name_score)) * Decimal('0.65')
            if same_dob:
                reasons.append('date_of_birth')
                score += Decimal('0.20')
            if same_phone:
                reasons.append('phone')
                score += Decimal('0.15')
            candidate, _ = MatchCandidate.objects.get_or_create(
                source_patient=patient,
                target_patient=other,
                defaults={
                    'similarity_score': min(score, Decimal('1.0000')),
                    'match_reasons': reasons,
                },
            )
            candidates.append(candidate)
        return candidates

    @action(detail=True, methods=['get'])
    def candidates(self, request, pk=None):
        patient = self.get_object()
        candidates = MatchCandidate.objects.filter(
            Q(source_patient=patient) | Q(target_patient=patient)
        ).select_related('source_patient', 'target_patient')
        self.audit('READ', 'match_candidate', metadata={'patient_id': patient.pk})
        return Response(MatchCandidateSerializer(candidates, many=True).data)


class MatchCandidateViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ReadOnlyModelViewSet):
    queryset = MatchCandidate.objects.all()
    serializer_class = MatchCandidateSerializer
    audit_resource = 'match_candidate'
    action_permissions = {
        'list': 'patients.view',
        'retrieve': 'patients.view',
        'confirm': 'patients.matches.resolve',
        'reject': 'patients.matches.resolve',
    }

    def get_queryset(self):
        return MatchCandidate.objects.select_related(
            'source_patient',
            'target_patient',
            'reviewed_by',
        )

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def confirm(self, request, pk=None):
        candidate = self.get_object()
        if candidate.status != MatchCandidate.STATUS_PENDING:
            raise ValidationError({'status': 'Only pending matches can be confirmed.'})
        serializer = MatchResolutionSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        canonical_id = serializer.validated_data.get(
            'canonical_patient_id',
            candidate.target_patient_id,
        )
        patient_ids = {candidate.source_patient_id, candidate.target_patient_id}
        if canonical_id not in patient_ids:
            raise ValidationError({
                'canonical_patient_id': 'The canonical patient must be one of the matched patients.'
            })

        canonical = MasterPatient.objects.get(pk=canonical_id)
        merged = (
            candidate.target_patient
            if canonical_id == candidate.source_patient_id
            else candidate.source_patient
        )
        if merged.merged_into_id is not None:
            raise ValidationError({'status': 'The patient has already been merged.'})
        merged.merged_into = canonical
        merged.is_active = False
        merged.save(update_fields=['merged_into', 'is_active', 'updated_at'])
        candidate.status = MatchCandidate.STATUS_CONFIRMED
        candidate.reviewed_by = request.user
        candidate.save(update_fields=['status', 'reviewed_by', 'updated_at'])
        self.audit(
            'UPDATE',
            self.audit_resource,
            candidate,
            metadata={'merged_patient_id': merged.pk, 'canonical_patient_id': canonical.pk},
        )
        return Response(self.get_serializer(candidate).data)

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reject(self, request, pk=None):
        candidate = self.get_object()
        if candidate.status != MatchCandidate.STATUS_PENDING:
            raise ValidationError({'status': 'Only pending matches can be rejected.'})
        candidate.status = MatchCandidate.STATUS_REJECTED
        candidate.reviewed_by = request.user
        candidate.save(update_fields=['status', 'reviewed_by', 'updated_at'])
        self.audit('UPDATE', self.audit_resource, candidate)
        return Response(self.get_serializer(candidate).data)


class PatientLinkViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ModelViewSet):
    queryset = PatientLink.all_objects.all()
    serializer_class = PatientLinkSerializer
    audit_resource = 'patient_link'

    def list(self, request, *args, **kwargs):
        response = super().list(request, *args, **kwargs)
        record_patient_reads(request, response_patient_ids(response.data), 'patient_identity')
        return response

    def retrieve(self, request, *args, **kwargs):
        response = super().retrieve(request, *args, **kwargs)
        record_patient_reads(request, [response.data['patient']], 'patient_identity', operation='retrieve')
        return response
    action_permissions = {
        'list': 'patients.view',
        'retrieve': 'patients.view',
        'create': 'patients.manage',
        'update': 'patients.manage',
        'partial_update': 'patients.manage',
        'destroy': 'patients.manage',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return PatientLink.all_objects.none()
        return PatientLink.all_objects.filter(
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).select_related('patient', 'organization', 'linked_by')

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')
        link = serializer.save(
            organization_id=tenant_id,
            linked_by=self.request.user,
        )
        self.audit('CREATE', self.audit_resource, link)

    @transaction.atomic
    def perform_update(self, serializer):
        link = serializer.save()
        self.audit('UPDATE', self.audit_resource, link)

    @transaction.atomic
    def perform_destroy(self, instance):
        instance.deleted_at = timezone.now()
        instance.save(update_fields=['deleted_at', 'updated_at'])
        self.audit('DELETE', self.audit_resource, instance)


class AccessRequestViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ModelViewSet):
    queryset = AccessRequest.all_objects.all()
    serializer_class = AccessRequestSerializer
    audit_resource = 'access_request'
    http_method_names = ['get', 'post', 'head', 'options']
    action_permissions = {
        'list': 'patients.access_requests.view',
        'retrieve': 'patients.access_requests.view',
        'create': 'patients.access_requests.create',
        'approve': 'patients.access_requests.approve',
        'reject': 'patients.access_requests.approve',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return AccessRequest.all_objects.none()
        return AccessRequest.all_objects.filter(
            Q(requesting_org_id=tenant_id)
            | Q(
                patient__patient_links__organization_id=tenant_id,
                patient__patient_links__deleted_at__isnull=True,
            )
        ).distinct().select_related('patient', 'requested_by')

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')
        access_request = serializer.save(
            requesting_org_id=tenant_id,
            requesting_org_name=Organization.objects.filter(pk=tenant_id).values_list('name', flat=True).first() or '',
            requested_by=self.request.user,
            expires_at=timezone.now() + timedelta(days=7),
        )
        self.audit('CREATE', self.audit_resource, access_request)

    def _require_patient_owner(self, access_request):
        tenant_id = current_tenant_id(self.request)
        is_owner = PatientLink.all_objects.filter(
            patient_id=access_request.patient_id,
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).exists()
        if not is_owner:
            raise PermissionDenied('Only an organization linked to this patient can review the request.')
        if access_request.patient.portal_user_id:
            raise PermissionDenied('This patient must review the request in the patient portal.')

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def approve(self, request, pk=None):
        access_request = self.get_object()
        self._require_patient_owner(access_request)
        access_request = AccessRequest.all_objects.select_for_update().get(pk=access_request.pk)
        if access_request.status != AccessRequest.STATUS_PENDING:
            raise ValidationError({'status': 'Only pending requests can be approved.'})
        if access_request.is_expired:
            access_request.status = AccessRequest.STATUS_EXPIRED
            access_request.save(update_fields=['status', 'updated_at'])
            self.audit('UPDATE', self.audit_resource, access_request)
            return Response({'status': 'expired'}, status=status.HTTP_409_CONFLICT)

        serializer = AccessRequestApprovalSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        scope = serializer.validated_data['scope']
        if not scope or (access_request.requested_scope and not set(scope).issubset(access_request.requested_scope)):
            raise ValidationError({'scope': 'Select scopes within the requested access.'})
        expiry = serializer.validated_data.get('expires_at')
        if access_request.requested_expires_at:
            if expiry and expiry > access_request.requested_expires_at:
                raise ValidationError({'expires_at': 'Consent cannot exceed the requested access period.'})
            expiry = expiry or access_request.requested_expires_at
        if expiry is not None and expiry <= timezone.now():
            raise ValidationError({'expires_at': 'Consent expiry must be in the future.'})
        consent = Consent.all_objects.create(
            patient=access_request.patient,
            granted_by_org_id=current_tenant_id(request),
            granted_to_org_id=access_request.requesting_org_id,
            granted_to_org_name=access_request.requesting_org_name,
            access_request=access_request,
            granted_by_user=request.user,
            scope=serializer.validated_data['scope'],
            authorization_method='staff_recorded',
            authorization_reference=serializer.validated_data['authorization_reference'],
            expires_at=expiry,
        )
        access_request.status = AccessRequest.STATUS_APPROVED
        access_request.save(update_fields=['status', 'updated_at'])
        self.audit('CREATE', 'consent', consent)
        self.audit(
            'UPDATE',
            self.audit_resource,
            access_request,
            metadata={'consent_id': consent.pk},
        )
        return Response({
            'request': self.get_serializer(access_request).data,
            'consent': ConsentSerializer(consent).data,
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def reject(self, request, pk=None):
        access_request = self.get_object()
        self._require_patient_owner(access_request)
        access_request = AccessRequest.all_objects.select_for_update().get(pk=access_request.pk)
        if access_request.status != AccessRequest.STATUS_PENDING:
            raise ValidationError({'status': 'Only pending requests can be rejected.'})
        access_request.status = (
            AccessRequest.STATUS_EXPIRED
            if access_request.is_expired
            else AccessRequest.STATUS_REJECTED
        )
        access_request.save(update_fields=['status', 'updated_at'])
        self.audit('UPDATE', self.audit_resource, access_request)
        return Response(self.get_serializer(access_request).data)


class ConsentViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ModelViewSet):
    queryset = Consent.all_objects.all()
    serializer_class = ConsentSerializer
    audit_resource = 'consent'
    http_method_names = ['get', 'post', 'head', 'options']
    action_permissions = {
        'list': 'patients.consents.view',
        'retrieve': 'patients.consents.view',
        'create': 'patients.consents.manage',
        'revoke': 'patients.consents.manage',
        'verify': 'patients.view',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return Consent.all_objects.none()
        return Consent.all_objects.filter(
            Q(granted_by_org_id=tenant_id) | Q(granted_to_org_id=tenant_id)
        ).select_related('patient', 'granted_by_user')

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')
        if serializer.validated_data['patient'].portal_user_id:
            raise PermissionDenied('This patient must grant consent through the patient portal.')
        if not PatientLink.all_objects.filter(
            patient=serializer.validated_data['patient'],
            organization_id=tenant_id,
            deleted_at__isnull=True,
        ).exists():
            raise PermissionDenied('Only an organization linked to this patient can grant consent.')
        consent = serializer.save(
            granted_by_org_id=tenant_id,
            granted_by_user=self.request.user,
            granted_to_org_name=serializer.validated_data['granted_to_org'].name,
            authorization_method='staff_recorded',
        )
        self.audit('CREATE', self.audit_resource, consent)

    @action(detail=False, methods=['get'])
    @transaction.atomic
    def verify(self, request):
        tenant_id = current_tenant_id(request)
        patient_id = request.query_params.get('patient_id')
        if tenant_id is None or not patient_id:
            raise ValidationError({'patient_id': 'An active organization and patient_id are required.'})
        try:
            patient_id = int(patient_id)
        except (TypeError, ValueError):
            raise ValidationError({'patient_id': 'A valid patient_id is required.'})
        if patient_id <= 0:
            raise ValidationError({'patient_id': 'A valid patient_id is required.'})
        requested_scope = request.query_params.get('scope')
        expired_consents = Consent.all_objects.select_for_update().filter(
            patient_id=patient_id,
            granted_to_org_id=tenant_id,
            status=Consent.STATUS_ACTIVE,
            revoked_at__isnull=True,
            expires_at__lte=timezone.now(),
        )
        for expired_consent in expired_consents:
            expired_consent.status = Consent.STATUS_EXPIRED
            expired_consent.save(update_fields=['status', 'updated_at'])
            self.audit(
                'UPDATE',
                self.audit_resource,
                expired_consent,
                metadata={'change': 'expired'},
            )
        consents = Consent.all_objects.filter(
            patient_id=patient_id,
            granted_to_org_id=tenant_id,
            status=Consent.STATUS_ACTIVE,
            revoked_at__isnull=True,
        ).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=timezone.now()))
        available_consents = list(consents.order_by('-granted_at'))
        if requested_scope:
            consent = next(
                (
                    item
                    for item in available_consents
                    if item.scope.get('all') is True
                    or item.scope.get(requested_scope) is True
                ),
                None,
            )
        else:
            consent = available_consents[0] if available_consents else None
        self.audit(
            'READ',
            self.audit_resource,
            consent,
            metadata={'patient_id': patient_id, 'scope': requested_scope},
        )
        return Response({
            'patient_id': patient_id,
            'active': consent is not None,
            'consent_id': consent.pk if consent else None,
            'scope': consent.scope if consent else None,
            'expires_at': consent.expires_at if consent else None,
        })

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def revoke(self, request, pk=None):
        consent = self.get_object()
        consent = Consent.all_objects.select_for_update().get(pk=consent.pk)
        if consent.granted_by_org_id != current_tenant_id(request):
            raise PermissionDenied('Only the granting organization can revoke this consent.')
        if consent.status != Consent.STATUS_ACTIVE or consent.revoked_at is not None:
            raise ValidationError({'status': 'Only active consent can be revoked.'})
        consent.status = Consent.STATUS_REVOKED
        consent.revoked_at = timezone.now()
        consent.save(update_fields=['status', 'revoked_at', 'updated_at'])
        self.audit('UPDATE', self.audit_resource, consent, metadata={'change': 'revoked', 'reason': revocation_reason(request)})
        return Response(self.get_serializer(consent).data)


class EmergencyAccessViewSet(PatientAuditMixin, PermissionByActionMixin, viewsets.ModelViewSet):
    queryset = EmergencyAccess.all_objects.all()
    serializer_class = EmergencyAccessSerializer
    audit_resource = 'emergency_access'
    http_method_names = ['get', 'post', 'head', 'options']
    action_permissions = {
        'list': 'patients.emergency_access.view',
        'retrieve': 'patients.emergency_access.view',
        'create': 'patients.emergency_access',
        'revoke': 'patients.emergency_access',
    }

    def get_queryset(self):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            return EmergencyAccess.all_objects.none()
        return EmergencyAccess.all_objects.filter(
            organization_id=tenant_id,
        ).select_related('patient', 'organization', 'accessed_by')

    @transaction.atomic
    def perform_create(self, serializer):
        tenant_id = current_tenant_id(self.request)
        if tenant_id is None:
            raise PermissionDenied('An active organization is required.')
        access = serializer.save(
            organization_id=tenant_id,
            accessed_by=self.request.user,
            expires_at=timezone.now() + timedelta(hours=4),
        )
        self.audit(
            'BTG',
            self.audit_resource,
            access,
            metadata={
                'patient_id': access.patient_id,
                'justification_code': access.justification_code,
                'expires_at': access.expires_at.isoformat(),
            },
        )

    @action(detail=True, methods=['post'])
    @transaction.atomic
    def revoke(self, request, pk=None):
        access = self.get_object()
        access = EmergencyAccess.all_objects.select_for_update().get(pk=access.pk)
        if access.revoked_at is not None:
            raise ValidationError({'status': 'Emergency access has already been revoked.'})
        access.revoked_at = timezone.now()
        access.save(update_fields=['revoked_at'])
        self.audit('UPDATE', self.audit_resource, access, metadata={'change': 'revoked', 'reason': revocation_reason(request)})
        return Response(self.get_serializer(access).data)
