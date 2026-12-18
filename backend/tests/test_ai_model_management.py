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
