@echo off
setlocal
title AntiCensor diagnostics
echo AntiCensor diagnostics
echo.
echo Before continuing, reproduce the silent replacement if possible,
echo then pause Spotify and press any key here.
echo The report includes your Windows username and local file paths.
echo It does not collect Spotify console logs.
echo Extension names and supplied track information are included.
pause
set "TRACK="
set /p "TRACK=Problem Spotify track link or name (optional): "

for /f "usebackq delims=" %%D in (`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"`) do set "DESKTOP=%%D"
set "OUT=%DESKTOP%\AntiCensor-diagnostics-%RANDOM%"
mkdir "%OUT%" >nul 2>&1
if errorlevel 1 (echo Could not create report folder. & pause & exit /b 1)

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
  "$spice=Get-Command spicetify -ErrorAction SilentlyContinue | Select-Object -First 1; $exe=if($spice){$spice.Source}else{Join-Path $env:LOCALAPPDATA 'spicetify\spicetify.exe'}; if(Test-Path $exe){ try { ('Spicetify: '+((& $exe --version 2>&1) -join ' ')) | Add-Content $report } catch { 'Spicetify version unavailable' | Add-Content $report } } else { 'Spicetify: executable not found' | Add-Content $report };" ^
  "('Windows: '+[Environment]::OSVersion.VersionString+' '+(Get-CimInstance Win32_OperatingSystem).Caption) | Add-Content $report;" ^
  "'' | Add-Content $report;" ^
  "'== Spicetify config ==' | Add-Content $report;" ^
  "$ini=Join-Path $env:APPDATA 'spicetify\config-xpui.ini'; if(Test-Path $ini){ Get-Content $ini | Where-Object {$_ -match '^(\s*extensions\s*=|\s*spotify_path\s*=|\s*prefs_path\s*=)'} | Add-Content $report } else { 'config-xpui.ini: not found' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== Configured extensions ==' | Add-Content $report;" ^
  "$configured=$null; if(Test-Path $ini){ $configured=Get-Content $ini | Where-Object {$_ -match '^\s*extensions\s*='} | Select-Object -First 1 }; if($null -ne $configured){ $configured | Add-Content $report; ('Configured names: '+(($configured -replace '^\s*extensions\s*=','').Trim())) | Add-Content $report } else { 'No extensions entry found in config' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== Installed extension files ==' | Add-Content $report;" ^
  "$ext=Join-Path $env:LOCALAPPDATA 'spicetify\Extensions'; if(Test-Path $ext){ $files=Get-ChildItem $ext -File | Where-Object {$_.Extension -in @('.js','.mjs','.css')}; if($files){ foreach($file in $files){ ('{0} | {1} bytes | {2}' -f $file.Name,$file.Length,$file.LastWriteTime) | Add-Content $report; ((Get-FileHash $file.FullName -Algorithm SHA256).Hash+'  '+$file.Name) | Add-Content $report } } else { 'No JS/MJS/CSS extension files found' | Add-Content $report } } else { 'Extensions directory: not found' | Add-Content $report };" ^
  "$other=Join-Path $env:APPDATA 'spicetify\Extensions'; if(Test-Path $other){ ('Additional extension directory: '+$other) | Add-Content $report; Get-ChildItem $other -File | Where-Object {$_.Extension -in @('.js','.mjs','.css')} | ForEach-Object { ('{0} | {1} bytes | SHA256 {2}' -f $_.Name,$_.Length,(Get-FileHash $_.FullName -Algorithm SHA256).Hash) | Add-Content $report } };" ^
  "'' | Add-Content $report;" ^
  "'== AntiCensor markers ==' | Add-Content $report;" ^
  "$main=Join-Path $ext 'AntiCensor.js'; if(Test-Path $main){ $text=Get-Content $main -Raw; foreach($marker in @('window.__AC_CORE','window.__AC_UI','window.__AC_INDEX','SPOTIFY_MATCHES','ac-track-toggle','ac-swap','data-ac-replacement')) { ('{0}: {1}' -f $marker,$text.Contains($marker)) | Add-Content $report }; ('Embedded index entries: '+([regex]::Matches($text,'\{id:').Count)) | Add-Content $report } else { 'AntiCensor.js: not found' | Add-Content $report };" ^
  "if($text){ $build=[regex]::Match($text,'BUILD_VERSION=\x22(\d{14}-\d+)\x22'); if($build.Success){ ('Embedded database version: '+$build.Groups[1].Value) | Add-Content $report } };" ^
  "'' | Add-Content $report; '== Applied extension files ==' | Add-Content $report;" ^
  "$applied=Join-Path $env:APPDATA 'spicetify\CustomApps\xpui'; if(Test-Path $applied){ Get-ChildItem $applied -Recurse -File -Filter 'AntiCensor*.js' | ForEach-Object { ('{0} | {1} bytes | SHA256 {2}' -f $_.FullName,$_.Length,(Get-FileHash $_.FullName -Algorithm SHA256).Hash) | Add-Content $report } } else { 'Standard applied xpui directory not found' | Add-Content $report };" ^
  "'' | Add-Content $report;" ^
  "'== Relevant local logs ==' | Add-Content $report;" ^
  "$roots=@((Join-Path $env:APPDATA 'Spotify\Users'),(Join-Path $env:LOCALAPPDATA 'spicetify')); foreach($root in $roots){ if(Test-Path $root){ Get-ChildItem $root -Recurse -File -Include '*.log','*.txt' | Where-Object {$_.Length -lt 5MB} | Sort-Object LastWriteTime -Descending | Select-Object -First 10 | ForEach-Object { ('{0} | {1} bytes | {2}' -f $_.FullName,$_.Length,$_.LastWriteTime) | Add-Content $report } } };" ^
  "'' | Add-Content $report;" ^
  "'== Source connectivity sample ==' | Add-Content $report;" ^
  "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $urls=@('https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/main/data/index.json','https://cdn.jsdelivr.net/gh/Kochan29k/spotify-anticensor-addons@main/data/index.json','https://api.github.com/repos/Kochan29k/spotify-anticensor-addons/contents/data/index.json','https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/103844888','https://raw.githubusercontent.com/fcensor-data/FkCensorData_20/refs/heads/main/tracks/103602381'); foreach($url in $urls){ try { $req=[Net.HttpWebRequest]::Create($url); $req.UserAgent='AntiCensor-Diagnostics'; $req.Timeout=15000; $req.ReadWriteTimeout=15000; if($url -like '*/tracks/*'){$req.AddRange(0,0)}; $resp=$req.GetResponse(); try { ('HTTP {0} | type {1} | length {2} | {3}' -f [int]$resp.StatusCode,$resp.ContentType,$resp.ContentLength,$url) | Add-Content $report; if($url -like '*data/index.json' -and $resp.ContentLength -ge 0 -and $resp.ContentLength -lt 65536){$reader=New-Object IO.StreamReader($resp.GetResponseStream()); try { ('Response: '+$reader.ReadToEnd()) | Add-Content $report } finally {$reader.Dispose()} } } finally { $resp.Close() } } catch { ('ERROR '+$url+' | '+$_.Exception.Message) | Add-Content $report } };" ^
  "'This report includes Windows username and local paths; it does not collect Spotify console logs.' | Add-Content $report;" ^
  "@(('Problem track: '+$env:TRACK),'Please also describe the approximate time, whether the replacement slider was muted or at zero, and how to reproduce the issue.') | Set-Content (Join-Path $out 'problem.txt') -Encoding UTF8;" ^
  "@('Spotify console diagnostics (optional):','1. Run spicetify enable-devtools in PowerShell. Spotify may restart.','2. In Spotify press Ctrl+Shift+I and open Console.','3. Reproduce the problem. Find AntiCensor errors and relevant media/network errors.','4. Copy relevant messages to a text file and send separately with this ZIP.','Review messages before sharing: console output can contain private information or tokens.','The BAT does not automatically access or collect the Spotify console.') | Set-Content (Join-Path $out 'console-instructions.txt') -Encoding UTF8;" ^
  "Compress-Archive -Path (Join-Path $out '*') -DestinationPath ($out+'.zip') -Force -ErrorAction Stop;" ^
  "Write-Host ''; Write-Host ('Created: '+$out+'.zip') -ForegroundColor Green"

if errorlevel 1 (echo Diagnostics failed. Check the report folder for partial results. & pause & exit /b 1)
echo.
echo Diagnostics finished.
echo Send the ZIP file from your Desktop:
echo %OUT%.zip
echo Also send the Spotify link to the affected track.
pause
endlocal
