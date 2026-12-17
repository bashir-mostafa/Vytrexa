param([string]$OutputDir = "backups", [int]$KeepDays = 30)
$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($env:PGPASSWORD)) { throw "Set PGPASSWORD before running this script." }
New-Item -ItemType Directory -Force -Path $OutputDir | Out-Null
$timestamp = Get-Date -Format 'yyyyMMdd_HHmmss'
$file = Join-Path $OutputDir "vytrexa_$timestamp.dump"
docker exec -e PGPASSWORD vytrexa_postgres pg_dump -U vytrexa_app -d vytrexa -Fc -f "/tmp/vytrexa_$timestamp.dump"
docker cp "vytrexa_postgres:/tmp/vytrexa_$timestamp.dump" $file
docker exec vytrexa_postgres rm "/tmp/vytrexa_$timestamp.dump"
Write-Host "Backup created: $file"
Get-ChildItem -LiteralPath $OutputDir -Filter '*.dump' -File | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item -Force
Write-Host "Removed backups older than $KeepDays days."
