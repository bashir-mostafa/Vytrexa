import logging
from django.utils.deprecation import MiddlewareMixin
from rest_framework_simplejwt.tokens import AccessToken
from core.context import set_current_tenant_id, set_current_user_id, set_is_ministry_staff

logger = logging.getLogger(__name__)


class TenantContextMiddleware(MiddlewareMixin):
    """
    Middleware that extracts tenant_id, user_id, and is_ministry_staff
    from JWT Bearer token, custom request headers, or session, and sets
    the contextvars (which automatically sync with PostgreSQL session variables).
    """

    def process_request(self, request):
        tenant_id = None
        user_id = None
        is_ministry_staff = False

        # 1. Try to extract claims from JWT Authorization header
        auth_header = request.headers.get('Authorization', '')
        if auth_header.startswith('Bearer '):
            token_str = auth_header.split(' ', 1)[1].strip()
            try:
                token = AccessToken(token_str)
                user_id = token.get('user_id')
                tenant_id = token.get('org_id')
                is_ministry_staff = token.get('is_ministry_staff', False)
            except Exception as e:
                logger.debug(f"Failed to decode JWT token in middleware: {e}")

        # 2. Fall back to explicit X-* headers if not found in JWT
        if tenant_id is None:
            header_tenant = request.headers.get('X-Tenant-ID')
            if header_tenant:
                try:
                    tenant_id = int(header_tenant)
                except ValueError:
                    pass

        if user_id is None:
            header_user = request.headers.get('X-User-ID')
            if header_user:
                try:
                    user_id = int(header_user)
                except ValueError:
                    pass

        if not is_ministry_staff:
            header_ministry = request.headers.get('X-Is-Ministry-Staff', 'false')
            is_ministry_staff = header_ministry.lower() == 'true'

        # 3. Fall back to session if still not set
        if tenant_id is None:
            tenant_id = request.session.get('tenant_id')
        if user_id is None:
            user_id = request.session.get('user_id')
        if not is_ministry_staff:
            is_ministry_staff = request.session.get('is_ministry_staff', False)

        # Set contextvars (and database session variables)
        set_current_tenant_id(tenant_id)
        set_current_user_id(user_id)
        set_is_ministry_staff(is_ministry_staff)
