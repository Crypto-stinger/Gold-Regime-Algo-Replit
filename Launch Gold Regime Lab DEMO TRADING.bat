@echo off
setlocal

set "ROOT=C:\Users\nigel\OneDrive\Documents\Gold Regime Lab"
set "PYTHON=C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
set "PNPM=C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"

title Gold Regime Lab DEMO TRADING
cd /d "%ROOT%"

echo.
echo ========================================
echo  Gold Regime Lab DEMO TRADING
echo ========================================
echo Project: %ROOT%
echo.
echo This launcher is DEMO ONLY. It keeps CTRADER_IS_LIVE=false,
echo enables startup jobs, and allows cTrader demo auto-connect.
echo.

if not exist ".env" (
  echo WARNING: .env was not found in the project folder.
  echo.
)

if not exist "%PYTHON%" (
  echo ERROR: Bundled Python was not found:
  echo %PYTHON%
  echo.
  pause
  exit /b 1
)

if not exist "%PNPM%" (
  echo ERROR: Bundled pnpm was not found:
  echo %PNPM%
  echo.
  pause
  exit /b 1
)

echo Running no-secrets status check...
"%PYTHON%" -m server.gold_regime_lab.cli status
if errorlevel 1 goto failed

echo.
echo Running strategy and risk-governor tests...
"%PYTHON%" -m unittest discover -s server\__tests__
if errorlevel 1 goto failed

echo.
echo Starting demo-trading dashboard at http://localhost:5000
echo Press Ctrl+C in this window to stop it.
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\start-dashboard-demo-trading.ps1"

exit /b 0

:failed
echo.
echo Launch stopped because a check failed.
echo.
pause
exit /b 1
