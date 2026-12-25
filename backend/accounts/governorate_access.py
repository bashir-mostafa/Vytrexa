from accounts.models import MinistryGovernorateScope

SCOPE_PERMISSIONS = {
    'facilities.view', 'facilities.create', 'facilities.update', 'facilities.delete', 'statistics.view',
    'managers.view', 'managers.assign', 'managers.revoke',
    'professionals.view', 'licenses.view', 'licenses.create', 'licenses.update',
    'specialties.view', 'specialties.create', 'specialties.update',
    'licenses.verify', 'licenses.suspend', 'licenses.revoke',
    'registry.view', 'registry.create', 'registry.update', 'registry.link', 'audit.view',
    'users.view', 'users.manage', 'users.password.reset',
    'permissions.view', 'permissions.manage', 'facility_types.view', 'facility_types.create',
    'facility_types.update', 'facility_types.delete',
}


def can_manage_user(actor, target, permission):
    if actor.is_superuser:
        return True
    if target.is_superuser or (target.is_ministry_staff and target.pk != actor.pk):
        return False
    if actor.is_ministry_staff:
        allowed = allowed_governorates(actor, permission)
        if target.pk == actor.pk:
            return bool(allowed)
        from core.models import Organization
        return bool(target.organization_id and Organization.objects.filter(
            pk=target.organization_id, governorate__in=allowed or [], deleted_at__isnull=True,
        ).exists())
    from core.context import get_current_tenant_id
    from accounts.models import Membership
    tenant = get_current_tenant_id()
    membership = Membership.objects.filter(
        user=actor, organization_id=tenant, is_active=True, deleted_at__isnull=True,
    ).first() if tenant else None
    return bool(membership and target.organization_id == tenant and membership.get_effective_permissions().get(permission))


def allowed_governorates(user, permission):
    if user.is_superuser:
        return None
    scopes = MinistryGovernorateScope.objects.filter(
        user=user, is_active=True, governorate__is_active=True,
    ).values_list('governorate__name', 'permissions')
    return [name for name, permissions in scopes if permissions.get(permission) is True]


def require_governorate(user, permission, name):
    from rest_framework.exceptions import PermissionDenied
    allowed = allowed_governorates(user, permission)
    if allowed is not None and name not in allowed:
        raise PermissionDenied('لا تملك الصلاحية في هذه المحافظة.')
