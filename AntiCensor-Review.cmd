@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\author\start.ps1"
if errorlevel 1 goto end
echo.
echo Each 4-digit PIN is valid once for 5 minutes. Keep this window private.
echo Open AntiCensor settings in Spotify to connect developer mode.
echo Run this file again for new codes.
start "" "http://127.0.0.1:47833/"
:end
pause
