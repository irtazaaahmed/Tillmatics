@echo off
rem Detached dev-server launcher: keeps logs outside the project folder so the
rem dev server runs independently of the terminal that started it.
rem
rem --no-open : start the server WITHOUT auto-opening / auto-refreshing the
rem             browser tab. Open http://localhost:3000 manually instead.
cd /d "%~dp0"
set "DEVLOGDIR=%~dp0..\dev-logs"
if not exist "%DEVLOGDIR%" mkdir "%DEVLOGDIR%"
node scripts\dev-run.mjs --no-open > "%DEVLOGDIR%\dev-server.log" 2> "%DEVLOGDIR%\dev-server.err.log"
