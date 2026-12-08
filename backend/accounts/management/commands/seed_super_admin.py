import os
from getpass import getpass

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import Membership, MembershipGroup, User
from accounts.permission_presets import seed_permission_groups


class Command(BaseCommand):
    help = 'Create or promote a ministry super administrator and seed permission presets.'

    def add_arguments(self, parser):
        parser.add_argument('--email', required=True)
        parser.add_argument('--username', required=True)
        parser.add_argument('--full-name')

    @transaction.atomic
    def handle(self, *args, **options):
        groups = seed_permission_groups()
        email = User.objects.normalize_email(options['email'])
        username = options['username']
        full_name = options['full_name'] or username
        user = User.objects.filter(email=email).first()

        if user is None:
            password = os.environ.get('DJANGO_SUPERUSER_PASSWORD')
            if not password:
                if not self.stdin.isatty():
                    raise CommandError(
                        'Set DJANGO_SUPERUSER_PASSWORD or run this command interactively.'
                    )
                password = getpass('Super administrator password: ')
                confirmation = getpass('Confirm password: ')
                if password != confirmation:
                    raise CommandError('The passwords do not match.')
            if not password:
                raise CommandError('The password cannot be empty.')
            user = User.objects.create_superuser(
                email=email,
                username=username,
                full_name=full_name,
                password=password,
            )
        else:
            user.is_ministry_staff = True
            user.is_superuser = True
            user.is_active = True
            user.save(update_fields=['is_ministry_staff', 'is_superuser', 'is_active', 'updated_at'])

        admin_group = groups['facility_admin']
        memberships = Membership.objects.filter(
            user=user,
            is_active=True,
            deleted_at__isnull=True,
        )
        for membership in memberships:
            MembershipGroup.objects.get_or_create(
                membership=membership,
                permission_group=admin_group,
            )
        self.stdout.write(
            self.style.SUCCESS(
                f'Super administrator {user.email} is ready; full-access preset assigned '
                f'to {memberships.count()} active membership(s).'
            )
        )
