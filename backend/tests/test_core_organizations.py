import json
from uuid import uuid4

import pytest
from django.db import connection
from rest_framework.test import APIClient

from accounts.models import AuditLog, Membership, PermissionGroup, User
from core.context import set_current_tenant_id, set_current_user_id
from core.models import Department, Organization

pytestmark = pytest.mark.django_db


def create_organization(name, org_type='clinic', enabled_modules=None):
    with connection.cursor() as cursor:
        cursor.execute(
            """
            INSERT INTO organization
                (name, org_type, enabled_modules, is_active, deleted_at, created_at, updated_at)
            VALUES (%s, %s, %s::jsonb, true, NULL, NOW(), NOW())
            """,
            [name, org_type, json.dumps(enabled_modules or {})],
        )
        cursor.execute("SELECT currval(pg_get_serial_sequence('organization', 'id'))")
        organization_id = cursor.fetchone()[0]
    return Organization(id=organization_id, name=name, org_type=org_type)


def set_rls_tenant(organization_id):
    set_current_tenant_id(organization_id)
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT set_config('app.current_tenant_id', %s, true)",
            [str(organization_id)],
        )


def login(client, user, password):
    response = client.post(
        '/api/auth/login/',
        {'email': user.email, 'password': password},
        format='json',
    )
    assert response.status_code == 200, response.data
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {response.data['access']}")
    return response.data


def test_user_can_list_and_switch_between_member_organizations():
    set_current_tenant_id(None)
    set_current_user_id(None)
    suffix = uuid4().hex
    first = create_organization(
        f'Portal Clinic {suffix[:8]}',
        enabled_modules={'patients': True, 'clinical': True},
    )
    second = create_organization(
        f'Portal Hospital {suffix[:8]}',
        org_type='hospital',
        enabled_modules={'pharmacy': True},
    )
    user = User.objects.create(
        username=f'portal-user-{suffix}',
        email=f'portal-user-{suffix}@example.test',
        full_name='Portal User',
        organization=first,
    )
    user.set_password('portal-password-123')
    user.save()
    for organization in (first, second):
        set_rls_tenant(organization.pk)
        Membership.objects.create(
            user=user,
            organization=organization,
            is_active=True,
            is_primary=organization.pk == first.pk,
        )
    set_rls_tenant(first.pk)
    Department.objects.create(
        organization=first,
        name='Portal Primary Care',
        code=f'PC-{suffix[:8]}',
    )

    client = APIClient()
    login(client, user, 'portal-password-123')
    organizations = client.get('/api/core/organizations/')

    assert organizations.status_code == 200
    assert [item['id'] for item in organizations.data] == [first.pk, second.pk]
    assert organizations.data[0]['enabled_modules'] == {
        'patients': True,
        'clinical': True,
    }
    departments = client.get('/api/core/departments/')
    assert departments.status_code == 200
    assert [item['name'] for item in departments.data] == ['Portal Primary Care']

    switched = client.post(
        '/api/auth/switch-org/',
        {'organization_id': second.pk},
        format='json',
    )
    assert switched.status_code == 200, switched.data
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {switched.data['access']}")
    profile = client.post('/api/auth/me/')

    assert profile.status_code == 200
    assert profile.data['active_organization_id'] == second.pk
    assert profile.data['membership_id'] is not None


def test_ministry_staff_can_choose_an_active_tenant_without_membership():
    set_current_tenant_id(None)
    set_current_user_id(None)
    suffix = uuid4().hex
    first = create_organization(f'Ministry Base {suffix[:8]}', org_type='hq')
    second = create_organization(
        f'Ministry Target {suffix[:8]}',
        org_type='hospital',
        enabled_modules={'patients': True},
    )
    user = User.objects.create(
        username=f'ministry-user-{suffix}',
        email=f'ministry-user-{suffix}@example.test',
        full_name='Ministry User',
        organization=first,
        is_ministry_staff=True,
    )
    user.set_password('ministry-password-123')
    user.save()

    client = APIClient()
    login(client, user, 'ministry-password-123')
    organizations = client.get('/api/core/organizations/')
    assert organizations.status_code == 200
    assert {item['id'] for item in organizations.data} >= {first.pk, second.pk}

    switched = client.post(
        '/api/auth/switch-org/',
        {'organization_id': second.pk},
        format='json',
    )
    assert switched.status_code == 200, switched.data
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {switched.data['access']}")
    profile = client.post('/api/auth/me/')

    assert profile.status_code == 200
    assert profile.data['active_organization_id'] == second.pk


def test_ministry_staff_can_list_memberships_within_rls_scope():
    set_current_tenant_id(None)
    set_current_user_id(None)
    suffix = uuid4().hex
    organization_a = create_organization(f'Ministry Membership A {suffix[:8]}')
    organization_b = create_organization(f'Ministry Membership B {suffix[:8]}')
    admin = User.objects.create(
        username=f'ministry-membership-admin-{suffix}',
        email=f'ministry-membership-admin-{suffix}@example.test',
        full_name='Ministry Membership Admin',
        organization=organization_a,
        is_ministry_staff=True,
    )
    admin.set_password('ministry-membership-password-123')
    admin.save()
    member = User.objects.create(
        username=f'membership-member-{suffix}',
        email=f'membership-member-{suffix}@example.test',
        full_name='Membership User',
    )
    set_rls_tenant(organization_a.pk)
    membership_a = Membership.objects.create(
        user=member,
        organization=organization_a,
        extra_permissions={'memberships.manage': True},
    )
    set_rls_tenant(organization_b.pk)
    Membership.objects.create(
        user=member,
        organization=organization_b,
        extra_permissions={'memberships.manage': True},
    )

    client = APIClient()
    login(client, admin, 'ministry-membership-password-123')
    response = client.get('/api/auth/memberships/')

    assert response.status_code == 200, response.data
    assert [item['id'] for item in response.data] == [membership_a.pk]


def test_membership_groups_can_be_edited_and_memberships_are_soft_deleted():
    set_current_tenant_id(None)
    set_current_user_id(None)
    suffix = uuid4().hex
    organization = create_organization(f'Membership Edit {suffix[:8]}')
    admin = User.objects.create(
        username=f'membership-editor-{suffix}',
        email=f'membership-editor-{suffix}@example.test',
        full_name='Membership Editor',
        organization=organization,
    )
    admin.set_password('membership-editor-password-123')
    admin.save()
    target_user = User.objects.create(
        username=f'membership-target-{suffix}',
        email=f'membership-target-{suffix}@example.test',
        full_name='Membership Target',
    )
    set_rls_tenant(organization.pk)
    Membership.objects.create(
        user=admin,
        organization=organization,
        extra_permissions={'memberships.manage': True},
    )
    membership = Membership.objects.create(
        user=target_user,
        organization=organization,
        extra_permissions={'patients.view': True},
    )
    group = PermissionGroup.objects.create(
        organization=organization,
        name=f'Clinician {suffix[:8]}',
        permissions={'clinical.view': True},
    )
    set_current_tenant_id(None)

    client = APIClient()
    login(client, admin, 'membership-editor-password-123')
    updated = client.patch(
        f'/api/auth/memberships/{membership.pk}/',
        {
            'extra_permissions': {'patients.view': True, 'clinical.update': True},
            'permission_group_ids': [group.pk],
        },
        format='json',
    )
    assert updated.status_code == 200, updated.data
    assert updated.data['permission_groups'][0]['permission_group'] == group.pk
    assert updated.data['effective_permissions']['clinical.view'] is True
    assert AuditLog.objects.filter(
        organization_id=organization.pk,
        resource='membership',
        resource_id=str(membership.pk),
        action='UPDATE',
    ).exists()

    deleted = client.delete(f'/api/auth/memberships/{membership.pk}/')
    assert deleted.status_code == 204
    membership.refresh_from_db()
    assert membership.is_active is False
    assert membership.deleted_at is not None
    assert AuditLog.objects.filter(
        organization_id=organization.pk,
        resource='membership',
        resource_id=str(membership.pk),
        action='DELETE',
    ).exists()


def test_organization_user_can_list_only_active_tenant_memberships():
    set_current_tenant_id(None)
    set_current_user_id(None)
    suffix = uuid4().hex
    organization_a = create_organization(f'User Membership A {suffix[:8]}')
    organization_b = create_organization(f'User Membership B {suffix[:8]}')
    user = User.objects.create(
        username=f'membership-user-{suffix}',
        email=f'membership-user-{suffix}@example.test',
        full_name='Organization Membership User',
        organization=organization_a,
    )
    user.set_password('organization-membership-password-123')
    user.save()
    member = User.objects.create(
        username=f'membership-peer-{suffix}',
        email=f'membership-peer-{suffix}@example.test',
        full_name='Organization Membership Peer',
    )
    set_rls_tenant(organization_a.pk)
    membership_a = Membership.objects.create(
        user=member,
        organization=organization_a,
        extra_permissions={'memberships.manage': True},
    )
    set_rls_tenant(organization_b.pk)
    Membership.objects.create(
        user=member,
        organization=organization_b,
        extra_permissions={'memberships.manage': True},
    )
    set_rls_tenant(organization_a.pk)
    Membership.objects.create(
        user=user,
        organization=organization_a,
        extra_permissions={'memberships.manage': True},
        is_primary=True,
    )

    client = APIClient()
    login(client, user, 'organization-membership-password-123')
    response = client.get('/api/auth/memberships/')

    assert response.status_code == 200, response.data
    assert {item['id'] for item in response.data} == {
        membership_a.pk,
        user.memberships.get(organization=organization_a).pk,
    }
