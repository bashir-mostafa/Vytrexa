from types import SimpleNamespace

from django.db.models import Q
from django.utils import timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.pagination import PageNumberPagination
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import AuditLog
from accounts.permissions import DenyMinistryIndividualAccess, HasOrgPermission, IsModuleEnabled
from core.context import get_current_tenant_id
from patients.models import AccessRequest, Consent, EmergencyAccess, PatientAccessEvent, PatientLink


SECTION_PERMISSIONS = {
    'requests': 'patients.access_requests.view',
    'consents': 'patients.consents.view',
    'emergency': 'patients.emergency_access.view',
    'access': 'audit.view',
}


class PrivacyPage(PageNumberPagination):
    page_size = 10
    page_size_query_param = 'page_size'
    max_page_size = 100


class FacilityPrivacyView(APIView):
    permission_classes = [IsAuthenticated, DenyMinistryIndividualAccess, IsModuleEnabled]
    required_module = 'patients'

    def get(self, request):
        tenant = get_current_tenant_id() or request.user.organization_id
        if not tenant or not self.has_code(request, 'patients.view'):
            raise PermissionDenied('تحتاج صلاحية عرض المرضى ضمن المنشأة الحالية.')
        sections = [key for key, code in SECTION_PERMISSIONS.items() if self.has_code(request, code)]
        if not sections:
            raise PermissionDenied('لا توجد صلاحية لعرض أقسام الخصوصية.')
        section = request.query_params.get('section')
        if not section:
            return Response({'sections': sections})
        if section not in SECTION_PERMISSIONS:
            raise ValidationError({'section': 'قسم غير معروف.'})
        if section not in sections:
            raise PermissionDenied('لا تملك صلاحية عرض هذا القسم.')

        now = timezone.now()
        can_approve = self.has_code(request, 'patients.access_requests.approve') if section == 'requests' else False
        can_manage = self.has_code(request, 'patients.consents.manage') if section == 'consents' else False
        can_emergency = self.has_code(request, 'patients.emergency_access') if section == 'emergency' else False
        if section == 'requests':
            linked = PatientLink.all_objects.filter(
                organization_id=tenant, deleted_at__isnull=True,
            ).values('patient_id')
            rows = AccessRequest.all_objects.filter(
                Q(requesting_org_id=tenant) | Q(patient_id__in=linked),
            )
        elif section == 'consents':
            rows = Consent.all_objects.filter(Q(granted_by_org_id=tenant) | Q(granted_to_org_id=tenant))
        elif section == 'emergency':
            rows = EmergencyAccess.all_objects.filter(organization_id=tenant)
        else:
            rows = PatientAccessEvent.objects.filter(organization_id=tenant)

        if section in ('requests', 'consents', 'emergency'):
            selected = request.query_params.get('status', '')
            if selected:
                allowed = {
                    'requests': ('pending', 'approved', 'rejected', 'expired'),
                    'consents': ('active', 'revoked', 'expired'),
                    'emergency': ('active', 'revoked', 'expired'),
                }[section]
                if selected not in allowed:
                    raise ValidationError({'status': 'حالة غير معروفة.'})
                if section == 'requests':
                    if selected == 'expired':
                        rows = rows.filter(Q(status='expired') | Q(status='pending', expires_at__lte=now))
                    elif selected == 'pending':
                        rows = rows.filter(status='pending').filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now))
                    else:
                        rows = rows.filter(status=selected)
                elif section == 'consents':
                    if selected == 'expired':
                        rows = rows.filter(Q(status='expired') | Q(status='active', expires_at__lte=now))
                    elif selected == 'active':
                        rows = rows.filter(status='active', revoked_at__isnull=True).filter(Q(expires_at__isnull=True) | Q(expires_at__gt=now))
                    else:
                        rows = rows.filter(status='revoked')
                elif selected == 'revoked':
                    rows = rows.filter(revoked_at__isnull=False)
                elif selected == 'expired':
                    rows = rows.filter(revoked_at__isnull=True, expires_at__lte=now)
                else:
                    rows = rows.filter(revoked_at__isnull=True, expires_at__gt=now)
        search = request.query_params.get('search', '').strip()[:100]
        if search:
            rows = rows.filter(Q(patient__full_name__icontains=search) | Q(patient__vytrexa_uid__iexact=search))
        rows = rows.select_related('patient').order_by('-id')
        paginator = PrivacyPage()
        page = paginator.paginate_queryset(rows, request, view=self)
        results = []
        for item in page:
            result = {'id': item.pk, 'patient_id': item.patient_id, 'patient_name': item.patient.full_name}
            if section == 'requests':
                result.update(
                    status='expired' if item.status == 'pending' and item.is_expired else item.status,
                    organization=item.requesting_org_name or f'منشأة رقم {item.requesting_org_id}',
                    created_at=item.created_at, expires_at=item.expires_at, scope=item.requested_scope,
                    reason=item.reason,
                    can_review_here=(
                        item.requesting_org_id != tenant and not item.patient.portal_user_id
                        and item.status == 'pending' and not item.is_expired
                        and can_approve
                    ),
                )
            elif section == 'consents':
                result.update(
                    status='expired' if item.status == 'active' and not item.is_valid else item.status,
                    organization=item.granted_to_org_name or f'منشأة رقم {item.granted_to_org_id}',
                    created_at=item.granted_at, expires_at=item.expires_at, scope=item.scope,
                    can_revoke=(
                        item.granted_by_org_id == tenant and item.is_valid
                        and can_manage
                    ),
                )
            elif section == 'emergency':
                result.update(
                    status='revoked' if item.revoked_at else 'active' if item.is_valid else 'expired',
                    created_at=item.created_at, expires_at=item.expires_at, reason=item.reason,
                    justification_code=item.justification_code,
                    can_revoke=item.is_valid and can_emergency,
                )
            else:
                result.update(resource=item.resource, basis=item.access_basis, created_at=item.occurred_at)
            results.append(result)
        AuditLog.objects.create(
            user=request.user, organization_id=tenant, action='READ', resource='facility_privacy',
            metadata={'section': section},
        )
        response = paginator.get_paginated_response(results)
        response.data['sections'] = sections
        return response

    @staticmethod
    def has_code(request, code):
        return HasOrgPermission().has_permission(request, SimpleNamespace(required_permission=code))
