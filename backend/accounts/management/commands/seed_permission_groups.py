from django.core.management.base import BaseCommand
from django.db import transaction

from accounts.permission_presets import seed_permission_groups


class Command(BaseCommand):
    help = 'Create missing global role presets without replacing saved permissions.'

    @transaction.atomic
    def handle(self, *args, **options):
        groups = seed_permission_groups()
        self.stdout.write(
            self.style.SUCCESS(f'Seeded {len(groups)} global permission groups.')
        )
