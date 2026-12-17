param([Parameter(Mandatory=$true)][string]$BackupFile)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($env:PGPASSWORD)) { throw "Set PGPASSWORD before running this script." }
if (!(Test-Path -LiteralPath $BackupFile)) { throw "Backup file not found: $BackupFile" }
$name = [IO.Path]::GetFileName($BackupFile)
docker cp $BackupFile "vytrexa_postgres:/tmp/$name"
docker exec -e PGPASSWORD vytrexa_postgres pg_restore --clean --if-exists --no-owner -U vytrexa_app -d vytrexa "/tmp/$name"
docker exec vytrexa_postgres rm "/tmp/$name"
Write-Host "Database restored from: $BackupFile"
