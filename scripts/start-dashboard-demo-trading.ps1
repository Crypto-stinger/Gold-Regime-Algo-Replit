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
$env:STARTUP_JOBS = "enabled"
$env:BOT_EXECUTION_MODE = "demo"
$env:CTRADER_ENABLED = "true"
$env:CTRADER_AUTO_TRADE = "true"
$env:CTRADER_IS_LIVE = "false"
$env:PORT = if ($env:PORT) { $env:PORT } else { "5000" }

& (Join-Path $root "scripts\start-local-postgres.ps1")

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
Write-Host "Starting Gold Regime Lab DEMO TRADING at http://localhost:$($env:PORT)"
Write-Host "Local auth bypass: AUTH_MODE=disabled"
Write-Host "Broker mode: cTrader DEMO auto-connect enabled, live account mode forced off"
Write-Host "Press Ctrl+C in this window to stop it."
Write-Host ""

& $pnpm exec tsx server/index.ts
