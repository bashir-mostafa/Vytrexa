from uuid import uuid4

import pytest
from django.db import connection
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import AuditLog, Membership, PermissionGroup, User
from core.context import set_current_tenant_id, set_current_user_id, set_is_ministry_staff


pytestmark = pytest.mark.django_db


def create_organization_and_departments(suffix):
    with connection.cursor() as cursor:
        cursor.execute(
            """INSERT INTO organization
               (name, org_type, enabled_modules, is_active, created_at, updated_at, deleted_at)
               VALUES (%s, 'clinic', '{}', TRUE, NOW(), NOW(), NULL) RETURNING id""",
            [f'Access Clinic {suffix}'],
        )
        organization_id = cursor.fetchone()[0]
        department_ids = []
        for index in (1, 2):
            cursor.execute(
                """INSERT INTO department
                   (organization_id, name, code, is_active, created_at, updated_at, deleted_at)
                   VALUES (%s, %s, %s, TRUE, NOW(), NOW(), NULL) RETURNING id""",
                [organization_id, f'Clinic {index}', f'C{index}-{suffix[:6]}'],
            )
            department_ids.append(cursor.fetchone()[0])
    return organization_id, department_ids


def test_onboard_patch_permissions_soft_delete_and_audit():
    suffix = uuid4().hex
    admin = User.objects.create_user(
        email=f'admin-{suffix}@example.test', username=f'admin-{suffix}',
        password='StrongPass!234', full_name='Accounts Admin',
        is_superuser=True, is_ministry_staff=True,
    )
    set_current_user_id(admin.pk)
    set_is_ministry_staff(True)
    organization_id, department_ids = create_organization_and_departments(suffix)
    set_current_tenant_id(organization_id)
    group = PermissionGroup.all_objects.create(
        organization_id=organization_id,
        name=f'Clinicians {suffix[:6]}',
        permissions={'patients.view': True},
    )
    client = APIClient()
    token = AccessToken.for_user(admin)
    token['org_id'] = organization_id
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {token}')

    onboard = client.post('/api/auth/user-onboard/', {
        'full_name': 'Linked Clinician',
        'username': f'clinician-{suffix}',
        'email': f'clinician-{suffix}@example.test',
        'national_id': f'N-{suffix}',
        'password': 'StrongPass!234',
        'organization_id': organization_id,
        'department_ids': department_ids,
        'permission_group_ids': [group.pk],
        'extra_permissions': {'clinical.view': True, 'clinical.update': True},
    }, format='json')
    assert onboard.status_code == 201, onboard.data
    user_id = onboard.data['user']['id']
    membership_id = onboard.data['membership']['id']
    membership = Membership.objects.get(pk=membership_id)
    assert set(membership.departments.values_list('id', flat=True)) == set(department_ids)
    assert membership.get_effective_permissions()['clinical.update'] is True

    update = client.patch(f'/api/auth/memberships/{membership_id}/', {
        'department_ids': [department_ids[1]],
        'permission_group_ids': [],
        'extra_permissions': {'audit.view': True},
        'is_active': False,
    }, format='json')
    assert update.status_code == 200, update.data
    membership.refresh_from_db()
    assert list(membership.departments.values_list('id', flat=True)) == [department_ids[1]]
    assert membership.get_effective_permissions() == {}

    deleted = client.patch(f'/api/auth/users/{user_id}/status/', {
        'deleted_at': '2026-12-15T12:00:00Z',
    }, format='json')
    assert deleted.status_code == 200, deleted.data
    target = User.all_objects.get(pk=user_id)
    assert target.deleted_at is not None
    assert target.is_active is False
    assert AuditLog.objects.filter(resource='membership', resource_id=str(membership_id), action='UPDATE').exists()
    assert AuditLog.objects.filter(resource='user', resource_id=str(user_id), action='DELETE').exists()
