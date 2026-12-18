import pytest

from accounts.models import Membership, MembershipGroup, PermissionGroup
from core.context import set_current_tenant_id
from tests.test_operations import api_for, operations_world, tenant_headers


pytestmark = pytest.mark.django_db


@pytest.mark.parametrize('endpoint,payload', [
    ('suppliers', {'name': 'Supplier'}),
    ('warehouses', {'name': 'Warehouse'}),
    ('supply-items', {'name': 'Item', 'code': 'CAT-1', 'unit': 'box'}),
])
def test_supply_catalog_lifecycle(operations_world, endpoint, payload):
    org = operations_world['organization_a']
    client, headers = api_for(operations_world['user_a']), tenant_headers(org)
    url = f'/api/operations/{endpoint}/'
    response = client.post(url, payload, format='json', **headers)
    assert response.status_code == 201, response.data
    detail = f"{url}{response.data['id']}/"
    for active in (False, True):
        response = client.patch(detail, {'is_active': active}, format='json', **headers)
        assert response.status_code == 200, response.data
        assert response.data['is_active'] is active
    assert client.delete(detail, **headers).status_code == 204
    assert client.patch(detail, {'is_active': True}, format='json', **headers).status_code == 404
    other = api_for(operations_world['user_b'])
    assert other.delete(detail, **tenant_headers(operations_world['organization_b'])).status_code == 404


def test_permission_group_restores_permissions(operations_world):
    org = operations_world['organization_a']
    set_current_tenant_id(org.pk)
    membership = Membership.objects.get(user=operations_world['user_a'], organization=org)
    membership.extra_permissions = {**membership.extra_permissions, 'permissions.manage': True}
    membership.save(update_fields=['extra_permissions'])
    client, headers = api_for(operations_world['user_a']), tenant_headers(org)
    url = '/api/auth/permission-groups/'
    permissions = {'clinical.view': True}
    response = client.post(url, {'name': 'Lifecycle test', 'permissions': permissions}, format='json', **headers)
    assert response.status_code == 201, response.data
    pk = response.data['id']
    detail = f'{url}{pk}/'
    response = client.patch(detail, {'is_active': False}, format='json', **headers)
    assert response.status_code == 200, response.data
    group = PermissionGroup.objects.get(pk=pk)
    assert group.permissions == {} and group.disabled_permissions == permissions
    response = client.patch(detail, {'is_active': True}, format='json', **headers)
    assert response.status_code == 200, response.data
    group.refresh_from_db()
    assert group.permissions == permissions and group.disabled_permissions == {}
    assert client.delete(detail, **headers).status_code == 204


def test_surgery_room_lifecycle(operations_world):
    org = operations_world['organization_a']
    client, headers = api_for(operations_world['user_a']), tenant_headers(org)
    url = '/api/operations/surgery-rooms/'
    response = client.post(url, {'name': 'Room', 'department': operations_world['department_a'].pk},
                           format='json', **headers)
    assert response.status_code == 201, response.data
    detail = f"{url}{response.data['id']}/"
    for active in (False, True):
        response = client.patch(detail, {'is_active': active}, format='json', **headers)
        assert response.status_code == 200, response.data
        assert response.data['is_active'] is active
    assert client.delete(detail, **headers).status_code == 204
    assert client.patch(detail, {'is_active': True}, format='json', **headers).status_code == 404


def test_inactive_group_grants_no_permissions_and_cannot_be_newly_assigned(operations_world):
    org = operations_world['organization_a']
    set_current_tenant_id(org.pk)
    member = Membership.objects.get(user=operations_world['user_a'], organization=org)
    member.extra_permissions = {'memberships.manage': True}
    member.save(update_fields=['extra_permissions'])
    group = PermissionGroup.objects.create(organization=org, name='Inactive test', is_active=False)
    client, headers = api_for(operations_world['user_a']), tenant_headers(org)
    response = client.patch(f'/api/auth/memberships/{member.pk}/', {'permission_group_ids': [group.pk]},
                            format='json', **headers)
    assert response.status_code == 400
    group.permissions = {'clinical.view': True}
    group.save(update_fields=['permissions'])
    MembershipGroup.objects.create(membership=member, permission_group=group)
    assert not member.get_effective_permissions().get('clinical.view')
