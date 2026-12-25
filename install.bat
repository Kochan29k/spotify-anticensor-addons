@echo off
chcp 65001 >nul
title AntiCensor Add-ons
setlocal DisableDelayedExpansion
rem Let Windows PowerShell resolve its own modules when launched from pwsh.
set "PSModulePath="
set "EXPECTED_SHA256=E02BC0FA3E6C3DB380344B9C184560C609385FC2C62FF528828094DEE9438552"
set "AC_INSTALL_TMP="
set "PS1=%~dp0tools\install.ps1"
if exist "%PS1%" goto verify
set "URL=https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/v1.3.3/tools/install.ps1"
set "AC_INSTALL_TMP=%TEMP%\ac-install-%RANDOM%-%RANDOM%"
set "PS1=%AC_INSTALL_TMP%\install.ps1"
mkdir "%AC_INSTALL_TMP%" >nul 2>&1
if errorlevel 1 goto fail
echo Скачиваю установщик...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-WebRequest -UseBasicParsing $env:URL -OutFile $env:PS1 -ErrorAction Stop } catch { Write-Host ('Не удалось скачать: ' + $_.Exception.Message) -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
if not exist "%PS1%" goto fail
:verify
powershell -NoProfile -ExecutionPolicy Bypass -Command "$h=(Get-FileHash -LiteralPath $env:PS1 -Algorithm SHA256 -ErrorAction Stop).Hash; if ($h -ne $env:EXPECTED_SHA256) { Write-Host 'SHA-256 install.ps1 не совпадает.' -ForegroundColor Red; exit 1 }"
if errorlevel 1 goto fail
:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%" %*
set "INSTALL_EXIT=%ERRORLEVEL%"
if defined AC_INSTALL_TMP (
  del /q "%PS1%" >nul 2>&1
  rmdir "%AC_INSTALL_TMP%" >nul 2>&1
)
exit /b %INSTALL_EXIT%
:fail
echo.
echo Подготовка установщика прервана. Проверьте сообщение об ошибке выше.
pause
exit /b 1
