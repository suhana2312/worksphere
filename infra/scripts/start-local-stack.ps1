# WorkSphere Full Local Hosting Launcher (Windows PowerShell)
# Starts:
#   1. Isolated project-local PostgreSQL 18 cluster (127.0.0.1:5433) — never touches your system Postgres!
#   2. FastAPI Analytics & AI Service (127.0.0.1:8000)
#   3. Node.js/Express Core API (127.0.0.1:4000)
#   4. Background Queue Worker
#   5. Next.js Production Frontend (127.0.0.1:3000)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path "$PSScriptRoot\..\.."
$PgBin = "C:\Program Files\PostgreSQL\18\bin"
$PgData = "$Root\data\pg18"
$LogDir = "$Root\logs"
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null

# 1. Start local PostgreSQL 18 cluster if not already listening
$pgUp = (Test-NetConnection -ComputerName 127.0.0.1 -Port 5433 -WarningAction SilentlyContinue).TcpTestSucceeded
if (-not $pgUp) {
  if (-not (Test-Path "$PgData\PG_VERSION")) {
    throw "Local PostgreSQL cluster not initialized at $PgData. Run init-local-db first."
  }
  Write-Host "[1/5] Starting local PostgreSQL 18 on port 5433..." -ForegroundColor Cyan
  & "$PgBin\pg_ctl.exe" -D $PgData -l "$LogDir\postgres.log" start | Out-Null
  Start-Sleep -Seconds 2
} else {
  Write-Host "[1/5] PostgreSQL 18 already running on port 5433." -ForegroundColor Green
}

# 2. FastAPI AI & Analytics
Write-Host "[2/5] Starting FastAPI AI & Analytics on http://127.0.0.1:8000..." -ForegroundColor Cyan
Start-Process -FilePath "python" -ArgumentList "-m uvicorn app.main:app --host 127.0.0.1 --port 8000" `
  -WorkingDirectory "$Root\services\ai-analytics" `
  -RedirectStandardOutput "$LogDir\fastapi.out.log" `
  -RedirectStandardError "$LogDir\fastapi.err.log" -WindowStyle Hidden

# 3. Express Core API
Write-Host "[3/5] Starting Express Core API on http://127.0.0.1:4000..." -ForegroundColor Cyan
Start-Process -FilePath "node" -ArgumentList "dist/server.js" `
  -WorkingDirectory "$Root\apps\api" `
  -RedirectStandardOutput "$LogDir\api.out.log" `
  -RedirectStandardError "$LogDir\api.err.log" -WindowStyle Hidden

# 4. Background Queue Worker
Write-Host "[4/5] Starting Background Queue Worker..." -ForegroundColor Cyan
Start-Process -FilePath "node" -ArgumentList "dist/worker.js" `
  -WorkingDirectory "$Root\apps\api" `
  -RedirectStandardOutput "$LogDir\worker.out.log" `
  -RedirectStandardError "$LogDir\worker.err.log" -WindowStyle Hidden

# 5. Next.js Web App
Write-Host "[5/5] Starting Next.js Web App on http://127.0.0.1:3000..." -ForegroundColor Cyan
Start-Process -FilePath "npm.cmd" -ArgumentList "--workspace @worksphere/web run start" `
  -WorkingDirectory "$Root" `
  -RedirectStandardOutput "$LogDir\web.out.log" `
  -RedirectStandardError "$LogDir\web.err.log" -WindowStyle Hidden

Write-Host "`nWorkSphere stack launched! Open http://localhost:3000" -ForegroundColor Green
Write-Host "  - API Docs (Swagger): http://localhost:4000/api/docs"
Write-Host "  - FastAPI Docs:       http://localhost:8000/docs"
Write-Host "  - Metrics:            http://localhost:4000/metrics"
