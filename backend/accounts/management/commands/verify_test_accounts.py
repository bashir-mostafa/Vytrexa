import json

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from rest_framework.test import APIClient


class Command(BaseCommand):
    help = 'Verify development test accounts through the login and profile APIs.'

    def handle(self, *args, **options):
        if not settings.DEBUG or settings.IS_PRODUCTION:
            raise CommandError('Test account verification is for development only.')
        catalog = settings.BASE_DIR / 'frontend' / 'src' / 'data' / 'demoAccounts.json'
        accounts = json.loads(catalog.read_text(encoding='utf-8'))
        failures = []
        for account in accounts:
            client = APIClient()
            login = client.post('/api/auth/login/', {
                'email': account['email'], 'password': account['password'],
            }, format='json')
            if login.status_code != 200 or 'access' not in login.data:
                failures.append(f"{account['email']}: login {login.status_code}")
                continue
            client.credentials(HTTP_AUTHORIZATION=f"Bearer {login.data['access']}")
            profile = client.post('/api/auth/me/', {}, format='json')
            if profile.status_code != 200:
                failures.append(f"{account['email']}: profile {profile.status_code}")
                continue
            data = profile.data
            kind = account['kind']
            if ((kind == 'super' and not data.get('is_superuser'))
                    or (kind == 'ministry' and not data.get('governorate_permissions'))
                    or (kind == 'facility' and not data.get('active_organization_id'))
                    or (kind == 'patient' and not data.get('is_patient_portal'))):
                failures.append(f"{account['email']}: unexpected access context")
                continue
            self.stdout.write(f"OK {account['email']}")
        if failures:
            raise CommandError('\n'.join(failures))
        self.stdout.write(self.style.SUCCESS(f'{len(accounts)} accounts verified.'))
