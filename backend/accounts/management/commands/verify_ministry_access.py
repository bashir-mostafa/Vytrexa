import json

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from rest_framework.test import APIClient
from core.models import Governorate


class Command(BaseCommand):
    help = 'Check demo ministry access against current configured permissions using read-only API requests.'

    def handle(self, *args, **options):
        if not settings.DEBUG or settings.IS_PRODUCTION:
            raise CommandError('Development only.')
        catalog = settings.BASE_DIR / 'frontend' / 'src' / 'data' / 'demoAccounts.json'
        accounts = json.loads(catalog.read_text(encoding='utf-8'))
        failures = []
        checks = 0
        endpoints = {
            '/api/ministry/facilities/': 'facilities.view',
            '/api/ministry/statistics/districts/': 'statistics.view',
            '/api/ministry/professionals/': 'professionals.view',
            '/api/ministry/licenses/': 'licenses.view',
            '/api/ministry/medical-specialties/': 'specialties.view',
            '/api/ministry/facility-types/': 'facility_types.view',
            '/api/auth/audit-logs/': 'audit.view',
            '/api/patients/national-registry/': 'registry.view',
        }
        for account in accounts:
            if account['kind'] not in ('ministry', 'super'):
                continue
            client = APIClient()
            login = client.post('/api/auth/login/', {
                'email': account['email'], 'password': account['password'],
            }, format='json')
            if login.status_code != 200 or 'access' not in login.data:
                failures.append(f"{account['key']}: login {login.status_code}")
                continue
            client.credentials(HTTP_AUTHORIZATION='Bearer ' + login.data['access'])
            profile = client.post('/api/auth/me/', {}, format='json')
            if profile.status_code != 200:
                failures.append(f"{account['key']}: profile {profile.status_code}")
                continue
            data = profile.data
            scopes = data.get('governorate_permissions', {})
            permissions = {key for values in scopes.values() for key, enabled in values.items() if enabled is True}
            superuser = data.get('is_superuser', False)
            for path, permission in endpoints.items():
                expected = superuser or permission in permissions
                params = {'page_size': 1}
                if permission == 'registry.view':
                    params['search'] = 'VYTREXA-ACCESS-CHECK-NOMATCH'
                if permission == 'statistics.view':
                    names = [name for name, values in scopes.items() if values.get(permission) is True]
                    governorates = Governorate.objects.filter(is_active=True)
                    if not superuser:
                        governorates = governorates.filter(name__in=names)
                    governorate = governorates.first()
                    if governorate:
                        params['governorate'] = governorate.pk
                response = client.get(path, params)
                # The facility tree returns an empty list when no scope is granted.
                empty_tree = path == '/api/ministry/facilities/' and response.status_code == 200 and response.data == []
                if expected and response.status_code != 200 or not expected and response.status_code != 403 and not empty_tree:
                    failures.append(f"{account['key']}: {path} expected {'allow' if expected else 'deny'}, got {response.status_code}")
                if permission == 'facilities.view' and not superuser and response.status_code == 200:
                    allowed = {name for name, values in scopes.items() if values.get(permission) is True}
                    pending = list(response.data)
                    while pending:
                        node = pending.pop()
                        if node.get('governorate') not in allowed:
                            failures.append(f"{account['key']}: facility outside permitted governorates")
                            break
                        pending.extend(node.get('children', []))
                checks += 1
            if not superuser:
                forbidden = client.get('/api/patients/', {'page_size': 1})
                if forbidden.status_code != 403:
                    failures.append(f"{account['key']}: individual patient access returned {forbidden.status_code}")
                checks += 1
                outside = Governorate.objects.filter(is_active=True).exclude(
                    name__in=[name for name, values in scopes.items() if values.get('statistics.view') is True]
                ).first()
                if outside:
                    forbidden = client.get('/api/ministry/statistics/districts/', {'governorate': outside.pk})
                    if forbidden.status_code != 403:
                        failures.append(f"{account['key']}: out-of-scope statistics returned {forbidden.status_code}")
                    checks += 1
            self.stdout.write(f"{account['key']}: profile OK, {len(scopes)} governorates")
        if failures:
            raise CommandError('\n'.join(failures))
        self.stdout.write(self.style.SUCCESS(f'{checks} ministry endpoint checks passed.'))
