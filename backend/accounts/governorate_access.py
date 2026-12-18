from accounts.models import MinistryGovernorateScope

SCOPE_PERMISSIONS = {
    'facilities.view', 'facilities.create', 'facilities.update', 'facilities.delete', 'statistics.view',
    'managers.view', 'managers.assign', 'managers.revoke',
    'professionals.view', 'licenses.view', 'licenses.create', 'licenses.update',
    'licenses.verify', 'licenses.suspend', 'licenses.revoke',
    'registry.view', 'registry.create', 'registry.update', 'registry.link', 'audit.view',
}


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
