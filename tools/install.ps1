# Установщик AntiCensor Add-ons: Spotify, Spicetify, расширения и индекс.
# Обычно запускается из install.bat, права администратора запрашиваются сами.
# Параметры для отладки: -SkipSpotify -SkipSpicetify -NoLaunch -NoApply -NoPause
param(
  [switch]$SkipSpotify,
  [switch]$SkipSpicetify,
  [switch]$NoLaunch,
  [switch]$NoApply,
  [switch]$NoPause,
  [string]$Repo = 'Kochan29k/spotify-anticensor-addons'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$raw = "https://raw.githubusercontent.com/$Repo/main"
$zip = "https://codeload.github.com/$Repo/zip/refs/heads/main"
$dst = Join-Path $env:LOCALAPPDATA 'AntiCensorAddons'
$spicetifyDir = Join-Path $env:LOCALAPPDATA 'spicetify'
$spicetify = Join-Path $spicetifyDir 'spicetify.exe'
$ini = Join-Path $env:APPDATA 'spicetify\config-xpui.ini'

trap { Write-Host ("!! " + $_.Exception.Message) -ForegroundColor Red; if (-not $NoPause) { Read-Host 'Enter — закрыть' }; exit 1 }

function Say($t) { Write-Host "== $t" -ForegroundColor Cyan }
function Warn($t) { Write-Host "!! $t" -ForegroundColor Yellow }
function Die($t) { Write-Host "!! $t" -ForegroundColor Red; if (-not $NoPause) { Read-Host 'Enter — закрыть' }; exit 1 }

function Find-Spotify {
  foreach ($p in @(
      (Join-Path $env:APPDATA 'Spotify\Spotify.exe'),
      (Join-Path $env:PROGRAMFILES 'Spotify\Spotify.exe'),
      (Join-Path ${env:ProgramFiles(x86)} 'Spotify\Spotify.exe'))) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  return $null
}

# --- права ---
$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Say 'Запрашиваю права администратора…'
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + $PSCommandPath + '"'))
  foreach ($s in 'SkipSpotify', 'SkipSpicetify', 'NoLaunch', 'NoApply', 'NoPause') {
    if ((Get-Variable $s -ValueOnly)) { $a += "-$s" }
  }
  Start-Process powershell -Verb RunAs -ArgumentList $a
  exit
}

if (-not [Environment]::Is64BitOperatingSystem) { Die 'Нужна 64-битная Windows.' }

Write-Host ''
Say 'AntiCensor Add-ons — установка'
Write-Host 'Spotify будет переустановлен на обычную версию, если сейчас стоит версия из Microsoft Store.'
Write-Host ''

# --- Spotify ---
$spot = Find-Spotify
$store = $null
try { $store = Get-AppxPackage -Name '*Spotify*' -ErrorAction SilentlyContinue } catch {}

if ($spot) {
  Say "Spotify уже установлен: $spot"
} elseif ($SkipSpotify) {
  Say 'Пропускаю Spotify (-SkipSpotify)'
} else {
  if ($store) {
    Warn 'Найдена версия Spotify из Microsoft Store. Spicetify с ней не работает — ставлю обычную версию.'
    Say 'Удаляю версию из Store…'
    try { Get-AppxPackage -Name '*Spotify*' | Remove-AppxPackage -ErrorAction Stop } catch { Warn 'не удалось удалить Store-версию, продолжаю' }
  }
  Say 'Скачиваю установщик Spotify…'
  $setup = Join-Path $env:TEMP 'SpotifySetup.exe'
  try {
    Invoke-WebRequest 'https://download.scdn.co/SpotifySetup.exe' -OutFile $setup -UseBasicParsing
  } catch {
    Say 'Прямая ссылка не открылась, пробую winget…'
    & winget install --id Spotify.Spotify -e --source winget --accept-package-agreements --accept-source-agreements --silent
  }
  if (Test-Path $setup) {
    Say 'Ставлю Spotify (тихий режим, это займёт пару минут)…'
    Start-Process $setup -ArgumentList '/silent' -Wait
  }
  $spot = Find-Spotify
  if (-not $spot) { Die 'Spotify не установился. Поставьте его с spotify.com вручную и запустите установщик снова.' }
}

# --- первый запуск Spotify, чтобы появились файлы клиента ---
$needRun = -not (Test-Path (Join-Path $env:APPDATA 'Spotify\Apps'))
if ($needRun) {
  Say 'Первый запуск Spotify…'
  if ($spot) { Start-Process $spot }
  for ($i = 0; $i -lt 60; $i++) {
    if (Test-Path (Join-Path $env:APPDATA 'Spotify\Apps')) { break }
    Start-Sleep -Seconds 2
  }
}
Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3

# --- Spicetify ---
if (Test-Path $spicetify) {
  Say 'Spicetify уже установлен'
} elseif ($SkipSpicetify) {
  Say 'Пропускаю Spicetify (-SkipSpicetify)'
} else {
  Say 'Ставлю Spicetify…'
  try {
    $inst = Join-Path $env:TEMP 'spicetify-install.ps1'
    Invoke-WebRequest 'https://raw.githubusercontent.com/spicetify/cli/main/install.ps1' -OutFile $inst -UseBasicParsing
    Unblock-File $inst
    & powershell -NoProfile -ExecutionPolicy Bypass -File $inst
  } catch {
    Warn "официальный установщик не сработал ($($_.Exception.Message)), пробую winget…"
    & winget install --id Spicetify.Spicetify -e --source winget --accept-package-agreements --accept-source-agreements --silent
  }
  foreach ($p in @($spicetify, (Join-Path $spicetifyDir 'spicetify.exe'))) { if (Test-Path $p) { $spicetify = $p } }
  if (-not (Test-Path $spicetify)) {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd) { $spicetify = $cmd.Source }
  }
  if (-not (Test-Path $spicetify)) { Die 'Spicetify не установился. Поставьте его с spicetify.app и запустите установщик снова.' }
}

$env:Path = "$spicetifyDir;$env:Path"

# --- конфиг Spicetify ---
New-Item -ItemType Directory -Force (Split-Path -Parent $ini) | Out-Null
if (-not (Test-Path $ini)) {
  [IO.File]::WriteAllLines($ini, @('[Setting]', ''), [Text.UTF8Encoding]::new($false))
}
if (Test-Path $ini) { Copy-Item $ini "$ini.bak-installer" -Force }

function Set-Ini([string]$key, [string]$value) {
  $lines = if (Test-Path $ini) { [IO.File]::ReadAllLines($ini) } else { @() }
  $found = $false
  for ($i = 0; $i -lt $lines.Count; $i++) {
    if ($lines[$i] -match "^\s*$([regex]::Escape($key))\s*=") { $lines[$i] = "$key = $value"; $found = $true }
  }
  if (-not $found) {
    if ($lines -notcontains '[AdditionalOptions]') { $lines += ''; $lines += '[AdditionalOptions]' }
    $lines += "$key = $value"
  }
  [IO.File]::WriteAllLines($ini, $lines, [Text.UTF8Encoding]::new($false))
}

$spotDir = if ($spot) { Split-Path -Parent $spot } else { Join-Path $env:APPDATA 'Spotify' }
Set-Ini 'spotify_path' $spotDir
Set-Ini 'prefs_path' (Join-Path $env:APPDATA 'Spotify\prefs')

$want = @('AntiCensor.js')
$current = @()
if (Test-Path $ini) {
  $line = (Select-String -Path $ini -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
  if ($line) { $current = ($line -replace '^\s*extensions\s*=', '').Split('|') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
}
$current = @($want + @($current | Where-Object { $_ -notin @('AntiCensorBadges.js', 'AntiCensorVolume.js') }) | Select-Object -Unique)
Set-Ini 'extensions' ($current -join '|')
Say "Расширения в конфиге: $($current -join '|')"

# Старые аддоны больше не нужны: вся функциональность собирается в AntiCensor.js.
foreach ($old in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  $oldPath = Join-Path $target $old
  if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
}

# --- файлы репозитория ---
Say 'Скачиваю репозиторий…'
$tmpZip = Join-Path $env:TEMP 'anticensor-addons.zip'
$tmpDir = Join-Path $env:TEMP ('ac-unpack-' + [Guid]::NewGuid().ToString('N'))
Invoke-WebRequest $zip -OutFile $tmpZip -UseBasicParsing
Expand-Archive $tmpZip -DestinationPath $tmpDir -Force
$srcDir = (Get-ChildItem $tmpDir -Directory | Select-Object -First 1).FullName
if (-not $srcDir) { Die 'Не удалось распаковать архив.' }
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
Copy-Item $srcDir $dst -Recurse -Force
Say "Файлы: $dst"

# --- бэкап, сборка индекса, установка расширений ---
Say 'Готовлю Spicetify…'
try { & $spicetify --bypass-admin backup apply } catch { try { & $spicetify --bypass-admin apply } catch { Warn 'spicetify apply не прошёл — проверю ещё раз после установки' } }

Say 'Собираю свежий индекс и ставлю расширения (пара минут)…'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $dst 'tools\refresh.ps1') -RepoUrl $raw
if ($LASTEXITCODE -ne 0) { Die 'Сборка/установка расширений не удалась.' }

if (-not $NoApply) {
  Say 'Применяю патчи Spicetify…'
  & $spicetify --bypass-admin apply
  if ($LASTEXITCODE -ne 0) { Die 'spicetify apply завершился с ошибкой.' }
}

Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 2

# --- база обновляется сама при запуске, ручных действий не нужно ---
Say 'Готово.'
Write-Host ''
Write-Host 'Дальше: база замен обновляется сама при запуске Spotify, вручную ничего делать не нужно.'
Write-Host "Обновить вручную: tools\refresh.ps1 в папке $dst."
Write-Host 'AntiCensor будет доступен после перезапуска клиента.'

if (-not $NoLaunch) {
  if ($spot) { Start-Process $spot }
}

if (-not $NoPause) { Read-Host 'Установка завершена. Enter — закрыть' }
