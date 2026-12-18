from uuid import uuid4

import pytest

from accounts.models import MinistryGovernorateScope, User
from core.models import Governorate, Organization
from core.context import set_is_ministry_staff
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken
from tests.rls_fixtures import fixture_administrator
from tests.test_operations import operations_world


pytestmark = pytest.mark.django_db


def test_accounts_filter_by_facility_and_ministry_governorate(operations_world):
    suffix = uuid4().hex[:8]
    province = Governorate.objects.create(name=f'Province {suffix}')
    org = operations_world['organization_a']
    with fixture_administrator() as admin:
        set_is_ministry_staff(True)
        assert Organization.objects.filter(pk=org.pk).update(governorate=province.name) == 1
        assert Organization.objects.get(pk=org.pk).governorate == province.name
    ministry = User.objects.create(username=f'min-{suffix}', email=f'min-{suffix}@example.test',
                                   full_name='Ministry test', is_ministry_staff=True)
    MinistryGovernorateScope.objects.create(user=ministry, governorate=province, is_active=True)
    with fixture_administrator():
        set_is_ministry_staff(True)
        assert User.all_objects.filter(pk=operations_world['user_a'].pk, memberships__is_active=True,
                                        memberships__organization__governorate=province.name).exists()
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(admin)}')
    response = client.get('/api/auth/users/', {'governorate': province.name})
    assert response.status_code == 200, response.data
    rows = {row['id']: row for row in response.data['results']}
    assert ministry.pk in rows
    assert rows[ministry.pk]['governorate_scopes'] == [province.name]
    assert operations_world['user_a'].pk in rows
    response = client.get('/api/auth/users/', {'governorate': province.name, 'organization_id': org.pk})
    assert response.status_code == 200, response.data
    ids = {row['id'] for row in response.data['results']}
    assert operations_world['user_a'].pk in ids and ministry.pk not in ids


def test_scoped_password_reset_and_permission_dependencies(operations_world):
    suffix = uuid4().hex[:8]
    province = Governorate.objects.create(name=f'Reset {suffix}')
    with fixture_administrator() as admin:
        set_is_ministry_staff(True)
        Organization.objects.filter(pk=operations_world['organization_a'].pk).update(governorate=province.name)
    actor = User.objects.create(username=f'reset-{suffix}', email=f'reset-{suffix}@example.test',
                                full_name='Scoped administrator', is_ministry_staff=True)
    MinistryGovernorateScope.objects.create(user=actor, governorate=province, permissions={
        'users.view': True, 'users.manage': True, 'users.password.reset': True,
    })
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(actor)}')
    target = operations_world['user_a']
    response = client.post(f'/api/auth/users/{target.pk}/reset-password/',
                           {'new_password': 'StrongNewPass!928'}, format='json')
    assert response.status_code == 200, response.data
    target.refresh_from_db()
    assert target.check_password('StrongNewPass!928')
    assert target.must_change_password
    response = client.post(f"/api/auth/users/{operations_world['user_b'].pk}/reset-password/",
                           {'new_password': 'StrongNewPass!928'}, format='json')
    assert response.status_code == 403
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(admin)}')
    response = client.post('/api/auth/permission-groups/', {'name': f'Invalid {suffix}',
                           'permissions': {'users.password.reset': True}}, format='json')
    assert response.status_code == 400
    token = AccessToken.for_user(target)
    token['org_id'] = operations_world['organization_a'].pk
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')
    assert client.get('/api/auth/users/').status_code == 403
    response = client.post('/api/auth/change-password/', {
        'current_password': 'StrongNewPass!928', 'new_password': 'AnotherStrongPass!392',
        'confirm_password': 'AnotherStrongPass!392',
    }, format='json')
    assert response.status_code == 200, response.data
    target.refresh_from_db()
    assert not target.must_change_password
