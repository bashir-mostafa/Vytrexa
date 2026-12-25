import logging
import sys
import re
from django.http import JsonResponse

from django.db import transaction
from django.utils.deprecation import MiddlewareMixin
from rest_framework_simplejwt.tokens import AccessToken

from core.context import (
    get_current_tenant_id,
    get_current_user_id,
    get_is_ministry_staff,
    restore_context,
    set_current_tenant_id,
    set_current_user_id,
    set_is_ministry_staff,
)

logger = logging.getLogger(__name__)


class TenantContextMiddleware(MiddlewareMixin):
    """
    Middleware that extracts tenant_id, user_id, and is_ministry_staff
    from the verified JWT Bearer token and extracts tenant/user context from
    request headers or session as a fallback. Ministry privileges are never
    accepted from caller-controlled headers.
    """

    def process_request(self, request):
        request._tenant_context_atomic = transaction.atomic()
        request._tenant_context_atomic.__enter__()
        request._tenant_context_previous = (
            get_current_tenant_id(),
            get_current_user_id(),
            get_is_ministry_staff(),
        )

        tenant_id = None
        user_id = None
        is_ministry_staff = False
        jwt_context_loaded = False
        facility_workspace = False

        # 1. Try to extract claims from JWT Authorization header
        auth_header = request.headers.get('Authorization', '')
        if auth_header.startswith('Bearer '):
            token_str = auth_header.split(' ', 1)[1].strip()
            try:
                token = AccessToken(token_str)
                user_id = token.get('user_id')
                tenant_id = token.get('org_id')
                facility_workspace = token.get('workspace') == 'facility'
                jwt_context_loaded = True
            except Exception as e:
                logger.debug(f"Failed to decode JWT token in middleware: {e}")

        # A signed JWT is authoritative, including an explicit null organization.
        if not jwt_context_loaded:
            header_tenant = request.headers.get('X-Tenant-ID')
            if header_tenant:
                try:
                    tenant_id = int(header_tenant)
                except ValueError:
                    pass
            if tenant_id is None:
                tenant_id = request.session.get('tenant_id')
        if user_id is None and getattr(request, 'user', None) is not None:
            authenticated_user = request.user
            if authenticated_user.is_authenticated:
                user_id = authenticated_user.pk

        try:
            set_current_tenant_id(tenant_id)
            set_current_user_id(user_id)
            if user_id is not None:
                from accounts.models import User

                is_ministry_staff = User.objects.filter(
                    pk=user_id,
                    is_active=True,
                    deleted_at__isnull=True,
                    is_ministry_staff=True,
                ).exists()
            if facility_workspace and tenant_id and user_id:
                from accounts.models import Membership
                if Membership.objects.filter(user_id=user_id, organization_id=tenant_id,
                    is_active=True, deleted_at__isnull=True, organization__is_active=True,
                    organization__deleted_at__isnull=True).exists():
                    is_ministry_staff = False
            set_is_ministry_staff(is_ministry_staff)
            if user_id and request.path_info.startswith('/api/') and request.path_info not in {
                '/api/auth/me/', '/api/auth/change-password/', '/api/auth/refresh/', '/api/auth/login/',
            } and User.objects.filter(pk=user_id, must_change_password=True).exists():
                response = JsonResponse({'detail': 'يجب تغيير كلمة المرور أولًا.'}, status=403)
                self._finish_request_context(request, (None, None, None))
                return response
            if user_id and tenant_id and not is_ministry_staff and request.path_info.startswith('/api/'):
                from core.models import Organization
                is_superuser = User.objects.filter(pk=user_id, is_superuser=True).exists()
                if not is_superuser and not request.path_info.startswith(('/api/auth/', '/api/patients/portal/')):
                    if not Organization.objects.filter(pk=tenant_id, is_active=True, deleted_at__isnull=True).exists():
                        response = JsonResponse({'detail': 'المنشأة الحالية معطّلة أو محذوفة.'}, status=403)
                        self._finish_request_context(request, (None, None, None))
                        return response
            if is_ministry_staff and not User.objects.filter(pk=user_id, is_superuser=True).exists():
                path = request.path_info
                allowed = (
                    re.fullmatch(r'/api/patients/portal/(?:access-history/|notifications/(?:read-all/|\d+/read/)?|requests/\d+/decision/|consents/\d+/revoke/)?', path)
                    and request.method in {'GET', 'POST', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/auth/users/(?:\d+/(?:status/|reset-password/))?', path)
                    and request.method in {'GET', 'PATCH', 'POST', 'HEAD', 'OPTIONS'}
                ) or (
                    path in {'/api/auth/me/', '/api/auth/change-password/', '/api/auth/refresh/', '/api/auth/login/'}
                    and request.method in {'GET', 'POST'}
                ) or (
                    path == '/api/auth/switch-org/' and request.method == 'POST'
                ) or (
                    path in {'/api/core/organizations/', '/api/core/facility-type-catalog/'}
                    and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/facilities/(?:\d+/(?:managers/)?)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/(?:departments/(?:\d+/)?|department-templates/(?:\d+/(?:assign/)?)?)', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/governorates/\d+/', path)
                    and request.method in {'GET', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/facility-types/(?:\d+/)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'}
                ) or (
                    path in {'/api/ministry/governorates/', '/api/ministry/statistics/', '/api/ministry/statistics/districts/', '/api/ministry/statistics/insights/', '/api/ministry/statistics/report/'}
                    and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    path == '/api/ministry/statistics/ai-summary/' and request.method == 'POST'
                ) or (
                    path == '/api/ai/status/' and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ai/models/(?:(?:select|delete|pull|access)/|downloads/(?:\d+/)?)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/auth/audit-logs/(?:\d+/)?', path)
                    and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/medical-specialties/(?:\d+/)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'HEAD', 'OPTIONS'}
                ) or (
                    path == '/api/ministry/licenses/candidates/' and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/licenses/(?:(?:\d+/(?:verify/|suspend/|revoke/)?)|options/)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/ministry/professionals/(?:\d+/)?', path)
                    and request.method in {'GET', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/patients/national-registry/(?:(?:\d+/(?:link/)?)|organizations/|governorates/|print/)?', path)
                    and request.method in {'GET', 'POST', 'PATCH', 'HEAD', 'OPTIONS'}
                ) or (
                    re.fullmatch(r'/api/patients/national-registry/\d+/photo/', path)
                    and request.method in {'GET', 'HEAD', 'OPTIONS'}
                )
                if path.startswith(('/api/', '/admin/')) and not allowed:
                    response = JsonResponse({'detail': 'هذه العملية تحتاج صلاحية وطنية.'}, status=403)
                    self._finish_request_context(request, (None, None, None))
                    return response
        except BaseException:
            self._finish_request_context(request, sys.exc_info())
            raise

    def process_exception(self, request, exception):
        self._finish_request_context(
            request,
            (type(exception), exception, exception.__traceback__),
        )

    def process_response(self, request, response):
        self._finish_request_context(request, (None, None, None))
        return response

    @staticmethod
    def _finish_request_context(request, exc_info):
        atomic_context = getattr(request, '_tenant_context_atomic', None)
        if atomic_context is None:
            return

        request._tenant_context_atomic = None
        try:
            atomic_context.__exit__(*exc_info)
        finally:
            previous = getattr(request, '_tenant_context_previous', (None, None, False))
            restore_context(*previous)
