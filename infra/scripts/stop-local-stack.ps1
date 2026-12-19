# Stop local WorkSphere background services cleanly
$ErrorActionPreference = "SilentlyContinue"
$Root = Resolve-Path "$PSScriptRoot\..\.."
$PgBin = "C:\Program Files\PostgreSQL\18\bin"
$PgData = "$Root\data\pg18"

Get-CimInstance Win32_Process | Where-Object {
  ($_.CommandLine -match "worksphere") -or ($_.CommandLine -match "uvicorn app.main:app")
} | ForEach-Object {
  Stop-Process -Id $_.ProcessId -Force
}

if (Test-Path "$PgData\PG_VERSION") {
  & "$PgBin\pg_ctl.exe" -D $PgData stop -m fast | Out-Null
}
Write-Host "Stopped local WorkSphere services." -ForegroundColor Yellow
