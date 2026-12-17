import os
import shutil
import subprocess
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = 'Restore a PostgreSQL database from a custom-format dump.'

    def add_arguments(self, parser):
        parser.add_argument('backup')
        parser.add_argument('--yes', action='store_true')

    def handle(self, *args, **options):
        if not options['yes']:
            raise CommandError('Restoration replaces database data. Re-run with --yes after taking a backup.')
        pg_restore = shutil.which('pg_restore')
        if not pg_restore:
            raise CommandError('pg_restore was not found. Install PostgreSQL client tools first.')
        backup = Path(options['backup']).resolve()
        if not backup.is_file():
            raise CommandError(f'Backup does not exist: {backup}')
        env = os.environ.copy(); env['PGPASSWORD'] = os.getenv('DB_PASSWORD', '')
        command = [pg_restore, '--clean', '--if-exists', '--no-owner', '-h', os.getenv('DB_HOST', 'localhost'), '-p', os.getenv('DB_PORT', '5432'), '-U', os.getenv('DB_USER', 'postgres'), '-d', os.getenv('DB_NAME', 'vytrexa'), str(backup)]
        result = subprocess.run(command, env=env, capture_output=True, text=True)
        if result.returncode:
            raise CommandError(result.stderr.strip() or 'Database restore failed.')
        self.stdout.write(self.style.SUCCESS(f'Database restored from: {backup}'))
