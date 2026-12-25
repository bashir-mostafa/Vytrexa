from rest_framework.permissions import BasePermission
from core.context import get_current_tenant_id, get_is_ministry_staff
from accounts.models import Membership


class IsModuleEnabled(BasePermission):
    """
    Permission class to check if a specific module is enabled for the active organization.
    Views can define `required_module` attribute.
    """
    
    def has_permission(self, request, view):
        required_module = getattr(view, 'required_module', None)
        if not required_module:
            return True
        
        # Ministry staff bypass organization module checks
        if get_is_ministry_staff() or (request.user and request.user.is_authenticated and (request.user.is_ministry_staff or request.user.is_superuser)):
            return True
            
        tenant_id = get_current_tenant_id()
        if not tenant_id and request.user and request.user.is_authenticated:
            tenant_id = getattr(request.user, 'organization_id', None)
            
        if not tenant_id:
            return False
            
        # Get active organization enabled_modules
        from core.models import Organization
        try:
            org = Organization.objects.get(id=tenant_id)
            enabled_modules = org.enabled_modules or {}
            return enabled_modules.get(required_module) is True
        except Organization.DoesNotExist:
            return False


class HasOrgPermission(BasePermission):
    """
    Permission class checking if user has a required permission within the active organization.
    Views can define `required_permission` attribute.
    Effective permissions = permission_group permissions + membership.extra_permissions.
    """
    
    def has_permission(self, request, view):
        if not request.user or not request.user.is_authenticated:
            return False
            
        if not request.user.is_active or request.user.deleted_at is not None:
            return False
        if request.user.is_superuser:
            return True
            
        required_permission = getattr(view, 'required_permission', None)
        if not required_permission:
            return True

        if request.user.is_ministry_staff:
            from accounts.governorate_access import allowed_governorates
            return bool(allowed_governorates(request.user, required_permission))
            
        tenant_id = get_current_tenant_id()
        if not tenant_id:
            tenant_id = getattr(request.user, 'organization_id', None)
            
        if not tenant_id:
            return False
            
        try:
            membership = Membership.objects.filter(
                user=request.user,
                organization_id=tenant_id,
                is_active=True,
                deleted_at__isnull=True
            ).first()
            
            if not membership:
                return False
                
            effective_perms = membership.get_effective_permissions()
            return bool(effective_perms.get(required_permission, False))
        except Exception:
            return False


class DenyMinistryIndividualAccess(BasePermission):
    """Keep regulatory users on aggregate ministry APIs only.

    Superusers retain their explicit system-administration bypass; ordinary
    ministry accounts are denied even when their JWT contains an org_id.
    """

    message = 'Ministry accounts may access aggregate regulatory data only; individual records are prohibited.'

    def has_permission(self, request, view):
        user = request.user
        return not bool(
            user
            and user.is_authenticated
            and user.is_ministry_staff
            and not user.is_superuser
        )
