import logging
from django.db import transaction, connection
from django.utils.deprecation import MiddlewareMixin
from core.context import set_current_tenant_id, set_current_user_id, set_is_ministry_staff

logger = logging.getLogger(__name__)


class TenantContextMiddleware(MiddlewareMixin):
    """
    Middleware that wraps each request in transaction.atomic() and sets
    transaction-scoped PostgreSQL session variables:
    - app.current_tenant_id
    - app.current_user_id
    - app.is_ministry_staff
    
    Uses SET LOCAL so variables are only valid for the current transaction.
    """

    def process_request(self, request):
        # Extract tenant_id, user_id, and is_ministry_staff from request
        tenant_id = request.headers.get('X-Tenant-ID')
        user_id = request.headers.get('X-User-ID')
        is_ministry_staff = request.headers.get('X-Is-Ministry-Staff', 'false').lower() == 'true'

        # Try to get from session if not in headers
        if not tenant_id:
            tenant_id = request.session.get('tenant_id')
        if not user_id:
            user_id = request.session.get('user_id')
        if not is_ministry_staff:
            is_ministry_staff = request.session.get('is_ministry_staff', False)

        # Set contextvars and automatically sync to PostgreSQL session
        set_current_tenant_id(int(tenant_id) if tenant_id else None)
        set_current_user_id(int(user_id) if user_id else None)
        set_is_ministry_staff(is_ministry_staff)
