$ErrorActionPreference = "Stop"

$root = "C:\Users\nigel\OneDrive\Documents\Gold Regime Lab"
$pnpm = "C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"
$nodeBin = "C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
$envPath = Join-Path $root ".env"

Set-Location $root
$env:PATH = "$nodeBin;$env:PATH"

if (Test-Path -LiteralPath $envPath) {
  Get-Content -LiteralPath $envPath | ForEach-Object {
    $line = $_.Trim()
    if ($line.Length -eq 0 -or $line.StartsWith("#") -or -not $line.Contains("=")) {
      return
    }
    $key, $value = $line.Split("=", 2)
    $key = $key.Trim()
    $value = $value.Trim().Trim('"').Trim("'")
    if ($key -match '^[A-Za-z_][A-Za-z0-9_]*$') {
      Set-Item -Path "Env:$key" -Value $value
    }
  }
}

$env:NODE_ENV = "development"
$env:AUTH_MODE = "disabled"
$env:STARTUP_JOBS = "disabled"
$env:BOT_EXECUTION_MODE = "observe"
$env:CTRADER_ENABLED = "false"
$env:CTRADER_AUTO_TRADE = "false"
$env:CTRADER_IS_LIVE = "false"
$env:PORT = if ($env:PORT) { $env:PORT } else { "5000" }

if (-not $env:DATABASE_URL) {
  $env:SKIP_DB_INIT = "true"
}

if ($env:DATABASE_URL -match '^postgres(?:ql)?://(?<user>[^:]+):(?<pass>[^@]+)@(?<host>127\.0\.0\.1|localhost):(?<port>\d+)/(?<db>[^?]+)') {
  $docker = Get-Command docker -ErrorAction SilentlyContinue
  if ($docker) {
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

    if ($LASTEXITCODE -eq 0) {
      $existing = docker ps -a --format "{{.Names}}" | Where-Object { $_ -eq $containerName }
      if ($existing) {
        docker start $containerName *> $null
      } else {
        $portBusy = Get-NetTCPConnection -LocalPort ([int]$dbPort) -ErrorAction SilentlyContinue
        if (-not $portBusy) {
          Write-Host "Creating local Postgres container for Gold Regime Lab..."
          docker run --name $containerName `
            -e POSTGRES_USER=$dbUser `
            -e POSTGRES_PASSWORD=$dbPass `
            -e POSTGRES_DB=$dbName `
            -p "${dbPort}:5432" `
            -v goldregimelab-restored-2026-08-25_gold-regime-lab-postgres-data:/var/lib/postgresql/data `
            -d postgres:16-alpine *> $null
        }
      }

      $deadline = (Get-Date).AddSeconds(45)
      do {
        docker exec $containerName pg_isready -U $dbUser -d $dbName *> $null
        if ($LASTEXITCODE -eq 0) {
          Write-Host "Local Postgres ready on port $dbPort."
          break
        }
        Start-Sleep -Seconds 2
      } while ((Get-Date) -lt $deadline)
    } else {
      Write-Host "Docker is not ready; continuing. The dashboard will run, but database-backed features may fail."
    }
  }
}

if (-not (Test-Path -LiteralPath "node_modules")) {
  Write-Host "Installing dashboard dependencies. This can take a few minutes the first time..."
  & $pnpm install
  if ($LASTEXITCODE -ne 0) {
    Write-Host "Approving required dependency build scripts and retrying install..."
    & $pnpm approve-builds --all
    & $pnpm install
  }
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}

Write-Host ""
Write-Host "Starting Gold Regime Lab at http://localhost:$($env:PORT)"
Write-Host "Local auth bypass: AUTH_MODE=disabled"
Write-Host "Broker auto-trading forced off: CTRADER_AUTO_TRADE=false"
Write-Host "Press Ctrl+C in this window to stop it."
Write-Host ""

& $pnpm exec tsx server/index.ts
