# Сборка объединённого индекса замен из публичных баз в data/merged.json.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools/rebuild.ps1
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
$outFile = Join-Path $root 'data\merged.json'
New-Item -ItemType Directory -Force (Split-Path -Parent $outFile) | Out-Null

function Norm([string]$s) {
  if (-not $s) { return '' }
  $s = $s.ToLowerInvariant()
  $s = [regex]::Replace($s, '\([^)]*\)|\[[^\]]*\]', ' ')
  $s = [regex]::Replace($s, '\s+-\s+.*$', ' ')
  $s = [regex]::Replace($s, '[^\p{L}\p{Nd}]+', ' ')
  return ([regex]::Replace($s, '\s+', ' ')).Trim()
}

$meta = @{}
$urls = @{}

function AddMeta([string]$id, [string]$title, [string[]]$artists) {
  $t = Norm $title
  $a = @($artists | ForEach-Object { Norm $_ } | Where-Object { $_ -ne '' })
  if (-not $t -or $a.Count -eq 0) { return }
  if (-not $meta.ContainsKey($id)) { $meta[$id] = @{ t = $t; a = $a } }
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
  $tm = [regex]::Match($line, '\[([^\]]*)\]\(https://music\.yandex\.ru/track/(\d+)\)')
  if (-not $tm.Success) { continue }
  $rest = $line.Substring($tm.Index + $tm.Length)
  $arts = [regex]::Matches($rest, '\[([^\]]*)\]\(https://music\.yandex\.ru/artist/\d+\)') | ForEach-Object { $_.Groups[1].Value }
  AddMeta $tm.Groups[2].Value $tm.Groups[1].Value $arts
}
"metadata ids: $($meta.Count)"

# прямые ссылки на файлы из манифестов
function LoadUrls([string]$manifestUrl) {
  $j = (Invoke-WebRequest $manifestUrl -UseBasicParsing).Content | ConvertFrom-Json
  foreach ($src in $j.sources) {
    foreach ($store in $src.tracksStorages) {
      if (-not $store.urlTemplate) { continue }
      $tpl = $store.urlTemplate
      if ($tpl -notmatch '^https?://') { $tpl = "https://$tpl" }
      foreach ($tid in $store.trackIds) {
        $id = if ($tid -is [string] -or $tid -is [ValueType]) { "$tid" } else { "$($tid.id)" }
        if ($id -match '^\d+$' -and -not $urls.ContainsKey($id)) { $urls[$id] = $tpl.Replace('%%', $id) }
      }
      if ($store.tracks) {
        foreach ($p in $store.tracks.PSObject.Properties) {
          if ($p.Name -match '^\d+$' -and -not $urls.ContainsKey($p.Name)) { $urls[$p.Name] = $tpl.Replace('%%', $p.Name) }
        }
      }
    }
  }
}

LoadUrls 'https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/list_v2.json'
LoadUrls 'https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main/list_v2.json'
"url ids: $($urls.Count)"

# совпали метаданные и ссылка
$out = New-Object System.Collections.Generic.List[object]
foreach ($id in $meta.Keys) {
  if (-not $urls.ContainsKey($id)) { continue }
  $out.Add([pscustomobject]@{ id = $id; t = $meta[$id].t; a = $meta[$id].a; url = $urls[$id] })
}
"matched: $($out.Count)"

$out | ConvertTo-Json -Depth 4 -Compress | Set-Content -LiteralPath $outFile -Encoding UTF8
"written: $outFile"

# манифест версии: по нему клиенты сами подтягивают свежий индекс
$ver = (Get-Date).ToUniversalTime().ToString('yyyyMMddHHmmss') + '-' + $out.Count
[pscustomobject]@{
  v = $ver
  n = $out.Count
  built = (Get-Date).ToUniversalTime().ToString('o')
} | ConvertTo-Json -Compress | Set-Content -LiteralPath (Join-Path $root 'data\index.json') -Encoding UTF8
"version: $ver"
