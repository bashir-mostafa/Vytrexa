from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import User


ACCOUNTS = (
    ('ministry.north.demo@vytrexa.example', 'demo_ministry_north', 'سارة موظفة الوزارة', 'DemoMinistryNorth!2026'),
    ('ministry.central.demo@vytrexa.example', 'demo_ministry_central', 'أحمد موظف الوزارة', 'DemoMinistryCentral!2026'),
    ('ministry.stats.demo@vytrexa.example', 'demo_ministry_stats', 'ريم موظفة الإحصاءات', 'DemoMinistryStats!2026'),
)


class Command(BaseCommand):
    help = 'Create three non-superuser ministry demo accounts without granting scopes.'

    @transaction.atomic
    def handle(self, *args, **options):
        for email, username, name, password in ACCOUNTS:
            matches = list(User.all_objects.filter(email__iexact=email) | User.all_objects.filter(username=username))
            if matches:
                if len(matches) != 1 or matches[0].email != email or matches[0].username != username:
                    raise CommandError(f'Account identity conflict: {email}')
                user = matches[0]
                if not user.is_ministry_staff or user.is_superuser or not user.is_active or user.deleted_at:
                    raise CommandError(f'Existing account has unexpected status: {email}')
                self.stdout.write(f'Exists: {email} (unchanged)')
                continue
            User.objects.create_user(
                email=email, username=username, full_name=name, password=password,
                is_ministry_staff=True, is_superuser=False, is_active=True,
            )
            self.stdout.write(self.style.SUCCESS(f'Created: {email}'))
