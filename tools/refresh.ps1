# Пересборка индекса и патч AntiCensor.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools/refresh.ps1 [-NoInstall] [-RepoUrl <url>]
# -NoInstall — только собрать extensions/AntiCensor.js, не трогая Spicetify.
# -RepoUrl — откуда клиенты берут обновления базы (для форков укажите свой).
param(
  [switch]$NoInstall,
  [string]$RepoUrl = 'https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/main'
)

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
$js = Rep $js '"use strict";(()=>{' '"use strict";(()=>{if(window.__AC_CORE)return;window.__AC_CORE=1;'
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $helper)

# автообновление базы: раз в час тихо проверяет манифест и подтягивает свежий индекс,
# кэш живёт в localStorage, поэтому оффлайн стартует последняя версия
$upd = @'
(function(){var C="ac_index_cache",M="ac_index_meta",TTL=36e5,U=window.__AC_DB||"__REPO__",P=U.replace(/^https:\/\/raw\.githubusercontent\.com\//,"").replace(/\/main$/,""),J="https://cdn.jsdelivr.net/gh/"+P+"@main",G="https://api.github.com/repos/"+P+"/contents/data/";function ap(a){MI=a.map(function(x){return{t:x.t,a:x.a,u:x.u||x.url}});MT.clear();for(const r of MI){const t=r.t;if(!MT.has(t))MT.set(t,[]);MT.get(t).push(r)}window.__AC_INDEX=MI}try{var c=JSON.parse(localStorage.getItem(C)||"null");if(c&&Array.isArray(c.data)&&c.data.length){ap(c.data);window.__AC_VER=c.v||""}}catch(e){}async function g(u){var r=await fetch(u,{cache:"no-store"});if(!r.ok)throw 0;return r.json()}async function man(){try{return await g(U+"/data/index.json?t="+Date.now())}catch(e){}try{return await g(J+"/data/index.json")}catch(e){}var j=await g(G+"index.json");return JSON.parse(atob((j.content||"").replace(/\s+/g,"")))}async function idx(){try{return await g(U+"/data/merged.json?t="+Date.now())}catch(e){}try{return await g(J+"/data/merged.json")}catch(e){}var j=await g(G+"merged.json");return JSON.parse(atob((j.content||"").replace(/\s+/g,"")))}async function run(){var m=null;try{m=JSON.parse(localStorage.getItem(M)||"null")}catch(e){}if(m&&m.ts&&Date.now()-m.ts<TTL&&m.v&&m.v===window.__AC_VER)return;try{var j=await man();if(!j||!j.v)return;localStorage.setItem(M,JSON.stringify({v:j.v,ts:Date.now()}));if(j.v===window.__AC_VER)return;var d=await idx();if(!Array.isArray(d)||!d.length)return;ap(d);window.__AC_VER=j.v;localStorage.setItem(C,JSON.stringify({v:j.v,data:d}));console.info("[AntiCensor] база обновлена:",d.length)}catch(e){}}setTimeout(run,2500)})();
'@
$js = Rep $js 'function FN(it){return LA(it)}' ('function FN(it){return LA(it)}' + $upd.Replace('__REPO__', $RepoUrl))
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
