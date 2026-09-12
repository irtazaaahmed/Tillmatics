@echo off
rem Auto-generated runner: installs deps then starts the Next.js dev server detached.
cd /d "%~dp0"
set "STATUS=%~dp0.run-status.log"
set CI=true

echo [1] pnpm install starting... > "%STATUS%"
call pnpm.cmd install >> "%STATUS%" 2>&1
echo [2] pnpm install finished with exit code %ERRORLEVEL% >> "%STATUS%"

echo [3] starting dev server... >> "%STATUS%"
if not exist "..\dev-logs" mkdir "..\dev-logs"
node scripts\dev-run.mjs --no-open > "..\dev-logs\dev-server.log" 2> "..\dev-logs\dev-server.err.log"
echo [4] dev server exited with code %ERRORLEVEL% >> "%STATUS%"