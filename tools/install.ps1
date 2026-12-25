# Установщик AntiCensor Add-ons: Spotify, Spicetify, расширения и индекс.
# Запускается из install.bat в текущей учётной записи.
# Параметры для отладки: -SkipSpotify -SkipSpicetify -NoLaunch -NoApply -NoPause
param(
  [switch]$SkipSpotify,
  [switch]$SkipSpicetify,
  [switch]$NoLaunch,
  [switch]$NoApply,
  [switch]$NoPause,
  [switch]$LocalSource,
  [string]$Repo = 'Kochan29k/spotify-anticensor-addons'
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}

$releaseTag = 'v1.3.3'
$zip = "https://codeload.github.com/$Repo/zip/refs/tags/$releaseTag"
$dst = Join-Path $env:LOCALAPPDATA 'AntiCensorAddons'
$spicetifyDir = Join-Path $env:LOCALAPPDATA 'spicetify'
$target = Join-Path $spicetifyDir 'Extensions'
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

if (-not [Environment]::Is64BitOperatingSystem) { Die 'Нужна 64-битная Windows.' }

Write-Host ''
Say 'AntiCensor Add-ons — установка'
Write-Host 'Spotify будет переустановлен на обычную версию, если сейчас стоит версия из Microsoft Store.'
Write-Host ''

# В рабочей копии могут быть .env, история Git и локальные решения.
# Собираем только из перечисленных файлов, не записывая ничего в исходную папку.
function Copy-LocalBuildInputs([string]$SourceRoot, [string]$StageRoot) {
  $files = @(
    'LICENSE', 'NOTICE.md',
    'tools\refresh.ps1', 'tools\rebuild.ps1', 'tools\index-runtime.js',
    'tools\index-updater.js', 'tools\playback.js', 'tools\panel.js',
    'tools\scanner\engine.js', 'tools\scanner\review\names.js', 'extensions\AntiCensorScanner.js',
    'extensions\AntiCensorBadges.js', 'extensions\AntiCensorIntegration.js',
    'data\spotify-matches.json', 'data\merged.json', 'data\index.json'
  )
  foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $SourceRoot $file) -PathType Leaf)) {
      throw "Неполный локальный проект. Отсутствует $file"
    }
  }
  New-Item -ItemType Directory -Path $StageRoot | Out-Null
  foreach ($dir in 'tools', 'extensions', 'data', 'tools\scanner', 'tools\scanner\review') {
    New-Item -ItemType Directory -Path (Join-Path $StageRoot $dir) | Out-Null
  }
  foreach ($file in $files) {
    Copy-Item -LiteralPath (Join-Path $SourceRoot $file) -Destination (Join-Path $StageRoot $file)
  }
}

# Проверить сборку до любых изменений Spotify/Spicetify.
$tmpDir = Join-Path $env:TEMP ('ac-unpack-' + [Guid]::NewGuid().ToString('N'))
$buildArgs = @()
if ($LocalSource) {
  $sourceRoot = [IO.Path]::GetDirectoryName($PSScriptRoot)
  if (($sourceRoot + '\').StartsWith(($dst + '\'), [StringComparison]::OrdinalIgnoreCase)) {
    Die 'Локальный проект находится внутри папки установки. Запустите сборку из отдельной рабочей копии.'
  }
  Say "Локальная сборка из $sourceRoot"
  Copy-LocalBuildInputs -SourceRoot $sourceRoot -StageRoot $tmpDir
  $srcDir = $tmpDir
  $buildArgs = @('-UseExistingIndex')
} else {
  Say "Скачиваю релиз $releaseTag…"
  $tmpZip = Join-Path $env:TEMP ('anticensor-addons-' + [Guid]::NewGuid().ToString('N') + '.zip')
  Invoke-WebRequest $zip -OutFile $tmpZip -UseBasicParsing
  Expand-Archive -LiteralPath $tmpZip -DestinationPath $tmpDir
  $srcDir = (Get-ChildItem -LiteralPath $tmpDir -Directory | Select-Object -First 1).FullName
  if (-not $srcDir) { Die 'Не удалось распаковать архив.' }
  if (-not (Test-Path -LiteralPath (Join-Path $srcDir 'tools\refresh.ps1')) -or
      -not (Test-Path -LiteralPath (Join-Path $srcDir 'tools\rebuild.ps1'))) {
    Die 'Архив релиза неполный. Отсутствуют файлы сборки.'
  }
}
Say 'Собираю и проверяю расширение во временной папке…'
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $srcDir 'tools\refresh.ps1') -NoInstall -NoApply @buildArgs
if ($LASTEXITCODE -ne 0) { Die 'Сборка/проверка расширения не удалась; установленная версия не изменена.' }

# --- Spotify ---
$spot = Find-Spotify
$store = $null
try { $store = Get-AppxPackage -Name '*Spotify*' -ErrorAction SilentlyContinue } catch {}

if ($spot) {
  Say "Spotify уже установлен: $spot"
} elseif ($SkipSpotify) {
  Say 'Пропускаю Spotify (-SkipSpotify)'
} else {
  $setup = Join-Path $env:TEMP ('SpotifySetup-' + [Guid]::NewGuid().ToString('N') + '.exe')
  $setupReady = $false
  Say 'Скачиваю установщик Spotify…'
  try {
    Invoke-WebRequest 'https://download.scdn.co/SpotifySetup.exe' -OutFile $setup -UseBasicParsing
    $signature = Get-AuthenticodeSignature -FilePath $setup
    if ($signature.Status -ne [System.Management.Automation.SignatureStatus]::Valid -or
        $signature.SignerCertificate.Subject -notmatch '(?i)Spotify') {
      throw 'Подпись установщика Spotify недействительна или принадлежит неизвестному издателю.'
    }
    $setupReady = $true
  } catch {
    if (Test-Path $setup) { Remove-Item $setup -Force -ErrorAction SilentlyContinue }
    throw "Не удалось безопасно проверить установщик Spotify. Spotify Store не удалён. $($_.Exception.Message)"
  }
  if ($setupReady) {
    Say 'Ставлю Spotify (тихий режим, это займёт пару минут)…'
    $spotifyInstaller = Start-Process $setup -ArgumentList '/silent' -Wait -PassThru
    if ($spotifyInstaller.ExitCode -ne 0) { throw "Установщик Spotify завершился с кодом $($spotifyInstaller.ExitCode)." }
  }
  $spot = Find-Spotify
  if (-not $spot) {
    Remove-Item $setup -Force -ErrorAction SilentlyContinue
    Die 'Обычный Spotify не установился; версия из Store оставлена без изменений. Установите Spotify с spotify.com и запустите скрипт повторно.'
  }
  if ($store) {
    Warn 'Найдена версия Spotify из Microsoft Store. Удаляю её после успешной установки обычной версии.'
    try {
      Get-AppxPackage -Name '*Spotify*' | Remove-AppxPackage -ErrorAction Stop
    } catch {
      Warn "Не удалось удалить Store-версию; обычная версия установлена и будет использована. $($_.Exception.Message)"
    }
  }
  Remove-Item $setup -Force -ErrorAction SilentlyContinue
}

# --- первый запуск Spotify, чтобы появились файлы клиента ---
$needRun = $spot -and -not (Test-Path (Join-Path $env:APPDATA 'Spotify\Apps'))
if ($needRun) {
  Say 'Первый запуск Spotify…'
  if ($spot) { Start-Process $spot }
  for ($i = 0; $i -lt 60; $i++) {
    if (Test-Path (Join-Path $env:APPDATA 'Spotify\Apps')) { break }
    Start-Sleep -Seconds 2
  }
}

# --- Spicetify ---
if (Test-Path $spicetify) {
  Say 'Spicetify уже установлен'
} elseif ($SkipSpicetify) {
  Say 'Пропускаю Spicetify (-SkipSpicetify)'
} else {
  Say 'Ставлю Spicetify…'
  try {
    $inst = Join-Path $env:TEMP ('spicetify-install-' + [Guid]::NewGuid().ToString('N') + '.ps1')
    $installerCommit = '1246195f8ea5d3c4d4233643e81422cff7a54c23'
    $installerUrl = "https://raw.githubusercontent.com/spicetify/cli/$installerCommit/install.ps1"
    Invoke-WebRequest $installerUrl -OutFile $inst -UseBasicParsing
    $installerHash = (Get-FileHash -LiteralPath $inst -Algorithm SHA256).Hash
    if ($installerHash -ne 'E65D1651DC6E3EACBCB58A56F2979F75AD1AF16423B114D78D411312C0A8E22E') {
      throw "Pinned Spicetify installer failed SHA-256 verification: $installerHash"
    }
    Unblock-File $inst
    & powershell -NoProfile -ExecutionPolicy Bypass -File $inst
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installer exited with code $LASTEXITCODE" }
  } catch {
    Warn "официальный установщик не сработал ($($_.Exception.Message)), пробую winget…"
    & winget install --id Spicetify.Spicetify -e --source winget --accept-package-agreements --accept-source-agreements --silent
    if ($LASTEXITCODE -ne 0) { throw "Spicetify installation failed (winget exit code $LASTEXITCODE)." }
  } finally {
    if ($inst -and (Test-Path $inst)) { Remove-Item $inst -Force -ErrorAction SilentlyContinue }
  }
  foreach ($p in @($spicetify, (Join-Path $spicetifyDir 'spicetify.exe'))) { if (Test-Path $p) { $spicetify = $p } }
  if (-not (Test-Path $spicetify)) {
    $cmd = Get-Command spicetify -ErrorAction SilentlyContinue
    if ($cmd) { $spicetify = $cmd.Source }
  }
  if (-not (Test-Path $spicetify)) { Die 'Spicetify не установился. Поставьте его с spicetify.app и запустите установщик снова.' }
}

$env:Path = "$spicetifyDir;$env:Path"

function Set-Ini([string]$section, [string]$key, [string]$value) {
  $lines = if (Test-Path $ini) { [IO.File]::ReadAllLines($ini) } else { @() }
  $output = New-Object 'System.Collections.Generic.List[string]'
  $currentSection = ''
  $sectionFound = $false
  $valueWritten = $false
  foreach ($line in $lines) {
    if ($line -match '^\s*\[([^\]]+)\]\s*$') {
      if ($currentSection -eq $section -and -not $valueWritten) {
        $output.Add("$key = $value")
        $valueWritten = $true
      }
      $currentSection = $Matches[1]
      if ($currentSection -eq $section) { $sectionFound = $true }
      $output.Add($line)
      continue
    }
    # Remove misplaced or duplicate copies before inserting the canonical key.
    if ($line -match "^\s*$([regex]::Escape($key))\s*=") { continue }
    $output.Add($line)
  }
  if ($currentSection -eq $section -and -not $valueWritten) {
    $output.Add("$key = $value")
    $valueWritten = $true
  }
  if (-not $sectionFound) {
    if ($output.Count -gt 0 -and $output[$output.Count - 1] -ne '') { $output.Add('') }
    $output.Add("[$section]")
    $output.Add("$key = $value")
  }
  [IO.File]::WriteAllLines($ini, $output.ToArray(), [Text.UTF8Encoding]::new($false))
}

# Создаём бэкап Spicetify до замены папок, конфига и расширений.
Say 'Готовлю Spicetify…'
Get-Process Spotify -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Seconds 3
& $spicetify --bypass-admin backup
if ($LASTEXITCODE -ne 0) { Die 'Не удалось создать резервную копию Spicetify.' }

$backupDst = $null
if (Test-Path $dst) {
  $backupDst = "$dst.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')"
  Move-Item $dst $backupDst
}
try {
  Copy-Item $srcDir $dst -Recurse -Force
} catch {
  if ($backupDst -and (Test-Path $backupDst) -and -not (Test-Path $dst)) { Move-Item $backupDst $dst }
  throw
}
Say "Файлы: $dst"

# --- установка проверенной сборки ---
$iniExisted = Test-Path $ini
New-Item -ItemType Directory -Force (Split-Path -Parent $ini) | Out-Null
if (-not $iniExisted) {
  [IO.File]::WriteAllLines($ini, @('[Setting]', ''), [Text.UTF8Encoding]::new($false))
}
$backup = $null
if ($iniExisted) {
  $backup = "$ini.bak-installer"
  if (Test-Path $backup) { $backup = "$ini.bak-installer-$(Get-Date -Format 'yyyyMMdd-HHmmss-fff')" }
  Copy-Item $ini $backup
}
$spotDir = if ($spot) { Split-Path -Parent $spot } else { Join-Path $env:APPDATA 'Spotify' }
Set-Ini 'Setting' 'spotify_path' $spotDir
Set-Ini 'Setting' 'prefs_path' (Join-Path $env:APPDATA 'Spotify\prefs')
$want = @('AntiCensor.js')
$current = @()
if (Test-Path $ini) {
  $line = (Select-String -Path $ini -Pattern '^\s*extensions\s*=' | Select-Object -First 1).Line
  if ($line) { $current = ($line -replace '^\s*extensions\s*=', '').Split('|') | ForEach-Object { $_.Trim() } | Where-Object { $_ } }
}
$current = @($want + @($current | Where-Object { $_ -notin @('AntiCensorBadges.js', 'AntiCensorVolume.js') }) | Select-Object -Unique)
Set-Ini 'AdditionalOptions' 'extensions' ($current -join '|')
Say "Расширения в конфиге: $($current -join '|')"

New-Item -ItemType Directory -Force $target | Out-Null
$installedExtension = Join-Path $target 'AntiCensor.js'
$extensionBackup = "$installedExtension.bak-installer"
if (Test-Path $installedExtension) { Copy-Item $installedExtension $extensionBackup -Force }
Copy-Item (Join-Path $dst 'extensions\AntiCensor.js') $installedExtension -Force
if (-not $NoApply) {
  Say 'Применяю патчи Spicetify…'
  & $spicetify --bypass-admin apply
  if ($LASTEXITCODE -ne 0) {
    if (Test-Path $extensionBackup) { Move-Item $extensionBackup $installedExtension -Force }
    else { Remove-Item $installedExtension -Force -ErrorAction SilentlyContinue }
    if ($backup -and (Test-Path $backup)) { Copy-Item $backup $ini -Force }
    elseif (-not $iniExisted) { Remove-Item $ini -Force -ErrorAction SilentlyContinue }
    Die "spicetify apply завершился с ошибкой ($LASTEXITCODE); предыдущая конфигурация восстановлена."
  }
}
Remove-Item $extensionBackup -Force -ErrorAction SilentlyContinue

# Remove legacy add-ons only after the replacement built and was copied successfully.
foreach ($old in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  $oldPath = Join-Path $target $old
  if (Test-Path $oldPath) { Remove-Item $oldPath -Force }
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
