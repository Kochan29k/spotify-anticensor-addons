# Сборка объединённого индекса замен из публичных баз в data/merged.json.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools/rebuild.ps1
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
$outFile = Join-Path $root 'data\merged.json'
New-Item -ItemType Directory -Force (Split-Path -Parent $outFile) | Out-Null

function Norm([string]$s) {
  if (-not $s) { return '' }
  $s = $s.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  $s = [regex]::Replace($s, '\p{Mn}', '')
  $s = [regex]::Replace($s, '\([^)]*\)|\[[^\]]*\]', ' ')
  $s = [regex]::Replace($s, '\s+-\s+.*$', ' ')
  $s = [regex]::Replace($s, '[^\p{L}\p{Nd}]+', ' ')
  return ([regex]::Replace($s, '\s+', ' ')).Trim()
}

function AddMarker($list, [string]$s, [string]$key, [string]$pattern) {
  if ([regex]::IsMatch($s, $pattern) -and -not $list.Contains($key)) { $list.Add($key) }
}

function Markers([string]$value) {
  if (-not $value) { return @() }
  $s = $value.ToLowerInvariant().Normalize([Text.NormalizationForm]::FormD)
  $s = [regex]::Replace($s, '\p{Mn}', '')
  $out = New-Object System.Collections.Generic.List[string]
  AddMarker $out $s 'remix' '\bremix\b|\brmx\b'
  AddMarker $out $s 'live' '\blive\b'
  AddMarker $out $s 'acoustic' '\bacoustic\b|\bunplugged\b'
  AddMarker $out $s 'instrumental' '\binstrumental\b'
  AddMarker $out $s 'karaoke' '\bkaraoke\b'
  AddMarker $out $s 'cover' '\bcover\b'
  AddMarker $out $s 'radio edit' '\bradio edit\b'
  AddMarker $out $s 'remaster' '\bremaster(ed)?\b'
  AddMarker $out $s 'sped up' '\bsped up\b|\bspeed up\b'
  AddMarker $out $s 'slowed' '\bslowed\b'
  AddMarker $out $s 'extended' '\bextended\b'
  AddMarker $out $s 'demo' '\bdemo\b'
  AddMarker $out $s 'edit' '\bedit\b'
  AddMarker $out $s 'remix' '\bремикс\b'
  AddMarker $out $s 'live' '\b(лаив|концертная)\b'
  AddMarker $out $s 'acoustic' '\b(акустика|акустическая)\b'
  AddMarker $out $s 'instrumental' '\b(инструментал|минус)\b'
  AddMarker $out $s 'karaoke' '\bкараоке\b'
  AddMarker $out $s 'cover' '\bкавер\b'
  AddMarker $out $s 'remaster' '\bремаст[а-я]*\b'
  AddMarker $out $s 'demo' '\bдемо\b'
  AddMarker $out $s 'clean' '\b(clean|censored|цензурная)\b'
  AddMarker $out $s 'explicit' '\b(explicit|uncensored|без цензуры)\b'
  return @($out)
}

$meta = @{}
$manifestMeta = @{}
$urls = @{}
$indirectUrls = @{}
$durations = @{}

function ReadDuration($value) {
  if (($value -is [int] -or $value -is [long]) -and $value -gt 0 -and $value -le 86400000) {
    return [int]$value
  }
}

function DecodeMarkdown([string]$text) {
  [Net.WebUtility]::HtmlDecode(($text -replace '\\([\[\]*_()|])', '$1'))
}

function AddMeta([string]$id, [string]$title, [string[]]$artists, $target = $meta) {
  if ($target.ContainsKey($id)) { return }
  $t = Norm $title
  $a = @($artists | ForEach-Object { Norm $_ } | Where-Object { $_ -ne '' })
  if (-not $t -or $a.Count -eq 0) { return }
  $target[$id] = @{ t = $t; a = $a; v = @(Markers $title) }
}

function ReadTrack([string]$id, $track) {
  if ($id -notmatch '^\d+$' -or $track.title -isnot [string] -or $track.artists -isnot [array]) { return }
  $names = foreach ($artist in $track.artists) {
    if ($artist -is [string]) { $artist }
    elseif ($artist.name -is [string]) { $artist.name }
  }
  AddMeta $id $track.title $names $manifestMeta
}

# метаданные: название и исполнители из README баз
$h = (Invoke-WebRequest 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/README.md' -UseBasicParsing).Content
foreach ($m in [regex]::Matches($h, '<tr>\s*<td>.*?</td>\s*<td>\s*<a href="https://music\.yandex\.ru/track/(\d+)">(.*?)</a>\s*</td>\s*<td>(.*?)</td>\s*</tr>', 'Singleline')) {
  $arts = [regex]::Matches($m.Groups[3].Value, '<a [^>]*>(.*?)</a>', 'Singleline') | ForEach-Object { [Net.WebUtility]::HtmlDecode($_.Groups[1].Value) }
  AddMeta $m.Groups[1].Value ([Net.WebUtility]::HtmlDecode($m.Groups[2].Value)) $arts
}

$h2 = (Invoke-WebRequest 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/README.md' -UseBasicParsing).Content
foreach ($line in ($h2 -split "`n")) {
  if ($line -notmatch 'https://music\.yandex\.ru/track/') { continue }
  $tm = [regex]::Match($line, '\[((?:\\.|[^\]\\])+)\]\(https://music\.yandex\.ru/track/(\d+)\)')
  if (-not $tm.Success) { continue }
  $rest = $line.Substring($tm.Index + $tm.Length)
  $arts = [regex]::Matches($rest, '\[((?:\\.|[^\]\\])+)\]\(https://music\.yandex\.ru/artist/\d+\)') | ForEach-Object { DecodeMarkdown $_.Groups[1].Value }
  AddMeta $tm.Groups[2].Value (DecodeMarkdown $tm.Groups[1].Value) $arts
}
"metadata ids: $($meta.Count)"

# прямые ссылки на файлы из манифестов
function LoadUrls([string]$manifestUrl) {
  $j = (Invoke-WebRequest $manifestUrl -UseBasicParsing).Content | ConvertFrom-Json
  $fallback = @{}
  $hasStorage = $false
  foreach ($src in $j.sources) {
    if ($src.tracks) {
      foreach ($p in $src.tracks.PSObject.Properties) {
        ReadTrack $p.Name $p.Value
        $ms = ReadDuration $p.Value.durationMs
        if ($ms) { $fallback[$p.Name] = $ms }
      }
    }
  }
  foreach ($src in $j.sources) {
    foreach ($store in $src.tracksStorages) {
      if (-not $store.urlTemplate) { continue }
      $tpl = $store.urlTemplate
      if ($tpl -notmatch '^https://') { $tpl = "https://$tpl" }
      $templateUri = [Uri]$null
      if ([regex]::Matches($tpl,'%%').Count -ne 1 -or
          -not [Uri]::TryCreate($tpl.Replace('%%', '123456'), [UriKind]::Absolute, [ref]$templateUri) -or
          $templateUri.Scheme -ne 'https' -or $templateUri.Host -ne 'raw.githubusercontent.com' -or
          -not $templateUri.IsDefaultPort -or $templateUri.UserInfo) {
        throw "Refusing unapproved track URL template: $($store.urlTemplate)"
      }
      foreach ($tid in $store.trackIds) {
        $id = if ($tid -is [string] -or $tid -is [ValueType]) { "$tid" } else { "$($tid.id)" }
        if ($id -notmatch '^\d+$') { continue }
        $hasStorage = $true
        if ($tid.title) { ReadTrack $id $tid }
        if (-not $urls.ContainsKey($id)) {
          $urls[$id] = $tpl.Replace('%%', $id)
          $ms = ReadDuration $tid.durationMs
          if (-not $ms) { $ms = $fallback[$id] }
          if ($ms) { $durations[$id] = $ms }
        }
      }
      if ($store.tracks) {
        foreach ($p in $store.tracks.PSObject.Properties) {
          if ($p.Name -notmatch '^\d+$') { continue }
          $hasStorage = $true
          ReadTrack $p.Name $p.Value
          # Numeric mappings are aliases. Prefer a direct trackIds entry in either manifest.
          if ("$($p.Value)" -match '^\d+$') {
            if (-not $indirectUrls.ContainsKey($p.Name)) { $indirectUrls[$p.Name] = $tpl.Replace('%%', "$($p.Value)") }
            continue
          }
          if ($urls.ContainsKey($p.Name)) { continue }
          $urls[$p.Name] = $tpl.Replace('%%', $p.Name)
          $ms = ReadDuration $p.Value.durationMs
          if (-not $ms) { $ms = $fallback[$p.Name] }
          if ($ms -and -not $durations.ContainsKey($p.Name)) { $durations[$p.Name] = $ms }
        }
      }
    }
  }
  if (-not $hasStorage) { throw "Empty source URL list: $manifestUrl" }
}

LoadUrls 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json'
LoadUrls 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json'
foreach ($id in $indirectUrls.Keys) {
  if (-not $urls.ContainsKey($id)) { $urls[$id] = $indirectUrls[$id] }
}
"url ids: $($urls.Count)"
foreach ($id in $manifestMeta.Keys) { $meta[$id] = $manifestMeta[$id] }

# совпали метаданные и ссылка
$out = New-Object System.Collections.Generic.List[object]
foreach ($id in ($meta.Keys | Sort-Object)) {
  if (-not $urls.ContainsKey($id)) { continue }
  $url = [Uri]$null
  if (-not [Uri]::TryCreate([string]$urls[$id], [UriKind]::Absolute, [ref]$url) -or
      $url.Scheme -ne 'https' -or $url.Host -ne 'raw.githubusercontent.com') {
    throw "Refusing unapproved replacement URL for track $id"
  }
  $row = [ordered]@{ id = [string]$id; t = $meta[$id].t; a = @($meta[$id].a); v = @($meta[$id].v); url = $url.AbsoluteUri }
  if ($durations.ContainsKey($id)) { $row.duration_ms = $durations[$id] }
  $out.Add([pscustomobject]$row)
}
"matched: $($out.Count)"

if ($out.Count -lt 100) { throw "Refusing to write an unusually small index: $($out.Count) entries" }

# манифест версии: по нему клиенты сами подтягивают свежий индекс
$ver = (Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss') + '-' + $out.Count
$indexFile = Join-Path $root 'data\index.json'
$jsonTemp = "$outFile.tmp-$([Guid]::NewGuid().ToString('N'))"
$indexTemp = "$indexFile.tmp-$([Guid]::NewGuid().ToString('N'))"
$utf8 = [Text.UTF8Encoding]::new($false)
$json = ConvertTo-Json -InputObject @($out.ToArray()) -Depth 8 -Compress
$indexJson = [pscustomobject]@{
  v = $ver
  n = $out.Count
  built = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json -Compress
try {
  [IO.File]::WriteAllText($jsonTemp, $json, $utf8)
  [IO.File]::WriteAllText($indexTemp, $indexJson, $utf8)
  if (Test-Path $outFile) {
    $jsonBackup = "$outFile.previous-$([Guid]::NewGuid().ToString('N'))"
    [IO.File]::Replace($jsonTemp, $outFile, $jsonBackup)
    Remove-Item $jsonBackup -Force -ErrorAction SilentlyContinue
  }
  else { [IO.File]::Move($jsonTemp, $outFile) }
  if (Test-Path $indexFile) {
    $indexBackup = "$indexFile.previous-$([Guid]::NewGuid().ToString('N'))"
    [IO.File]::Replace($indexTemp, $indexFile, $indexBackup)
    Remove-Item $indexBackup -Force -ErrorAction SilentlyContinue
  }
  else { [IO.File]::Move($indexTemp, $indexFile) }
} finally {
  Remove-Item $jsonTemp, $indexTemp -Force -ErrorAction SilentlyContinue
}
"written: $outFile"
"version: $ver"
