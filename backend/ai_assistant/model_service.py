import json
import re
from urllib.parse import urlsplit, urlunsplit
from urllib.request import Request, urlopen

from django.conf import settings

from accounts.permission_presets import MODEL_PERMISSIONS
from .models import AIModelAccess, AIModelConfiguration

MODEL_NAME = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$')


def model_permissions(user):
    if not user.is_ministry_staff:
        return {}
    grants = AIModelAccess.objects.filter(user=user).values_list('permissions', flat=True).first() or {}
    groups = user.model_permission_groups.filter(is_active=True, deleted_at__isnull=True)
    for permissions in groups.values_list('permissions', flat=True):
        grants.update({code: True for code in MODEL_PERMISSIONS if permissions.get(code) is True})
    return {code: True for code in MODEL_PERMISSIONS if grants.get(code) is True} if grants.get('ai_models.view') is True else {}


def valid_model_name(value):
    return isinstance(value, str) and bool(MODEL_NAME.fullmatch(value)) and '..' not in value


def remote_model_name(name):
    tag = canonical_name(name).rsplit(':', 1)[-1].lower()
    return tag == 'cloud' or tag.endswith('-cloud')


def canonical_name(name):
    return name if ':' in name.rsplit('/', 1)[-1] else name + ':latest'


def active_model():
    return AIModelConfiguration.objects.filter(pk=1).values_list('active_model', flat=True).first() or settings.OLLAMA_MODEL


def ollama_url(path):
    url = urlsplit(settings.OLLAMA_URL)
    return urlunsplit((url.scheme, url.netloc, path, '', ''))


def ollama_request(path, payload=None, method=None, timeout=10):
    body = json.dumps(payload).encode('utf-8') if payload is not None else None
    request = Request(ollama_url(path), data=body, headers={'Content-Type': 'application/json'}, method=method)
    return urlopen(request, timeout=timeout)


def installed_models():
    with ollama_request('/api/tags') as response:
        data = json.loads(response.read().decode('utf-8'))
    if not isinstance(data, dict) or not isinstance(data.get('models'), list):
        raise ValueError('Invalid model list')
    return [model for model in data['models'] if isinstance(model, dict) and isinstance(model.get('name'), str)]


def is_local_model(name):
    if remote_model_name(name):
        return False
    with ollama_request('/api/show', {'model': name}) as response:
        details = json.loads(response.read().decode('utf-8'))
    return isinstance(details, dict) and not details.get('remote_model') and not details.get('remote_host')
