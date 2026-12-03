# Пересборка индекса и патч AntiCensor.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools/refresh.ps1 [-NoInstall]
# -NoInstall — только собрать extensions/AntiCensor.js, не трогая Spicetify.
param([switch]$NoInstall)

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
$ext = Join-Path $root 'extensions\AntiCensor.js'
$data = Join-Path $root 'data\merged.json'
$spicetify = "$env:LOCALAPPDATA\spicetify\spicetify.exe"
$target = "$env:LOCALAPPDATA\spicetify\Extensions"

& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'rebuild.ps1')

# индекс: {t, a, u}
$rows = foreach ($x in (Get-Content $data -Raw | ConvertFrom-Json)) {
  $t = $x.t -replace '\\', '\\\\' -replace '"', '\"'
  $a = ($x.a | ForEach-Object { '"' + ($_ -replace '\\', '\\' -replace '"', '\"') + '"' }) -join ','
  "{t:`"$t`",a:[$a],u:`"$($x.url)`"}"
}
$index = 'var MI=[' + ($rows -join ',') + '];window.__AC_INDEX=MI;'
"entries: $($rows.Count)"

# свежий апстрим, чтобы не тащить старую копию
Invoke-WebRequest 'https://raw.githubusercontent.com/vvertax/AntiCensor/main/dist/AntiCensor.js' -OutFile $ext -UseBasicParsing
$js = [IO.File]::ReadAllText($ext)

function Rep([string]$src, [string]$from, [string]$to) {
  if (-not $src.Contains($from)) { throw "pattern not found: $from" }
  $src.Replace($from, $to)
}

# индекс вешаем после var-цепочки, иначе рвётся объявление переменных
$js = Rep $js 'D=1440*60*1e3;' ('D=1440*60*1e3;' + $index)

# резервный поиск по названию и исполнителю
$helper = @'
var MT=new Map();for(const r of MI){const t=r.t;if(!MT.has(t))MT.set(t,[]);MT.get(t).push(r)}function NR(s){return (s||"").toLowerCase().replace(/\([^)]*\)|\[[^\]]*\]/g," ").replace(/\s+-\s+.*$/," ").replace(/[^\p{L}\p{Nd}]+/gu," ").replace(/\s+/g," ").trim()}function LA(it){if(!it)return null;const t=NR(it.name);if(!t)return null;const c=MT.get(t);if(!c)return null;const ar=(it.artists||[]).map(a=>NR(a&&a.name)).filter(Boolean);for(const r of c){if(!ar.length)return r.u;if(r.a.some(x=>ar.some(y=>y===x||y.includes(x)||x.includes(y))))return r.u}return null}function FI(){return LA(Spicetify.Player.data&&Spicetify.Player.data.item)}function FN(it){return LA(it)}
'@
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $helper)
$js = Rep $js 'let i=E(n,e);!i||i===m||' 'let i=E(n,e)||(w().has(n)?null:FN(t[0]));!i||i===m||'
$js = Rep $js 'let i=E(n,e);if(i)try{' 'let i=E(n,e)||(w().has(n)?null:FI());if(i)try{'
$js = Rep $js 'let i=M(n,e),o=prompt(' 'let i=M(n,e)||FI(),o=prompt('

# громкостью управляет AntiCensorVolume: он глушит через mute, поэтому AntiCensor
# больше не обнуляет громкость (иначе она застревает на нуле)
$js = Rep $js 'u=Spicetify.Player.getVolume(),Spicetify.Player.setVolume(0),' 'u=Spicetify.Player.getVolume(),'
$js = Rep $js 'J(),Spicetify.Player.setVolume(u))}' 'J())}'

[IO.File]::WriteAllText($ext, $js, [Text.UTF8Encoding]::new($false))

if ($NoInstall) { "done: $($rows.Count) entries (no install)"; return }
if (-not (Test-Path $spicetify)) { throw 'Spicetify not found' }

New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item $ext (Join-Path $target 'AntiCensor.js') -Force
foreach ($n in 'AntiCensorBadges.js', 'AntiCensorVolume.js') {
  Copy-Item (Join-Path $root "extensions\$n") (Join-Path $target $n) -Force
}
& $spicetify --bypass-admin apply
"done: $($rows.Count) entries"
