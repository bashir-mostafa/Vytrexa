import json

from django.conf import settings
from django.db import transaction
from django.core.management.base import BaseCommand, CommandError

from accounts.management.commands.seed_test_accounts import MINISTRY_SCOPES, FACILITY_GROUPS
from accounts.models import User, Membership, MinistryGovernorateScope
from accounts.governorate_access import SCOPE_PERMISSIONS
from core.context import (get_current_tenant_id, get_current_user_id, get_is_ministry_staff,
                          restore_context, set_current_user_id, set_current_tenant_id, set_is_ministry_staff)


class Command(BaseCommand):
    help = 'Read the development account permissions and compare them with the demo catalog.'

    def add_arguments(self, parser):
        parser.add_argument('--fix-patient-memberships', action='store_true')

    @transaction.atomic
    def handle(self, **options):
        if not settings.DEBUG or settings.IS_PRODUCTION:
            raise CommandError('Development only.')
        entries = json.loads((settings.BASE_DIR / 'frontend/src/data/demoAccounts.json').read_text('utf8'))
        old = get_current_tenant_id(), get_current_user_id(), get_is_ministry_staff()
        try:
            admin = User.objects.filter(is_superuser=True, is_active=True).first()
            if not admin:
                raise CommandError('No administrator.')
            set_current_user_id(admin.pk)
            set_is_ministry_staff(True)
            for entry in entries:
                set_current_user_id(admin.pk)
                set_is_ministry_staff(True)
                set_current_tenant_id(None)
                key = entry['key']
                user = User.objects.filter(email__iexact=entry['email']).first()
                if not user:
                    self.stdout.write(f'{key}: MISSING')
                    continue
                issues = []
                if not user.is_active or user.deleted_at:
                    issues.append('inactive')
                if user.is_superuser != (entry['kind'] == 'super'):
                    issues.append('superuser flag mismatch')
                if user.is_ministry_staff != (entry['kind'] in ('super', 'ministry')):
                    issues.append('ministry flag mismatch')
                scopes = list(MinistryGovernorateScope.objects.filter(
                    user=user, is_active=True, governorate__is_active=True
                ).values_list('governorate__name', 'permissions'))
                if key in MINISTRY_SCOPES:
                    names, expected = MINISTRY_SCOPES[key]
                    actual = {name: {p for p, v in perms.items() if v is True} for name, perms in scopes}
                    if set(actual) != set(names) or any(actual.get(n) != expected for n in names):
                        issues.append('scope differs from seed')
                if user.organization_id:
                    set_current_tenant_id(user.organization_id)
                memberships = Membership.objects.filter(user=user, is_active=True, deleted_at__isnull=True)
                if key == 'patient' and options['fix_patient_memberships']:
                    count = memberships.update(is_active=False, is_primary=False)
                    self.stdout.write(f'Patient memberships disabled: {count}')
                groups = []
                permissions = set()
                for member in memberships:
                    groups.extend(member.membership_groups.filter(permission_group__is_active=True,
                        permission_group__deleted_at__isnull=True).values_list('permission_group__name', flat=True))
                    permissions.update(k for k, v in member.get_effective_permissions().items() if v is True)
                if entry['kind'] == 'facility' and not memberships.exists():
                    issues.append('no active membership')
                if entry['kind'] in ('ministry', 'patient') and memberships.exists():
                    issues.append('unexpected facility membership')
                invalid = {p for _, perms in scopes for p, v in perms.items() if v is True} - SCOPE_PERMISSIONS
                if invalid:
                    issues.append('unknown scope permissions: ' + ','.join(sorted(invalid)))
                scope_summary = '; '.join(n + '=' + ','.join(sorted(p for p, v in perms.items() if v is True))
                                          for n, perms in scopes)
                self.stdout.write(f'{key}: flags={user.is_superuser}/{user.is_ministry_staff} '
                                  f'groups={groups} scopes=[{scope_summary}] '
                                  f'permissions={",".join(sorted(permissions))} issues={issues}')
        finally:
            restore_context(*old)
