import json
from uuid import uuid4

import pytest
from django.db import connection
from rest_framework.test import APIClient

from accounts.models import Membership, User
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
    assert profile.data['membership_id'] is None
