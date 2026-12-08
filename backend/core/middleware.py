import logging
import sys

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

        # 1. Try to extract claims from JWT Authorization header
        auth_header = request.headers.get('Authorization', '')
        if auth_header.startswith('Bearer '):
            token_str = auth_header.split(' ', 1)[1].strip()
            try:
                token = AccessToken(token_str)
                user_id = token.get('user_id')
                tenant_id = token.get('org_id')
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
            set_is_ministry_staff(is_ministry_staff)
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
