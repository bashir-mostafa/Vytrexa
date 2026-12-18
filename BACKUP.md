# Vytrexa database backup

## Manual backup

From the project root, with Docker running:

Set `PGPASSWORD` in the current environment to the database user's password before running backup or restore. Keep the value out of source control.

```powershell
.\scripts\backup-database.ps1
```

Backups are stored in `backups/` and compressed in PostgreSQL custom format. Files older than 30 days are removed automatically.

## Daily backup on Windows

Run PowerShell as Administrator once:

```powershell
.\scripts\install-backup-task.ps1 -Time '02:00' -KeepDays 30
```

The scheduled task runs every day at the selected time. To remove it:

```powershell
.\scripts\uninstall-backup-task.ps1
```

## Restore

Restoration replaces the database contents. Take a new backup first, then run:

```powershell
.\scripts\restore-database.ps1 -BackupFile '.\backups\vytrexa_YYYYMMDD_HHMMSS.dump'
```

After restoration, run Django migrations and verify login, tenant isolation, and the dashboard.
