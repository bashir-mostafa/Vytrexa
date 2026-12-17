import os
import shutil
import subprocess
from datetime import datetime
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError


class Command(BaseCommand):
    help = 'Create a compressed PostgreSQL backup for Vytrexa.'

    def add_arguments(self, parser):
        parser.add_argument('--output-dir', default=os.getenv('BACKUP_DIR', '../backups'))

    def handle(self, *args, **options):
        pg_dump = shutil.which('pg_dump')
        if not pg_dump:
            raise CommandError('pg_dump was not found. Install PostgreSQL client tools first.')
        output_dir = Path(options['output_dir']).resolve()
        output_dir.mkdir(parents=True, exist_ok=True)
        filename = output_dir / f"vytrexa_{datetime.now().strftime('%Y%m%d_%H%M%S')}.dump"
        env = os.environ.copy()
        env['PGPASSWORD'] = os.getenv('DB_PASSWORD', '')
        command = [pg_dump, '-Fc', '-h', os.getenv('DB_HOST', 'localhost'), '-p', os.getenv('DB_PORT', '5432'), '-U', os.getenv('DB_USER', 'postgres'), '-d', os.getenv('DB_NAME', 'vytrexa'), '-f', str(filename)]
        result = subprocess.run(command, env=env, capture_output=True, text=True)
        if result.returncode:
            raise CommandError(result.stderr.strip() or 'Database backup failed.')
        self.stdout.write(self.style.SUCCESS(f'Backup created: {filename}'))
