@echo off
setlocal
title AntiCensor diagnostics
echo AntiCensor diagnostics
echo.
echo Before continuing, reproduce the silent replacement if possible,
echo then pause Spotify and press any key here.
echo The report includes your Windows username and local file paths.
echo It does not collect Spotify console logs.
pause

set "OUT=%USERPROFILE%\Desktop\AntiCensor-diagnostics-%RANDOM%"
mkdir "%OUT%" >nul 2>&1

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$out=$env:OUT; $ErrorActionPreference='SilentlyContinue';" ^
  "$report=Join-Path $out 'report.txt';" ^
  "'AntiCensor diagnostics' | Set-Content $report -Encoding UTF8;" ^
  "('Collected: '+(Get-Date -Format o)) | Add-Content $report;" ^
  "('User: '+$env:USERNAME) | Add-Content $report;" ^
  "'' | Add-Content $report;" ^
  "'== Versions ==' | Add-Content $report;" ^
  "try { ('Spotify process: '+(Get-Process Spotify | Select-Object -First 1 -ExpandProperty Path)) | Add-Content $report } catch { 'Spotify process: not running' | Add-Content $report };" ^
  "try { ('Spotify file version: '+(Get-Item (Get-Process Spotify | Select-Object -First 1 -ExpandProperty Path)).VersionInfo.FileVersion) | Add-Content $report } catch {};" ^
  "try { ('Spicetify: '+((& spicetify --version 2>&1) -join ' ')) | Add-Content $report } catch { 'Spicetify: not found in PATH' | Add-Content $report };" ^
  "('Windows: '+[Environment]::OSVersion.VersionString+' '+(Get-CimInstance Win32_OperatingSystem).Caption) | Add-Content $report;" ^
  "'' | Add-Content $report;" ^
  "'== Spicetify config ==' | Add-Content $report;" ^
  "$ini=Join-Path $env:APPDATA 'spicetify\config-xpui.ini'; if(Test-Path $ini){ Get-Content $ini | Where-Object {$_ -match '^(\s*extensions\s*=|\s*spotify_path\s*=|\s*prefs_path\s*=)'} | Add-Content $report } else { 'config-xpui.ini: not found' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== Installed extensions ==' | Add-Content $report;" ^
  "$ext=Join-Path $env:LOCALAPPDATA 'spicetify\Extensions'; if(Test-Path $ext){ Get-ChildItem $ext -File | Where-Object {$_.Name -match 'AntiCensor|anticensor'} | ForEach-Object { ('{0} | {1} bytes | {2}' -f $_.FullName,$_.Length,$_.LastWriteTime) | Add-Content $report; (Get-FileHash $_.FullName -Algorithm SHA256).Hash+'  '+$_.Name | Add-Content $report } } else { 'Extensions directory: not found' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== AntiCensor markers ==' | Add-Content $report;" ^
  "$main=Join-Path $ext 'AntiCensor.js'; if(Test-Path $main){ $text=Get-Content $main -Raw; foreach($marker in @('window.__AC_CORE','window.__AC_UI','window.__AC_INDEX','SPOTIFY_MATCHES','ac-track-toggle','ac-swap','data-ac-replacement')) { ('{0}: {1}' -f $marker,$text.Contains($marker)) | Add-Content $report }; ('Embedded index entries: '+([regex]::Matches($text,'\{id:').Count)) | Add-Content $report } else { 'AntiCensor.js: not found' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== Relevant local logs ==' | Add-Content $report;" ^
  "$roots=@((Join-Path $env:APPDATA 'Spotify\Users'),(Join-Path $env:LOCALAPPDATA 'spicetify')); foreach($root in $roots){ if(Test-Path $root){ Get-ChildItem $root -Recurse -File -Include '*.log','*.txt' | Where-Object {$_.Length -lt 5MB} | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object { ('{0} | {1} bytes | {2}' -f $_.FullName,$_.Length,$_.LastWriteTime) | Add-Content $report } } };" ^
  "'' | Add-Content $report;" ^
  "'== Source connectivity sample ==' | Add-Content $report;" ^
  "$urls=@('https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/README.md','https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json','https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/README.md','https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json'); foreach($url in $urls){ try { $r=Invoke-WebRequest $url -Method Head -TimeoutSec 15 -UseBasicParsing; ($r.StatusCode.ToString()+' '+$url) | Add-Content $report } catch { ('ERROR '+$url+' | '+$_.Exception.Message) | Add-Content $report } };" ^
  "'This report includes Windows username and local paths; it does not collect Spotify console logs.' | Add-Content $report;" ^
  "Compress-Archive -Path (Join-Path $out '*') -DestinationPath ($out+'.zip') -Force;" ^
  "Write-Host ''; Write-Host ('Created: '+$out+'.zip') -ForegroundColor Green"

echo.
echo Diagnostics finished.
echo Send the ZIP file from your Desktop:
echo %OUT%.zip
pause
endlocal
