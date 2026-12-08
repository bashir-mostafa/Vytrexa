from django.core.management.base import BaseCommand
from django.db import transaction

from accounts.permission_presets import seed_permission_groups


class Command(BaseCommand):
    help = 'Create or refresh Vytrexa global role and permission presets.'

    @transaction.atomic
    def handle(self, *args, **options):
        groups = seed_permission_groups()
        self.stdout.write(
            self.style.SUCCESS(f'Seeded {len(groups)} global permission groups.')
        )
