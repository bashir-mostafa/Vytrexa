import json
from io import BytesIO
from unittest.mock import patch
from uuid import uuid4

import pytest
from rest_framework.test import APIClient
from rest_framework_simplejwt.tokens import AccessToken

from accounts.models import User
from ai_assistant.models import AIModelAccess, AIModelConfiguration
from ai_assistant.model_service import active_model

pytestmark = pytest.mark.django_db


def account(ministry=False, superuser=False):
    suffix = uuid4().hex
    return User.objects.create_user(
        email=f'{suffix}@example.test', username=suffix, password='TestPassword!2026',
        full_name='Test account', is_ministry_staff=ministry, is_superuser=superuser,
    )


def client_for(user):
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f'Bearer {AccessToken.for_user(user)}')
    return client


def test_model_permissions_and_selection():
    admin = account(ministry=True, superuser=True)
    ministry = account(ministry=True)
    local = account()
    admin_client = client_for(admin)
    ministry_client = client_for(ministry)
    assert ministry_client.get('/api/ai/models/').status_code == 403
    assert client_for(local).get('/api/ai/models/').status_code == 403
    assert admin_client.patch('/api/ai/models/access/', {
        'user_id': ministry.pk, 'permissions': {'ai_models.select': True},
    }, format='json').status_code == 400
    assert admin_client.patch('/api/ai/models/access/', {
        'user_id': ministry.pk, 'permissions': {'ai_models.view': True},
    }, format='json').status_code == 200
    assert ministry_client.get('/api/ai/models/access/').status_code == 403
    assert ministry_client.post('/api/ai/models/select/', {'model': 'example'}, format='json').status_code == 403

    AIModelAccess.objects.filter(user=ministry).update(permissions={'ai_models.view': True, 'ai_models.select': True})
    with patch('ai_assistant.model_views.installed_models', return_value=[{'name': 'example:latest', 'size': 42}]), \
            patch('ai_assistant.model_views.is_local_model', return_value=True):
        assert ministry_client.get('/api/ai/models/').status_code == 200
        assert ministry_client.post('/api/ai/models/select/', {'model': 'missing'}, format='json').status_code == 400
        assert ministry_client.post('/api/ai/models/select/', {'model': 'example'}, format='json').status_code == 200
    assert active_model() == 'example'
    assert ministry_client.post('/api/ai/models/delete/', {'model': 'example'}, format='json').status_code == 403
    assert admin_client.post('/api/ai/models/delete/', {'model': 'example:latest'}, format='json').status_code == 400
    assert AIModelConfiguration.objects.get(pk=1).updated_by == ministry


def test_model_pull_stream_requires_manage_permission():
    admin = account(ministry=True, superuser=True)
    client = client_for(admin)
    assert client.post('/api/ai/models/pull/', {'model': '../invalid'}, format='json').status_code == 400
    assert client.post('/api/ai/models/pull/', {'model': 'example:cloud'}, format='json').status_code == 400
    with patch('ai_assistant.model_views.ollama_request', return_value=BytesIO(b'{"status":"success"}\n')):
        response = client.post('/api/ai/models/pull/', {'model': 'example'}, format='json')
        assert response.status_code == 200
        assert json.loads(b''.join(response.streaming_content))['status'] == 'success'


def test_system_group_model_grants_and_dependencies():
    from accounts.models import PermissionGroup
    admin = client_for(account(ministry=True, superuser=True))
    staff = account(ministry=True)
    client = client_for(staff)
    group = PermissionGroup.objects.create(name=uuid4().hex, is_system=True)
    url = f'/api/auth/permission-groups/{group.pk}/'
    payload = {'permissions': {'ai_models.manage': True}, 'model_users': [staff.pk]}
    assert admin.patch(url, payload, format='json').status_code == 400
    payload['permissions']['ai_models.view'] = True
    assert client.patch(url, payload, format='json').status_code in (400, 403)
    assert admin.patch(url, payload, format='json').status_code == 200
    assert client.get('/api/ai/models/downloads/').status_code == 200
    with patch('ai_assistant.model_views.start_download') as start:
        start.return_value.pk = 1
        start.return_value.name = 'example:latest'
        start.return_value.status = 'running'
        start.return_value.layers = {}
        start.return_value.message = ''
        start.return_value.updated_at = None
        assert client.post('/api/ai/models/downloads/', {'model': 'example'}, format='json').status_code == 202
    assert admin.delete(url).status_code == 403
    assert admin.patch(url, {'permissions': {}}, format='json').status_code == 200
    assert client.get('/api/ai/models/downloads/').status_code == 403


def test_disabled_model_group_keeps_edits_without_granting_access():
    admin = client_for(account(ministry=True, superuser=True))
    staff = account(ministry=True)
    client = client_for(staff)
    payload = {'name': uuid4().hex, 'permissions': {'ai_models.view': True}, 'model_users': [staff.pk]}
    response = admin.post('/api/auth/permission-groups/', payload, format='json')
    assert response.status_code == 201
    url = '/api/auth/permission-groups/{}/'.format(response.data['id'])
    assert admin.patch(url, {'is_active': False}, format='json').status_code == 200
    payload['permissions']['ai_models.select'] = True
    assert admin.patch(url, payload, format='json').data['permissions'] == payload['permissions']
    assert client.get('/api/ai/models/downloads/').status_code == 403
    assert admin.patch(url, {'is_active': True}, format='json').status_code == 200
    assert client.get('/api/ai/models/downloads/').status_code == 200


def test_preset_edits_survive_reseeding():
    from accounts.permission_presets import seed_permission_groups
    group = seed_permission_groups()['physician']
    group.permissions = {'clinical.view': True}
    group.save(update_fields=['permissions'])
    refreshed = seed_permission_groups()['physician']
    assert refreshed.pk == group.pk
    assert refreshed.permissions == {'clinical.view': True}
