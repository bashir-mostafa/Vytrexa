param([string]$Time = '02:00', [int]$KeepDays = 30)
$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$backupScript = Join-Path $projectRoot 'scripts\backup-database.ps1'
$taskName = 'Vytrexa Database Backup'
$action = New-ScheduledTaskAction -Execute 'PowerShell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$backupScript`" -OutputDir `"$projectRoot\backups`" -KeepDays $KeepDays" -WorkingDirectory $projectRoot
$trigger = New-ScheduledTaskTrigger -Daily -At ([datetime]::Parse($Time))
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Description 'Daily compressed backup of the Vytrexa PostgreSQL database.' -Force | Out-Null
Write-Host "Installed daily task '$taskName' at $Time."
