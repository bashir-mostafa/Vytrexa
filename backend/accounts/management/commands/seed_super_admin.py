import os
import sys
from getpass import getpass

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import Membership, MembershipGroup, User
from accounts.permission_presets import seed_permission_groups
from core.context import set_current_user_id, set_is_ministry_staff


class Command(BaseCommand):
    help = 'Create or promote a ministry super administrator and seed permission presets.'

    def add_arguments(self, parser):
        parser.add_argument('--email', required=True)
        parser.add_argument('--username', required=True)
        parser.add_argument('--full-name')
        parser.add_argument('--department-id', type=int, required=False, default=None,
                            help='Department ID to assign the super admin (optional)')

    @transaction.atomic
    def handle(self, *args, **options):
        groups = seed_permission_groups()
        email = User.objects.normalize_email(options['email'])
        username = options['username']
        full_name = options['full_name'] or username
        department_id = options.get('department_id')
        user = User.objects.filter(email=email).first()

        if user is None:
            password = os.environ.get('DJANGO_SUPERUSER_PASSWORD')
            if not password:
                # Try to get password from interactive mode or env
                password_env = os.environ.get('DJANGO_SUPERUSER_PASSWORD')
                if password_env:
                    password = password_env
                else:
                    # Read from stdin if available
                    try:
                        import select
                        import termios
                        import tty
                        password = getpass('Super administrator password: ')
                    except Exception:
                        raise CommandError(
                            'Set DJANGO_SUPERUSER_PASSWORD environment variable or run interactively.'
                        )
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

        # RLS policies permit ministry administration when the current user
        # context identifies this freshly created/promoted ministry account.
        set_current_user_id(user.pk)
        set_is_ministry_staff(True)

        # Assign facility_admin permission group to all active memberships
        admin_group = groups['facility_admin']
        memberships = Membership.objects.filter(
            user=user,
            is_active=True,
            deleted_at__isnull=True,
        )
        for membership in memberships:
            # Update department if provided
            if department_id is not None:
                try:
                    from core.models import Department
                    dept = Department.objects.filter(id=department_id).first()
                    if dept:
                        membership.department = dept
                        membership.save(update_fields=['department'])
                except Exception:
                    pass
            MembershipGroup.objects.get_or_create(
                membership=membership,
                permission_group=admin_group,
            )

        # Also ensure the user has an organization membership if needed
        # For super admin, ensure they have a primary membership
        if not memberships.exists():
            # Create a default ministry membership
            from core.models import Organization
            # Try to get or create HQ organization
            org, _ = Organization.objects.get_or_create(
                name='HQ',
                org_type='hq',
                defaults={'is_active': True}
            )
            membership = Membership.objects.create(
                user=user,
                organization=org,
                is_active=True,
                is_primary=True,
            )
            if department_id is not None:
                try:
                    from core.models import Department
                    dept = Department.objects.filter(id=department_id).first()
                    if dept:
                        membership.department = dept
                        membership.save(update_fields=['department'])
                except Exception:
                    pass
            # Assign admin group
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
