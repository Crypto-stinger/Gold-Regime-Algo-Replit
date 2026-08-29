$ErrorActionPreference = "Stop"

if ($env:DATABASE_URL -notmatch '^postgres(?:ql)?://(?<user>[^:]+):(?<pass>[^@]+)@(?<host>127\.0\.0\.1|localhost):(?<port>\d+)/(?<db>[^?]+)') {
  if (-not $env:DATABASE_URL) {
    $env:SKIP_DB_INIT = "true"
  }
  return
}

$docker = Get-Command docker -ErrorAction SilentlyContinue
if (-not $docker) {
  Write-Host "Docker was not found; continuing without local Postgres auto-start."
  return
}

$dbUser = $Matches.user
$dbPass = [uri]::UnescapeDataString($Matches.pass)
$dbPort = $Matches.port
$dbName = $Matches.db
$containerName = "gold-regime-lab-postgres"

docker version --format "{{.Server.Version}}" *> $null
if ($LASTEXITCODE -ne 0) {
  $dockerDesktop = @(
    "$env:LOCALAPPDATA\Programs\Docker\Docker\Docker Desktop.exe",
    "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
  ) | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
  if ($dockerDesktop) {
    Write-Host "Starting Docker Desktop for local Postgres..."
    Start-Process -FilePath $dockerDesktop -WindowStyle Hidden
  }
  $deadline = (Get-Date).AddSeconds(90)
  do {
    Start-Sleep -Seconds 3
    docker version --format "{{.Server.Version}}" *> $null
  } while ($LASTEXITCODE -ne 0 -and (Get-Date) -lt $deadline)
}

if ($LASTEXITCODE -ne 0) {
  Write-Host "Docker is not ready; continuing. Database-backed features may fail."
  return
}

$existing = docker ps -a --format "{{.Names}}" | Where-Object { $_ -eq $containerName }
if ($existing) {
  docker start $containerName *> $null
} else {
  $portBusy = Get-NetTCPConnection -LocalPort ([int]$dbPort) -ErrorAction SilentlyContinue
  if ($portBusy) {
    Write-Host "Port $dbPort is already in use; assuming local Postgres is already available."
    return
  }

  Write-Host "Creating local Postgres container for Gold Regime Lab..."
  docker run --name $containerName `
    -e POSTGRES_USER=$dbUser `
    -e POSTGRES_PASSWORD=$dbPass `
    -e POSTGRES_DB=$dbName `
    -p "${dbPort}:5432" `
    -v goldregimelab-restored-2026-08-25_gold-regime-lab-postgres-data:/var/lib/postgresql/data `
    -d postgres:16-alpine *> $null
}

$deadline = (Get-Date).AddSeconds(45)
do {
  docker exec $containerName pg_isready -U $dbUser -d $dbName *> $null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "Local Postgres ready on port $dbPort."
    return
  }
  Start-Sleep -Seconds 2
} while ((Get-Date) -lt $deadline)

Write-Host "Local Postgres container did not become ready in time; the dashboard may report DB errors."
