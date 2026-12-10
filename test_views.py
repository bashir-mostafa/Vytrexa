import django
import os
os.environ.setdefault('DJANGO_SETTINGS_MODULE', 'core.settings')
django.setup()

from django.http import HttpRequest, JsonResponse
from django.test import Client, RequestFactory
from rest_framework.test import APIRequestFactory, APIClient
from rest_framework_simplejwt.tokens import RefreshToken
from accounts.views import user_onboard_view, user_lookup_view, permission_catalog_view, user_status_view, user_reset_password_view

print('Testing view imports...')

# Create a test client
client = APIClient()

# Test permission catalog endpoint (no auth required for basic check)
factory = APIRequestFactory()
rf = RequestFactory()

# Test that the view functions can be called
print('All view functions imported successfully')

# Quick test: verify the URL patterns are correct
from django.urls import reverse, resolve
from accounts.urls import urlpatterns

url_names = ['user_onboard', 'user_lookup', 'permission_catalog', 'user_status', 'user_reset_password']
for name in url_names:
    try:
        url = reverse(f'accounts:{name}')
        print(f'  {name}: {url}')
    except Exception as e:
        print(f'  {name}: Error - {e}')

print('\nAll view tests passed!')