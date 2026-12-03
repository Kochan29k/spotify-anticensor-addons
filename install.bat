@echo off
chcp 65001 >nul
title AntiCensor Add-ons
setlocal
set "URL=https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/main/tools/install.ps1"
set "PS1=%TEMP%\ac-install.ps1"
echo Скачиваю установщик...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -UseBasicParsing '%URL%' -OutFile '%PS1%'; Unblock-File '%PS1%' } catch { Write-Host ('Не удалось скачать: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"
if not exist "%PS1%" goto fail
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
exit /b %ERRORLEVEL%
:fail
echo.
echo Не удалось скачать install.ps1. Проверьте интернет и запустите заново.
pause
exit /b 1
