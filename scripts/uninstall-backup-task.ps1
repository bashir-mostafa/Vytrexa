$ErrorActionPreference = 'Stop'
Unregister-ScheduledTask -TaskName 'Vytrexa Database Backup' -Confirm:$false
Write-Host 'Removed the Vytrexa database backup task.'
