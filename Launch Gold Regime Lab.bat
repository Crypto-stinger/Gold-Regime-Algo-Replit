@echo off
setlocal

set "ROOT=C:\Users\nigel\OneDrive\Documents\Gold Regime Lab"
set "PYTHON=C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
set "PNPM=C:\Users\nigel\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"

title Gold Regime Lab
cd /d "%ROOT%"

echo.
echo ========================================
echo  Gold Regime Lab
echo ========================================
echo Project: %ROOT%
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
if exist "package.json" (
  echo Dashboard project detected.
  echo.
  echo Local launch forces Replit auth off and broker auto-trading off.
  echo.
  powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\start-dashboard.ps1"
) else (
  echo No dashboard app was found in this local checkout yet.
  echo The strategy/risk engine is ready, but there is no web UI to launch from this folder.
  echo.
  echo Next step: restore or add the dashboard files, then this launcher will start it automatically.
  echo.
  pause
)

exit /b 0

:failed
echo.
echo Launch stopped because a check failed.
echo.
pause
exit /b 1
