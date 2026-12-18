@echo off
chcp 65001 >nul
title AntiCensor Add-ons
setlocal
set "EXPECTED_SHA256=8C08CD53735B52441D3EF26F69401CE3605E3EA1FCAA3E298B0A6F3D4D082144"
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
set "URL=https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/main/tools/install.ps1"
set "TMPDIR=%TEMP%\ac-install-%RANDOM%-%RANDOM%"
set "PS1=%TMPDIR%\install.ps1"
mkdir "%TMPDIR%" >nul 2>&1
if errorlevel 1 goto fail
echo Скачиваю установщик...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -UseBasicParsing '%URL%' -OutFile '%PS1%'; Unblock-File '%PS1%' } catch { Write-Host ('Не удалось скачать: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
if not exist "%PS1%" goto fail
:verify
powershell -NoProfile -ExecutionPolicy Bypass -Command "$h=(Get-FileHash -LiteralPath '%PS1%' -Algorithm SHA256).Hash; if ($h -ne '%EXPECTED_SHA256%') { Write-Host 'SHA-256 install.ps1 не совпадает.' -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "INSTALL_EXIT=%ERRORLEVEL%"
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
exit /b %INSTALL_EXIT%
:fail
echo.
echo Не удалось скачать install.ps1. Проверьте интернет и запустите заново.
if defined TMPDIR rmdir "%TMPDIR%" >nul 2>&1
pause
exit /b 1
