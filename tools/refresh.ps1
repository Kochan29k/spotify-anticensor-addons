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

# --- жизненный цикл замены: mute, поколения, пустая ветка --------------------
# Аддоны и защита от дублей
$js = Rep $js '"use strict";(()=>{if(window.__AC_CORE)return;' '"use strict";(()=>{if(window.__AC_CORE)return;window.__AC_UI=1;'

# состояние сессии и помощники
$life = @'

var GEN=0,SES=null,ST=0,LMUT=Date.now(),USER_MUTED=false,OBS=false,FIXM=false;
try{USER_MUTED=OBS=!!Spicetify.Player.getMute()}catch(e){}
function isMuted(){try{return !!Spicetify.Player.getMute()}catch(e){return false}}
function desired(){return SES?true:null}
function mut(on,n){
  try{
    if(isMuted()===on)return;
    var b=document.querySelector('[data-testid="volume-bar-toggle-mute-button"]');
    if(b){LMUT=Date.now(),b.click()}
    else if(Spicetify.Player.setMute){Spicetify.Player.setMute(on)}
    else if(!on&&u>0){Spicetify.Player.setVolume(u)}
  }catch(e){}
  if(n>0)setTimeout(function(){
    var d0=desired();d0===null&&(d0=on);
    if(isMuted()!==d0)mut(d0,n-1);
  },160);
}
function release(){
  GEN++,ST&&(clearTimeout(ST),ST=0),c&&c();
  document.querySelectorAll("audio[data-ac-replacement]").forEach(function(a){
    try{a.pause(),a.src="",a.remove()}catch(e){}
  });
  r=null,d=false;
  var s0=SES;SES=null,J();
  if(s0&&!s0.wasMuted){
    mut(false,2);
    if(s0.base>0&&Math.abs(Spicetify.Player.getVolume()-s0.base)>.01){
      try{Spicetify.Player.setVolume(s0.base)}catch(e){}
    }
  }
  USER_MUTED=s0?s0.wasMuted:isMuted(),OBS=USER_MUTED;
}
document.addEventListener("input",function(e){
  var t=e.target;
  if(!t||!t.matches||!t.matches('[data-testid="volume-bar"] input[type="range"]'))return;
  var v0=parseFloat(t.value);
  if(!(v0>0))return;
  u=v0,localStorage.setItem("ac_vol_base",String(v0));
  SES&&(SES.base=v0,r&&(r.volume=v0));
  if(USER_MUTED){
    USER_MUTED=false,OBS=false;
    SES&&(SES.wasMuted=false,SES.manual=false,r&&(r.muted=false));
    LMUT=Date.now();try{Spicetify.Player.setMute(false)}catch(e){}
  }
},true);
document.addEventListener("click",function(e){
  var b=e.target&&e.target.closest&&e.target.closest('[data-testid="volume-bar-toggle-mute-button"]');
  if(!b)return;
  if(Date.now()-LMUT<400)return;
  var on=!USER_MUTED;
  USER_MUTED=on,OBS=true;
  if(SES){SES.manual=true,SES.wasMuted=on;if(r)r.muted=on}
  setTimeout(function(){SES&&mut(true,3)},150);
},true);
setInterval(function(){
  var m=isMuted();
  if(m!==OBS){
    if(Date.now()-LMUT<900){OBS=m;return}
    OBS=m,USER_MUTED=m;
    if(SES){SES.manual=false,SES.wasMuted=m;if(r)r.muted=m}
  }
  if(SES&&(!S||!S.isConnected)&&document.querySelector('[data-testid="volume-bar"]'))_r(3);
  if(!SES||SES.manual)return;
  isMuted()||mut(true,1);
},500);
window.__AC_M=function(){return{m:isMuted(),u:USER_MUTED,o:OBS,lm:Date.now()-LMUT,fix:FIXM,ses:!!SES,man:SES?SES.manual:null,was:SES?SES.wasMuted:null,rv:r?r.muted:null,sld:!!S}};
'@
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $life)

# g() теперь полный release
$js = Rep $js 'function g(){r&&(r.pause(),r.src="",r.remove(),r=null,d=!1,c=null,J())}' 'function g(){release()}'
$js = Rep $js 'var d=!1,c=null,r=null,u=1;' 'var d=!1,c=null,r=null,u=parseFloat(localStorage.getItem("ac_vol_base")||"")||.5;'
$js = Rep $js 'document.querySelector(''.volume-bar[data-testid="volume-bar"]'')' 'document.querySelector(''[data-testid="volume-bar"]'')'
$js = Rep $js 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return;let t=e.querySelector(":scope > *:not(button)");if(!t)return;' 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return false;let t=e.querySelector(":scope > *:not(button)");if(!t)return false;'
$js = Rep $js 'e.appendChild(o),S=o}' 'e.appendChild(o),S=o;return true}function _r(n){if(!SES)return;if(_())return;n>0&&setTimeout(function(){SES&&_r(n-1)},300)}'

# новая сессия трека, база громкости не берётся из getVolume() при mute
$js = Rep $js 'function x(e){g(),u=Spicetify.Player.getVolume(),_(),' 'function x(e){var g0;g(),g0=GEN,SES={wasMuted:USER_MUTED,manual:!1,base:(Spicetify.Player.getVolume()>0?Spicetify.Player.getVolume():u)},SES.base>0||(SES.base=.5),u=SES.base,_r(8),'

# переиспользовать предзагруз только если он ещё в документе
$js = Rep $js 's&&m===e?(r=s,s=null,m=null)' 's&&m===e&&s.isConnected?(r=s,s=null,m=null)'

# пометить замену и заглушить оригинал до play()
$js = Rep $js 'r.src=e,r.style.display="none",document.body.appendChild(r)' 'r.src=e,r.style.display="none",r.setAttribute("data-ac-replacement","1"),document.body.appendChild(r)'
$js = Rep $js 'r.volume=u,d=!0;' 'r.volume=u,r.muted=SES?SES.wasMuted:isMuted(),d=!0,LMUT=Date.now(),mut(!0,3);'

# поздний canplay старого поколения не играет; пауза пользователя не перебивается
$js = Rep $js 'let t=()=>{r&&(r.currentTime=' 'let t=()=>{if(g0!==GEN||!r)return;r.currentTime='
$js = Rep $js 'Spicetify.Player.isPlaying()||Spicetify.Player.play(),r.play()' 'Spicetify.Player.isPlaying()&&r.play()'
$js = Rep $js 'play() failed:",a)))};r.readyState' 'play() failed:",a))};r.readyState'

# интервал и onplaypause уважают поколение
$js = Rep $js 'if(!r||!d){clearInterval(n);return}' 'if(!r||!d||g0!==GEN){clearInterval(n);return}'
$js = Rep $js 'let o=()=>{r&&(' 'let o=()=>{if(g0!==GEN)return;r&&('

# c() только снимает слушатели, уборкой занимается g()
$js = Rep $js 'c=()=>{d=!1,clearInterval(n),r?.removeEventListener("ended",i),Spicetify.Player.removeEventListener("onplaypause",o),g(),c=null}' 'c=()=>{d=!1,clearInterval(n),r?.removeEventListener("ended",i),Spicetify.Player.removeEventListener("onplaypause",o),c=null}'

# смена трека: убрать прошлое синхронно, сбросить предзагруз, отменяемый таймер, else release
$js = Rep $js 'function V(e){return function(){c?.(),setTimeout(()=>{let n=v();if(!n)return;let i=E(n,e)||(w().has(n)?null:FI());if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}H(e)},300)}}' 'function V(e){return function(){g(),ST&&(clearTimeout(ST),ST=0),s&&(s.src="",s.remove(),s=null),m=null;var g0=GEN;ST=setTimeout(function(){if(g0!==GEN)return;let n=v();if(!n)return;let i=E(n,e)||(w().has(n)?null:FI());if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}else g();H(e)},300)}}'

# предзагруз помечаем отдельно
$js = Rep $js 's.style.display="none",document.body.appendChild(s)' 's.style.display="none",s.setAttribute("data-ac-preload","1"),document.body.appendChild(s)'

# если старый аддон успел загрузиться раньше — снять его шкалу и висящий mute
$js = Rep $js 'let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)' 'document.getElementById("ac-vol")&&(document.getElementById("ac-vol").remove(),mut(false,3));var st0=0,si=setInterval(function(){if(st0++>22){clearInterval(si);return}var v1=Spicetify.Player.getVolume();if(!isMuted()&&v1>0)u=v1;if(!FIXM&&st0>=2){FIXM=true;if(isMuted()&&!(v1>0)){LMUT=Date.now();try{Spicetify.Player.setMute(false)}catch(e){}}USER_MUTED=false,OBS=isMuted(),SES&&(SES.wasMuted=false,r&&(r.muted=false))}},1200);let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)'

# контроль сборки
foreach ($need in 'function release(){', 'data-ac-replacement', 'else g();H(e)', 'window.__AC_UI=1', 'st0>=2', 'r.volume=v0', 'FIXM') {
  if (-not $js.Contains($need)) { throw "patch missing: $need" }
}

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
