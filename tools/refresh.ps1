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
if ($LASTEXITCODE -ne 0) { throw 'Index rebuild failed' }
$buildVer = (Get-Content (Join-Path $root 'data\index.json') -Raw | ConvertFrom-Json).v

# индекс: {t, a, u}
$rows = foreach ($x in (Get-Content $data -Raw | ConvertFrom-Json)) {
  $t = $x.t -replace '\\', '\\\\' -replace '"', '\"'
  $a = ($x.a | ForEach-Object { '"' + ($_ -replace '\\', '\\' -replace '"', '\"') + '"' }) -join ','
  "{id:`"$($x.id)`",t:`"$t`",a:[$a],u:`"$($x.url)`"}"
}
$index = 'var MI=[' + ($rows -join ',') + '];window.__AC_INDEX=MI;'
$spotifyMatches = Get-Content (Join-Path $root 'data\spotify-matches.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$index += 'var SPOTIFY_MATCHES=' + (ConvertTo-Json -InputObject @($spotifyMatches) -Depth 5 -Compress) + ';'
if ($rows.Count -lt 100) { throw "Refusing to build an unusually small index: $($rows.Count) entries" }
"entries: $($rows.Count)"

# Читаем апстрим в память: не перезаписываем рабочий файл при ошибке сборки.
$upstream = Invoke-WebRequest 'https://raw.githubusercontent.com/vvertax/AntiCensor/main/dist/AntiCensor.js' -UseBasicParsing
$js = $upstream.Content

function Rep([string]$src, [string]$from, [string]$to) {
  if (-not $src.Contains($from)) { throw "pattern not found: $from" }
  $src.Replace($from, $to)
}

# индекс вешаем после var-цепочки, иначе рвётся объявление переменных
$js = Rep $js 'D=1440*60*1e3;' ('D=1440*60*1e3;' + $index)

# резервный поиск по названию и исполнителю
$helper = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'index-runtime.js'), [Text.Encoding]::UTF8)
$js = Rep $js '"use strict";(()=>{' '"use strict";(()=>{if(window.__AC_CORE)return;window.__AC_CORE=1;'
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $helper)

# автообновление базы: раз в час тихо проверяет манифест и подтягивает свежий индекс,
# кэш живёт в localStorage, поэтому оффлайн стартует последняя версия
$upd = @'
(function(){var C="ac_index_cache",M="ac_index_meta",TTL=36e5,U=window.__AC_DB||"__REPO__",P=U.replace(/^https:\/\/raw\.githubusercontent\.com\//,"").replace(/\/main$/,""),J="https://cdn.jsdelivr.net/gh/"+P+"@main",G="https://api.github.com/repos/"+P+"/contents/data/";function ap(a){MI=a.map(function(x){return{t:x.t,a:x.a,u:x.u||x.url}});MT.clear();for(const r of MI){const t=r.t;if(!MT.has(t))MT.set(t,[]);MT.get(t).push(r)}window.__AC_INDEX=MI}try{var c=JSON.parse(localStorage.getItem(C)||"null"),bv="__BUILD__",cv=c&&c.v?String(c.v):"",bt=parseInt(bv,10)||0,ct=parseInt(cv,10)||0;if(c&&Array.isArray(c.data)&&c.data.length&&ct>bt){ap(c.data);window.__AC_VER=cv}else{window.__AC_VER=bv;if(!c||cv!==bv)localStorage.setItem(C,JSON.stringify({v:bv,data:MI}))}}catch(e){}async function g(u){var r=await fetch(u,{cache:"no-store"});if(!r.ok)throw 0;return r.json()}async function man(){try{return await g(U+"/data/index.json?t="+Date.now())}catch(e){}try{return await g(J+"/data/index.json")}catch(e){}var j=await g(G+"index.json");return JSON.parse(atob((j.content||"").replace(/\s+/g,"")))}async function idx(){try{return await g(U+"/data/merged.json?t="+Date.now())}catch(e){}try{return await g(J+"/data/merged.json")}catch(e){}var j=await g(G+"merged.json");return JSON.parse(atob((j.content||"").replace(/\s+/g,"")))}async function run(){var m=null;try{m=JSON.parse(localStorage.getItem(M)||"null")}catch(e){}if(m&&m.ts&&Date.now()-m.ts<TTL&&m.v&&m.v===window.__AC_VER)return;try{var j=await man();if(!j||!j.v)return;var nv=parseInt(j.v,10)||0,cv=parseInt(window.__AC_VER,10)||0;if(nv<=cv)return;localStorage.setItem(M,JSON.stringify({v:j.v,ts:Date.now()}));if(j.v===window.__AC_VER)return;var d=await idx();if(!Array.isArray(d)||!d.length)return;ap(d);window.__AC_VER=j.v;localStorage.setItem(C,JSON.stringify({v:j.v,data:d}));console.info("[AntiCensor] база обновлена:",d.length)}catch(e){}}setTimeout(run,2500)})();
'@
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

var GEN=0,SES=null,ST=0,LMUT=0,USER_MUTED=false,OBS=false,FIXM=false;
try{USER_MUTED=OBS=!!Spicetify.Player.getMute()}catch(e){}
function isMuted(){try{return !!Spicetify.Player.getMute()}catch(e){return false}}
var REP_TITLE="\u0413\u0440\u043e\u043c\u043a\u043e\u0441\u0442\u044c \u043d\u0435 \u0446\u0435\u043d\u0437\u0443\u0440\u0438\u0440\u043e\u0432\u0430\u043d\u043d\u043e\u0433\u043e \u0442\u0440\u0435\u043a\u0430";
var ICON_ON='<svg data-ac-rep="1" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8.2 2.2 4.7 5H2.5v6h2.2l3.5 2.8V2.2z"/><path d="M10.4 5.1a4.1 4.1 0 0 1 0 5.8l-.9-.9a2.9 2.9 0 0 0 0-4l.9-.9z"/><path d="M12.1 3.4a6.6 6.6 0 0 1 0 9.2l-.9-.9a5.4 5.4 0 0 0 0-7.4l.9-.9z"/></svg>';
var ICON_OFF='<svg data-ac-rep="1" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true"><path d="M8.2 2.2 4.7 5H2.5v6h2.2l3.5 2.8V2.2z"/><path d="M10.1 5.9 11 5l4 4-.9.9-4-4z"/><path d="M15 5.9 14.1 5l-4 4 .9.9 4-4z"/></svg>';
function repBtn(){return document.querySelector('[data-testid="volume-bar-toggle-mute-button"]')}
// иконка на замене показывает громкость замены, а не mute оригинала
function paintRepIcon(){
  var mb=repBtn();if(!mb)return;
  if(!mb.hasAttribute("data-ac-icon"))mb.setAttribute("data-ac-icon",mb.innerHTML);
  if(!mb.hasAttribute("data-ac-title"))mb.setAttribute("data-ac-title",mb.title||"");
  if(!mb.hasAttribute("data-ac-aria"))mb.setAttribute("data-ac-aria",mb.getAttribute("aria-label")||"");
  var off=!!(SES&&SES.userMuted),st=off?"1":"0";
  if(mb.getAttribute("data-ac-st")!==st||!mb.querySelector("svg[data-ac-rep]")){
    mb.innerHTML=off?ICON_OFF:ICON_ON,mb.setAttribute("data-ac-st",st);
  }
  var lbl=off?"\u0412\u043a\u043b\u044e\u0447\u0438\u0442\u044c \u0437\u0432\u0443\u043a":"\u0412\u044b\u043a\u043b\u044e\u0447\u0438\u0442\u044c \u0437\u0432\u0443\u043a";
  mb.title=lbl,mb.setAttribute("aria-label",lbl);
}
function restoreRepIcon(){
  var mb=repBtn();if(!mb)return;
  if(mb.hasAttribute("data-ac-icon")){mb.innerHTML=mb.getAttribute("data-ac-icon");mb.removeAttribute("data-ac-icon")}
  if(mb.hasAttribute("data-ac-aria")){mb.setAttribute("aria-label",mb.getAttribute("data-ac-aria"));mb.removeAttribute("data-ac-aria")}
  mb.removeAttribute("data-ac-st");
  mb.title=mb.getAttribute("data-ac-title")||"",mb.removeAttribute("data-ac-title");
}
function repGrad(a){return "linear-gradient(to right,#e91429 0%,#e91429 "+(a*100)+"%,rgba(233,20,41,.25) "+(a*100)+"%,rgba(233,20,41,.25) 100%)"}
function volTrace(type,value,position){try{if(localStorage.getItem("ac_volume_trace_enabled")!=="1")return;var rows=JSON.parse(localStorage.getItem("ac_volume_trace")||"[]");rows.push({time:new Date().toISOString(),type:type,id:v(),native:(function(){try{return Spicetify.Player.getVolume()}catch(e){return null}})(),base:u,replacement:r?r.volume:null,muted:r?!!r.muted:null,value:value,position:position||null});if(rows.length>1000)rows.splice(0,rows.length-1000);localStorage.setItem("ac_volume_trace",JSON.stringify(rows))}catch(e){}}
window.__AC_VOLUME_TRACE={enable:function(){localStorage.setItem("ac_volume_trace_enabled","1");localStorage.removeItem("ac_volume_trace");console.info("[AntiCensor] volume trace enabled")},disable:function(){localStorage.setItem("ac_volume_trace_enabled","0");console.info("[AntiCensor] volume trace disabled")},clear:function(){localStorage.removeItem("ac_volume_trace");console.info("[AntiCensor] volume trace cleared")},read:function(){return JSON.parse(localStorage.getItem("ac_volume_trace")||"[]")},export:function(){var text=JSON.stringify(this.read(),null,2);console.log(text);return text}};
function repRange(){return S?S.querySelector('input[type="range"]'):null}
function repPaint(a){var el=repRange();if(el){el.value=String(a);el.style.background=repGrad(a)}paintVolumePercent()}
function ensureNativeVolumeSlider(){
  var bar=document.querySelector('[data-testid="volume-bar"]');if(!bar||SES)return;
  if(!document.getElementById("anticensor-native-vol-style")){var st=document.createElement("style");st.id="anticensor-native-vol-style";st.textContent='#anticensor-native-volume input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:12px;height:12px;border-radius:50%;background:#fff;cursor:pointer}#anticensor-native-volume input[type=range]::-moz-range-thumb{width:12px;height:12px;border:0;border-radius:50%;background:#fff;cursor:pointer}';document.head.appendChild(st)}
  bar.style.flex="0 0 211px";bar.style.width="211px";bar.style.minWidth="211px";
  var wrapper=bar.querySelector("#anticensor-native-volume");
  var native=bar.querySelector(":scope > div:not(#anticensor-native-volume):not(#anticensor-volume)");
  if(native){native.setAttribute("data-ac-native-hidden","1");native.style.display="none"}
  if(wrapper){var slider=wrapper.querySelector('input[type="range"]');if(slider&&document.activeElement!==slider){var level=Math.max(0,Math.min(1,Number(Spicetify.Player.getVolume())||0));slider.value=String(level);slider.style.background="linear-gradient(to right,#fff 0%,#fff "+(level*100)+"%,rgba(255,255,255,.3) "+(level*100)+"%,rgba(255,255,255,.3) 100%)"}return}
  var value=Math.max(0,Math.min(1,Number(Spicetify.Player.getVolume())||0));
  wrapper=document.createElement("div");wrapper.id="anticensor-native-volume";wrapper.style.cssText="flex:1 1 0%;display:flex;align-items:center;min-width:0;width:100%";
  var i=document.createElement("input");i.type="range";i.min="0";i.max="1";i.step="0.01";i.value=String(value);i.setAttribute("data-ac-native-slider","");i.setAttribute("aria-label","Громкость оригинального трека");i.style.cssText="-webkit-appearance:none;appearance:none;flex:1;width:100%;min-width:0;height:4px;border-radius:2px;outline:none;cursor:pointer;margin:0;background:linear-gradient(to right,#fff 0%,#fff "+(value*100)+"%,rgba(255,255,255,.3) "+(value*100)+"%,rgba(255,255,255,.3) 100%);";
  i.addEventListener("input",function(){var a=Math.max(0,Math.min(1,parseFloat(i.value)||0));try{Spicetify.Player.setVolume(a)}catch(e){}i.style.background="linear-gradient(to right,#fff 0%,#fff "+(a*100)+"%,rgba(255,255,255,.3) "+(a*100)+"%,rgba(255,255,255,.3) 100%)";paintVolumePercent()});
  wrapper.appendChild(i);bar.appendChild(wrapper);
  var label=bar.querySelector("[data-ac-native-percent]");if(label)bar.appendChild(label);
}
function volumePercent(value){var n=Number(value);return isFinite(n)?Math.round(Math.max(0,Math.min(1,n))*100)+"%":"—"}
function paintVolumePercent(){var bar=document.querySelector('[data-testid="volume-bar"]');if(!bar)return;var label=bar.querySelector("[data-ac-native-percent]");if(!SES){bar.style.flex="0 0 211px";bar.style.width="211px";bar.style.minWidth="211px";if(!label){label=document.createElement("span");label.setAttribute("data-ac-native-percent","");label.style.cssText="display:inline-flex;align-items:center;justify-content:flex-end;flex:none;margin-left:8px;width:42px;height:20px;color:#fff;font-size:14px;font-weight:700;line-height:20px;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap;position:relative;z-index:5";bar.appendChild(label)}label.textContent=volumePercent(Spicetify.Player.getVolume())}else if(label)label.remove();var replacement=repRange(),rlabel=bar.querySelector("[data-ac-replacement-percent]");if(replacement){if(!rlabel){rlabel=document.createElement("span");rlabel.setAttribute("data-ac-replacement-percent","");rlabel.style.cssText="display:inline-flex;align-items:center;justify-content:flex-end;flex:none;margin-left:8px;width:42px;height:20px;color:#e91429;font-size:14px;font-weight:700;line-height:20px;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap;position:relative;z-index:5";var rhost=document.getElementById("anticensor-volume")||bar;rhost.appendChild(rlabel)}rlabel.textContent=volumePercent(replacement.value)}else if(rlabel)rlabel.remove()}
window.__AC_VOLUME_UI=function(){var b=document.querySelector('[data-testid="volume-bar"]');return{bar:!!b,session:!!SES,containers:document.querySelectorAll("#anticensor-volume").length,nativeLabels:document.querySelectorAll("[data-ac-native-percent]").length,replacementLabels:document.querySelectorAll("[data-ac-replacement-percent]").length,inputs:b?b.querySelectorAll('input[type="range"]').length:0,volume:(function(){try{return Spicetify.Player.getVolume()}catch(e){return null}})()}}
function repSet(a){a=Math.max(0,Math.min(1,a));u=a;if(r)setRepAudioVolume(a);if(a>0)localStorage.setItem("ac_vol_base",String(a));repPaint(a);paintVolumePercent();volTrace("replacement-slider",a)}
var RMS_KEY="anticensor_rms_settings";
function rmsData(){try{var d=JSON.parse(localStorage.getItem(RMS_KEY)||"{}");return d&&typeof d==="object"?d:{}}catch(e){return {}}}
function rmsGlobal(){var d=rmsData(),v=parseFloat(d.global);return isFinite(v)?Math.max(-12,Math.min(12,v)):0}
function rmsTrack(id){var d=rmsData(),v=parseFloat(id&&d.tracks&&d.tracks[id]);return isFinite(v)?Math.max(-12,Math.min(12,v)):0}
function rmsSave(global,id,value){var d=rmsData();d.global=Math.max(-12,Math.min(12,parseFloat(global)||0));d.tracks=d.tracks||{};if(id)d.tracks[id]=Math.max(-12,Math.min(12,parseFloat(value)||0));try{localStorage.setItem(RMS_KEY,JSON.stringify(d))}catch(e){}}
function rmsMultiplier(id){return Math.pow(10,(rmsGlobal()+rmsTrack(id))/20)}
// Empirical attenuation measured from loopback recordings at 25%, 75% and 100%.
function replacementAttenuationDb(value){
  var x=Math.max(0,Math.min(1,Number(value)||0));
  var points=[[0,0],[.25,-13.42],[.75,-7.51],[1,0]];
  for(var i=1;i<points.length;i++)if(x<=points[i][0]){
    var a=points[i-1],b=points[i],t=(x-a[0])/(b[0]-a[0]);
    return a[1]+(b[1]-a[1])*t;
  }
  return 0;
}
function setRepAudioVolume(value){if(r){var level=Math.max(0,Math.min(1,Number(value)||0));var gain=Math.pow(10,replacementAttenuationDb(level)/20);r.volume=Math.max(0,Math.min(1,level*level*gain*rmsMultiplier(v())))}volTrace("replacement-applied",value)}
function rmsApply(){if(r)setRepAudioVolume(u);paintRms()}
function rmsLabel(value){return (value>0?"+":"")+value.toFixed(1)+" dB"}
function rmsPopup(){return document.getElementById("ac-rms-popup")}
function rmsPaintValues(){var p=rmsPopup(),id=v(),playing=false;try{playing=!!Spicetify.Player.isPlaying()}catch(e){}if(!p)return;var g=p.querySelector("[data-rms-global]"),t=p.querySelector("[data-rms-track]"),gv=p.querySelector("[data-rms-global-value]"),tv=p.querySelector("[data-rms-track-value]");if(g){g.value=String(rmsGlobal());if(gv)gv.value=rmsGlobal().toFixed(1)}if(t){var enabled=!!(playing&&id&&swapUrl()&&SES);t.disabled=!enabled;t.value=String(rmsTrack(id));if(tv){tv.disabled=!enabled;tv.value=enabled?rmsTrack(id).toFixed(1):""}}}
function rmsClose(){var p=rmsPopup();if(p)p.remove()}
function rmsOpen(){var old=rmsPopup();if(old){old.remove();return}var b=document.getElementById("ac-rms");if(!b)return;var p=document.createElement("div");p.id="ac-rms-popup";p.style.cssText="position:fixed;z-index:10000;width:280px;padding:16px;background:#282828;color:#fff;border-radius:8px;box-shadow:0 8px 24px #000b;font:12px SpotifyCircular,Arial,sans-serif;box-sizing:border-box";p.innerHTML='<div style="font-size:14px;font-weight:700;line-height:20px;margin-bottom:12px">Нормализация громкости</div><label style="display:block;color:#fff;font-weight:700;margin:9px 0 6px">Общая для замен</label><div style="display:flex;align-items:center;gap:8px"><input data-rms-global type="range" min="-12" max="12" step="0.1" style="flex:1;accent-color:#1ed760"><input data-rms-global-value type="number" min="-12" max="12" step="0.1" style="width:58px;background:#3e3e3e;border:1px solid #777;border-radius:3px;color:#fff;padding:3px;text-align:right"><span>dB</span></div><button data-rms-reset-global type="button" style="margin-top:7px;border:0;border-radius:4px;padding:5px 9px;background:#535353;color:#fff;font:inherit;cursor:pointer">Reset</button><label style="display:block;color:#fff;font-weight:700;margin:14px 0 6px">Текущий трек</label><div style="display:flex;align-items:center;gap:8px"><input data-rms-track type="range" min="-12" max="12" step="0.1" style="flex:1;accent-color:#1ed760"><input data-rms-track-value type="number" min="-12" max="12" step="0.1" style="width:58px;background:#3e3e3e;border:1px solid #777;border-radius:3px;color:#fff;padding:3px;text-align:right"><span>dB</span></div><button data-rms-reset-track type="button" style="margin-top:7px;border:0;border-radius:4px;padding:5px 9px;background:#535353;color:#fff;font:inherit;cursor:pointer">Reset</button><div style="margin-top:12px;color:#b3b3b3;line-height:16px">0 dB — без изменения<br>Диапазон: −12…+12 dB</div>';document.body.appendChild(p);var box=b.getBoundingClientRect(),width=280,left=Math.max(8,Math.min(window.innerWidth-width-8,box.left+box.width/2-width/2));p.style.left=left+"px";p.style.bottom=Math.max(8,window.innerHeight-box.top+8)+"px";var g=p.querySelector("[data-rms-global]"),t=p.querySelector("[data-rms-track]"),gv=p.querySelector("[data-rms-global-value]"),tv=p.querySelector("[data-rms-track-value]");g.addEventListener("input",function(){rmsSave(g.value,v(),rmsTrack(v()));rmsApply()});gv.addEventListener("change",function(){var n=Math.max(-12,Math.min(12,parseFloat(gv.value)||0));rmsSave(n,v(),rmsTrack(v()));rmsApply()});t.addEventListener("input",function(){rmsSave(rmsGlobal(),v(),t.value);rmsApply()});tv.addEventListener("change",function(){var n=Math.max(-12,Math.min(12,parseFloat(tv.value)||0));rmsSave(rmsGlobal(),v(),n);rmsApply()});p.querySelector("[data-rms-reset-global]").addEventListener("click",function(){rmsSave(0,v(),rmsTrack(v()));rmsApply()});p.querySelector("[data-rms-reset-track]").addEventListener("click",function(){rmsSave(rmsGlobal(),v(),0);rmsApply()});rmsPaintValues()}
function paintRms(){var b=document.getElementById("ac-rms");if(!b)return;var id=v(),playing=false;try{playing=!!Spicetify.Player.isPlaying()}catch(e){}var available=!!(playing&&id&&swapUrl()),active=!!SES;b.dataset.available=available?"1":"0";b.dataset.active=active?"1":"0";b.style.color=available?"#1ed760":"#777";b.style.borderColor=available?"#1ed760":"#555";b.title="Нормализация громкости заменённых треков";b.setAttribute("aria-label",b.title);rmsPaintValues()}
function makeRms(){if(document.getElementById("ac-rms"))return document.getElementById("ac-rms");var b=document.createElement("button");b.id="ac-rms";b.type="button";b.textContent="RMS";b.style.cssText="background:transparent;border:1.5px solid #1ed760;border-radius:4px;color:#1ed760;font-size:10px;font-weight:700;line-height:32px;font-family:inherit;height:32px;min-width:44px;padding:0 6px;margin:0 4px;cursor:pointer;letter-spacing:.4px;display:inline-flex;align-items:center;justify-content:center;flex:none";b.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();rmsOpen()});return b}
var VGEN=0;
// после снятия mute доводим штатную громкость до уровня замены
function volTo(v,n){
  var g=++VGEN;
  (function step(k){
    if(g!==VGEN)return;
    if(!isMuted()){
      if(v>0&&Math.abs(Spicetify.Player.getVolume()-v)>.01){try{Spicetify.Player.setVolume(v)}catch(e){}}
      return;
    }
    setNative(false);
    if(k>0)setTimeout(function(){step(k-1)},140);
  })(n);
}
var SWAP=null;
var NO_SWAP_KEY="anticensor_no_replace";
function noSwapTracks(){try{var data=JSON.parse(localStorage.getItem(NO_SWAP_KEY)||"[]");return new Set(Array.isArray(data)?data:[])}catch(e){return new Set()}}
function isNoSwap(id){return !!id&&noSwapTracks().has(id)}
function setNoSwap(id,disabled){
  if(!id)return;
  var tracks=noSwapTracks();
  if(disabled)tracks.add(id);else tracks.delete(id);
  try{localStorage.setItem(NO_SWAP_KEY,JSON.stringify([...tracks]))}catch(e){Spicetify.showNotification("Не удалось сохранить настройку трека");return}
  if(v()===id){
    if(disabled)release();
    else {var url=swapUrl();if(url)x(url)}
  }
  paintTrackToggle();
  window.dispatchEvent(new Event("anticensor:preference-changed"));
  Spicetify.showNotification(disabled?"Для этого трека включён оригинал":"Автоматическая замена трека включена");
}
function swapUrl(){try{var id=v(),db=window.__AC_DB;return E(id,db)||(w().has(id)?null:FI())}catch(e){return null}}
function paintTrackToggle(){
  var id=v(),existing=document.getElementById("ac-track-toggle");
  if(!id||!swapUrl()){if(existing)existing.remove();return}
  var root=document.querySelector('[data-testid="now-playing-widget-v2"]')||document.querySelector('[data-testid="now-playing-widget"]')||document.querySelector('.main-nowPlayingWidget-container');
  var like=root&&(root.querySelector('[data-testid="add-button"]')||root.querySelector('[data-testid="add-button-active"]')||root.querySelector('[data-testid="add-to-library-button"]')||root.querySelector('button[aria-checked]')||root.querySelector('button[aria-label*="библиотек"]')||root.querySelector('button[aria-label*="library"]'));
  if(!like){if(existing)existing.remove();return}
  var button=existing;
  if(!button){button=document.createElement("button");button.id="ac-track-toggle";button.type="button";button.textContent="Ex";button.style.cssText="background:transparent;border:1.5px solid;border-radius:2px;font-size:10px;font-weight:700;line-height:14px;padding:0 3px;margin-inline-start:6px;cursor:pointer;flex:none";button.addEventListener("click",function(){var current=v();if(current)setNoSwap(current,!isNoSwap(current))})}
  if(button.previousElementSibling!==like)like.insertAdjacentElement("afterend",button);
  var disabled=isNoSwap(id);
  button.dataset.disabled=disabled?"1":"0";
  button.style.color=disabled?"#fff":"#e91429";
  button.title=disabled?"Включить автоматическую замену этого трека":"Не заменять этот трек на нецензурную версию";
  button.setAttribute("aria-label",button.title);button.setAttribute("aria-pressed",disabled?"true":"false");
}
function toggleSwap(){
  try{
    if(SES){release();Spicetify.showNotification&&Spicetify.showNotification("\u0412\u043a\u043b\u044e\u0447\u0435\u043d\u0430 \u0446\u0435\u043d\u0437\u0443\u0440\u043d\u0430\u044f \u0432\u0435\u0440\u0441\u0438\u044f");return}
    var u2=swapUrl();if(u2){
      x(u2);
      Spicetify.showNotification&&Spicetify.showNotification("\u0412\u043a\u043b\u044e\u0447\u0435\u043d\u0430 \u0432\u0435\u0440\u0441\u0438\u044f \u0431\u0435\u0437 \u0446\u0435\u043d\u0437\u0443\u0440\u044b, \u0438\u043d\u0442\u0435\u0440\u0444\u0435\u0439\u0441 \u043e\u043a\u0440\u0430\u0448\u0438\u0432\u0430\u0435\u0442\u0441\u044f \u0432 \u043a\u0440\u0430\u0441\u043d\u044b\u0439 \u0442\u043e\u043b\u044c\u043a\u043e \u0434\u043b\u044f \u0442\u0430\u043a\u0438\u0445 \u0442\u0440\u0435\u043a\u043e\u0432");
    }
  }catch(e){}
}
function makeSwap(){
  if(SWAP&&SWAP.isConnected)return SWAP;
  var sh=document.querySelector('[data-testid="control-button-shuffle"]');
  if(!sh){var rp=document.querySelector('[data-testid="control-button-repeat"]');sh=rp&&rp.parentElement&&rp.parentElement.firstElementChild}
  if(!sh||!sh.parentElement)return null;
   var b=document.createElement("button");
  b.id="ac-swap";b.type="button";b.textContent="EXPLT";
  b.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();toggleSwap()});
   var play=document.querySelector('[data-testid="control-button-playpause"]');
   var host=(play&&play.parentElement)||sh.parentElement;
   var rms=makeRms();host.insertBefore(rms,play||sh);host.insertBefore(b,play?play.nextSibling:sh);
   SWAP=b;return b;
}
function paintSwap(){
  var b=SWAP&&SWAP.isConnected?SWAP:makeSwap();
  if(!b)return;
  var on=!!SES;
  b.dataset.on=on?"1":"0";
  var t=on?"\u0412\u0435\u0440\u043d\u0443\u0442\u044c \u0446\u0435\u043d\u0437\u0443\u0440\u043d\u0443\u044e \u0432\u0435\u0440\u0441\u0438\u044e":"\u0412\u043a\u043b\u044e\u0447\u0438\u0442\u044c \u0432\u0435\u0440\u0441\u0438\u044e \u0431\u0435\u0437 \u0446\u0435\u043d\u0437\u0443\u0440\u044b";
   b.title=t;b.setAttribute("aria-label",t);
   paintRms();
 }
var CTXAT=0;
// помечаем строку текущего плейлиста/альбома в библиотеке: держится и на паузе
function markContext(){
  var dst=null;
  try{dst=Spicetify.Player.data.context&&Spicetify.Player.data.context.uri}catch(e){}
  if(!dst)return;
  var id=dst.split(":").pop();
  var rows=document.querySelectorAll(".main-yourLibraryX-listItem");
  for(var i=0;i<rows.length;i++){
    var r=rows[i],on=(r.getAttribute("aria-labelledby")||"").indexOf(id)>=0;
    if(!on){
      var a=r.querySelector('a[href*="/playlist/"],a[href*="/album/"],a[href*="/artist/"]');
      if(a)on=(a.getAttribute("href")||"").indexOf(id)>=0;
    }
    r.classList.toggle("ac-ctx-active",on);
  }
  var item=null;
  try{item=Spicetify.Player.data.item}catch(e){}
  var nm=item&&item.name?(item.name+"").trim():"";
  var qrows=document.querySelectorAll("[aria-label=\"\u041e\u0447\u0435\u0440\u0435\u0434\u044c\"] [role=\"row\"]");
  for(var j=0;j<qrows.length;j++){
    var qr=qrows[j],qon=false;
    if(nm){
      var qt=qr.querySelector("[class*=\"legacy-list-row-title\"]");
      qon=!!(qt&&(qt.textContent||"").replace("EXPLT","").trim()===nm);
    }
    qr.classList.toggle("ac-q-current",qon);
  }
}
// чего хотим от штатного mute: при замене он всегда выключен (глушим ценз),
// без замены — ровно то, что выбрал пользователь
function nativeTarget(){return SES?true:!!USER_MUTED}
function setNative(on){
  try{
    if(isMuted()===on)return true;
    var b=document.querySelector('[data-testid="volume-bar-toggle-mute-button"]');
    if(b){LMUT=Date.now();b.click();return true}
    if(Spicetify.Player.setMute){LMUT=Date.now();Spicetify.Player.setMute(on);return true}
  }catch(e){}
  return false
}
// доводим mute до цели с повторами, не считая клик успешным заранее
function enforce(gen,n){
  if(gen!==GEN)return;
  var want=nativeTarget();
  if(isMuted()!==want&&Date.now()-LMUT>250)setNative(want);
  if(n>0)setTimeout(function(){enforce(gen,n-1)},180);
  else OBS=isMuted();
}
function release(){
  GEN++,ST&&(clearTimeout(ST),ST=0),c&&c();
  document.querySelectorAll("audio[data-ac-replacement]").forEach(function(a){
    try{a.pause(),a.src="",a.remove()}catch(e){}
  });
  r=null,d=false;
  var s0=SES;SES=null,J();
  document.body.classList.remove("anticensor-replaced");
  paintSwap();
  paintTrackToggle();
  // после размьючивания переносим громкость замены на ценз, чтобы не было скачка
  if(s0&&!s0.userMuted&&u>0)volTo(u,10);
  enforce(GEN,10);OBS=isMuted();
}
document.addEventListener("input",function(e){
  var t=e.target;
  if(!t||!t.matches||!t.matches('[data-testid="volume-bar"] input[type="range"]'))return;
  if(S&&S.contains(t))return;
  var v0=parseFloat(t.value);
  setTimeout(function(){volTrace("native-slider-settled",v0)},200);
  if(!(v0>0))return;
  u=v0,localStorage.setItem("ac_vol_base",String(v0));
  if(SES){SES.base=v0,setRepAudioVolume(v0)}
  paintVolumePercent();
  if(USER_MUTED){
    USER_MUTED=false;
    if(SES){SES.userMuted=false,r&&(r.muted=false)}
    paintRepIcon();
    enforce(GEN,6);
  }
},true);
var volumePointer=null;
document.addEventListener("pointerdown",function(e){
  if(localStorage.getItem("ac_volume_trace_enabled")!=="1")return;
  var target=e.target,bar=target&&target.closest&&target.closest('[data-testid="volume-bar"]');
  if(!bar)return;
  var replacement=!!(S&&S.contains(target));
  var slider=replacement?repRange():(target.closest('[role="slider"],input[type="range"], [data-testid="volume-bar-slider"]')||bar.querySelector('[role="slider"],input[type="range"], [data-testid="volume-bar-slider"]'));
  if(!slider||!slider.getBoundingClientRect)return;
  var box=slider.getBoundingClientRect();
  if(box.width>0)volumePointer={id:e.pointerId,track:v(),replacement:replacement,left:box.left,width:box.width,slider:slider};
},true);
document.addEventListener("pointerup",function(e){
  var p=volumePointer;volumePointer=null;
  if(!p||p.id!==e.pointerId)return;
  var position={left:p.left,width:p.width,clientX:e.clientX,ratio:Math.max(0,Math.min(1,(e.clientX-p.left)/p.width)),role:p.slider.getAttribute("role"),tag:p.slider.tagName,ariaValue:p.slider.getAttribute("aria-valuenow"),inputValue:p.slider.value||null};
  setTimeout(function(){if(v()===p.track)volTrace(p.replacement?"replacement-pointer-settled":"native-pointer-settled",null,position)},300);
},true);
document.addEventListener("pointercancel",function(){volumePointer=null},true);
document.addEventListener("click",function(e){
  var b=e.target&&e.target.closest&&e.target.closest('[data-testid="volume-bar-toggle-mute-button"]');
  if(!b)return;
  if(Date.now()-LMUT<400)return; // наш программный клик
  if(SES){
    // на замене кнопка управляет громкостью замены; ценз остаётся в mute
    e.preventDefault();e.stopPropagation();
    if(!USER_MUTED){
      USER_MUTED=true;
      SES.lastVol=u>0?u:(SES.lastVol>0?SES.lastVol:1);
      if(r)r.muted=true;
      repPaint(0);
    }else{
      USER_MUTED=false;
      var v=SES.lastVol>0?SES.lastVol:(u>0?u:1);
      if(r)r.muted=false;
      repSet(v);
    }
    SES.userMuted=USER_MUTED;
    paintRepIcon();
    OBS=isMuted(),enforce(GEN,6);
    return;
  }
  // без замены не мешаем штатному mute, но запоминаем намерение после клика
  setTimeout(function(){
    if(SES)return;
    USER_MUTED=isMuted(),OBS=USER_MUTED;
  },80);
},true);
setInterval(function(){
  OBS=isMuted();
  if(SES&&!r){release();return}
   if(SES)paintRepIcon();
   paintRms();
   if(!SES)ensureNativeVolumeSlider();
   paintVolumePercent();
  paintSwap();
  paintTrackToggle();
  if(SES&&isMuted()!==true&&Date.now()-LMUT>600)setNative(true);
  if(Date.now()-CTXAT>1800){CTXAT=Date.now();markContext()}
  if(SES&&(!S||!S.isConnected)&&document.querySelector('[data-testid="volume-bar"]'))_r(3);
},500);
(function(){
  var s=document.getElementById("ac-red-vol");
  if(s)return;
  s=document.createElement("style"),s.id="ac-red-vol";
  s.textContent='[data-testid="volume-bar"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"]{color:#e91429!important;opacity:1!important}[data-testid="volume-bar"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"] svg{fill:#e91429!important}body.anticensor-replaced .x-progressBar-fillColor{background-color:#e91429!important}body.anticensor-replaced .x-progressBar-progressFillColor{background-color:rgba(233,20,41,.35)!important}body.anticensor-replaced .progress-bar__slider{background-color:#e91429!important}body.anticensor-replaced .encore-bright-accent-set{background-color:#e91429!important;color:#fff!important}body.anticensor-replaced .encore-bright-accent-set svg{fill:currentColor!important}#ac-swap{-webkit-appearance:none;appearance:none;background:transparent;border:1.5px solid #1ed760;border-radius:4px;color:#1ed760;font-size:10px;font-weight:700;line-height:32px;font-family:inherit;height:32px;min-width:44px;padding:0 6px;margin:0;cursor:pointer;letter-spacing:.4px;display:inline-flex;align-items:center;justify-content:center;flex:none;box-shadow:none}#ac-swap[data-on="1"]{border-color:#e91429;color:#e91429}#ac-swap:hover{filter:brightness(1.2)}body.anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActive,body.anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActive{color:#e91429!important}body.anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActiveDot:after,body.anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActiveDot:after{background-color:#e91429!important}body.anticensor-replaced button.encore-internal-color-text-bright-accent{color:#e91429!important}body.anticensor-replaced button.encore-internal-color-text-bright-accent svg{fill:#e91429!important}body.anticensor-replaced [data-testid="add-button"],body.anticensor-replaced [data-testid="add-button"] *{color:#e91429!important}body.anticensor-replaced [data-testid="add-button"] svg,body.anticensor-replaced [data-testid="add-button"] path{fill:#e91429!important}body.anticensor-replaced img[src*="equaliser"]{filter:brightness(0) saturate(100%) invert(16%) sepia(95%) saturate(4000%) hue-rotate(347deg) brightness(94%) contrast(96%)!important}body.anticensor-replaced .main-trackList-trackListRow:has(img[src*="equaliser"]) .main-trackList-rowMainContentTitle{color:#e91429!important}body.anticensor-replaced [role="row"]:has(img[src*="equaliser"]) [class*="legacy-list-row-title"]{color:#e91429!important}body.anticensor-replaced .ac-q-current [class*="legacy-list-row-title"],body.anticensor-replaced .ac-q-current [data-encore-id="listRowTitle"]{color:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem svg[style*="--text-bright-accent"]{fill:#e91429!important;--encore-icon-fill:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem:has([class*="dnLJySP7"]) svg{fill:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [class*="legacy-list-row-title"],body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [data-encore-id="listRowTitle"]{color:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active svg{fill:#e91429!important;--encore-icon-fill:#e91429!important}body.anticensor-replaced [role="tab"][aria-selected="true"],body.anticensor-replaced [class*="tab-item"][aria-selected="true"]{color:#e91429!important}body.anticensor-replaced [role="tab"][aria-selected="true"]:before,body.anticensor-replaced [class*="tab-item"][aria-selected="true"]:before{background-color:#e91429!important}';
  document.head.appendChild(s);
})();
window.__AC_M=function(){return{m:isMuted(),u:USER_MUTED,o:OBS,lm:Date.now()-LMUT,fix:FIXM,ses:!!SES,man:SES?!!SES.userMuted:null,was:SES?!!SES.userMuted:null,rv:r?r.muted:null,sld:!!S,tgt:nativeTarget()}};
'@
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $life)

# g() теперь полный release
$js = Rep $js 'function g(){r&&(r.pause(),r.src="",r.remove(),r=null,d=!1,c=null,J())}' 'function g(){release()}'
$js = Rep $js 'var d=!1,c=null,r=null,u=1;' 'var d=!1,c=null,r=null,u=(function(){try{var v=Spicetify.Player.getVolume();if(v>0)return v}catch(e){}return parseFloat(localStorage.getItem("ac_vol_base")||"")||.5})();'
$js = Rep $js 'document.querySelector(''.volume-bar[data-testid="volume-bar"]'')' 'document.querySelector(''[data-testid="volume-bar"]'')'
$js = Rep $js 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return;let t=e.querySelector(":scope > *:not(button)");if(!t)return;' 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return false;document.querySelectorAll("#anticensor-volume,#anticensor-native-volume").forEach(function(x){x.remove()});S=null;let t=e.querySelector(":scope > div:not(#anticensor-volume):not(#anticensor-native-volume)");if(!t)return false;'
$js = Rep $js 'e.appendChild(o),S=o}' 'e.appendChild(o),S=o;return true}function _r(n){if(!SES)return;if(_())return;n>0&&setTimeout(function(){SES&&_r(n-1)},300)}'
$js = Rep $js 'let o=document.createElement("div");o.id="anticensor-volume"' 'document.querySelectorAll("#anticensor-volume").forEach(function(x){x.remove()});S=null;let o=document.createElement("div");o.id="anticensor-volume"'
$js = Rep $js 'p=t,t.style.visibility="hidden"' 'p=t,t.style.visibility="hidden",t.setAttribute("data-ac-native-hidden","1"),t.style.display="none"'

# красная шкала замены: цвет, подпись, красная иконка
$js = Rep $js 'let n=a=>`linear-gradient(to right,#fff 0%,#fff ${a*100}%,rgba(255,255,255,.3) ${a*100}%,rgba(255,255,255,.3) 100%)`' 'let n=repGrad'
$js = Rep $js 'i.value=String(u)' 'i.value=String(SES&&SES.userMuted?0:u)'
$js = Rep $js 'background:${n(u)};' 'background:${n(i.value)};'
$js = Rep $js 'i.addEventListener("input",()=>{let a=parseFloat(i.value);r&&(r.volume=a),u=a,i.style.background=n(a)})' 'i.addEventListener("input",()=>{let a=parseFloat(i.value);if(a>0&&SES&&SES.userMuted){USER_MUTED=false,SES.userMuted=false,r&&(r.muted=false),paintRepIcon()}repSet(a)})'
$js = Rep $js 'i.type="range",i.min="0"' 'i.type="range",i.title="\u0413\u0440\u043e\u043c\u043a\u043e\u0441\u0442\u044c \u043d\u0435 \u0446\u0435\u043d\u0437\u0443\u0440\u0438\u0440\u043e\u0432\u0430\u043d\u043d\u043e\u0433\u043e \u0442\u0440\u0435\u043a\u0430",i.setAttribute("aria-label","\u0413\u0440\u043e\u043c\u043a\u043e\u0441\u0442\u044c \u043d\u0435 \u0446\u0435\u043d\u0437\u0443\u0440\u0438\u0440\u043e\u0432\u0430\u043d\u043d\u043e\u0433\u043e \u0442\u0440\u0435\u043a\u0430"),i.min="0"'
$js = Rep $js 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return false;' 'function _(){let e=document.querySelector(''[data-testid="volume-bar"]'');if(!e)return false;e.classList.add("anticensor-replaced");document.body.classList.add("anticensor-replaced");paintRepIcon();paintSwap();'
$js = Rep $js 'function J(){S?.remove(),S=null,p&&(p.style.visibility="",p=null)}' 'function J(){document.querySelectorAll("#anticensor-volume").forEach(function(x){x.remove()});document.querySelectorAll("[data-ac-native-hidden]").forEach(function(x){x.style.visibility="";x.style.display="";x.removeAttribute("data-ac-native-hidden")});var st=document.getElementById("anticensor-native-vol-style");if(st)st.remove();S=null;p&&(p.style.visibility="",p=null);var e=document.querySelector(''[data-testid="volume-bar"]'');e&&e.classList.remove("anticensor-replaced");document.body.classList.remove("anticensor-replaced");restoreRepIcon();paintVolumePercent()}'

# новая сессия трека: при переходе с обычного трека сначала читаем
# актуальную системную громкость, а не оставшееся значение прошлой замены
$js = Rep $js 'function x(e){g(),u=Spicetify.Player.getVolume(),_(),' 'function x(e){var g0,nativeVol=0;try{nativeVol=Spicetify.Player.getVolume()}catch(err){}if(nativeVol>0)u=nativeVol;g(),g0=GEN,VGEN++,SES={userMuted:!!USER_MUTED,manual:!1,base:(u>0?u:(Spicetify.Player.getVolume()>0?Spicetify.Player.getVolume():.5))},SES.base>0||(SES.base=.5),SES.lastVol=SES.base,u=SES.base,_r(8),document.body.classList.add("anticensor-replaced"),'

# переиспользовать предзагруз только если он ещё в документе
$js = Rep $js 's&&m===e?(r=s,s=null,m=null)' 's&&m===e&&s.isConnected?(r=s,s=null,m=null)'

# пометить замену и заглушить оригинал до play()
$js = Rep $js 'r.src=e,r.style.display="none",document.body.appendChild(r)' 'r.src=e,r.style.display="none",r.setAttribute("data-ac-replacement","1"),document.body.appendChild(r)'
$js = Rep $js 'r.volume=u,d=!0;' 'setRepAudioVolume(u),r.muted=!!USER_MUTED,d=!0,enforce(GEN,8);repPaint(SES.userMuted?0:u);'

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
$js = Rep $js 'let i=E(n,e)||(w().has(n)?null:FI());if(i)try{x(i)' 'let i=isNoSwap(n)?null:(E(n,e)||(w().has(n)?null:FI()));if(i)try{x(i)'
$js = Rep $js 'function V(e){return function(){g(),ST&&(clearTimeout(ST),ST=0),s&&(s.src="",s.remove(),s=null),m=null;var g0=GEN;ST=setTimeout(function(){if(g0!==GEN)return;let n=v();if(!n)return;let i=isNoSwap(n)?null:(E(n,e)||(w().has(n)?null:FI()));if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}else g();H(e)},300)}}' 'function V(e){return function(){g(),ST&&(clearTimeout(ST),ST=0),s&&(s.src="",s.remove(),s=null),m=null;var g0=GEN,tries=0;function retry(){if(g0!==GEN)return;tries++;var n=v();if(!n){if(tries<6)ST=setTimeout(retry,250);return}var i=isNoSwap(n)?null:(E(n,e)||(w().has(n)?null:FI()));if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}else if(tries<6){ST=setTimeout(retry,250)}H(e)}ST=setTimeout(retry,300)}}'
$js = Rep $js 'function B(e){new Spicetify.ContextMenu.Item' 'function B(e){new Spicetify.ContextMenu.Item("Не заменять на нецензурную версию",([t])=>{let id=f(t);if(id)setNoSwap(id,true)},([t])=>{let id=f(t);return !!id&&!isNoSwap(id)}).register();new Spicetify.ContextMenu.Item("Разрешить автоматическую замену",([t])=>{let id=f(t);if(id)setNoSwap(id,false)},([t])=>{let id=f(t);return !!id&&isNoSwap(id)}).register();new Spicetify.ContextMenu.Item'
$js = Rep $js 'v()===n&&x(a)' 'v()===n&&!isNoSwap(n)&&x(a)'
# кратко объясняем красную иконку в уведомлении
$js = Rep $js 'Spicetify.showNotification(l.replaced)' 'Spicetify.showNotification(l.replaced+", \u0438\u043d\u0442\u0435\u0440\u0444\u0435\u0439\u0441 \u043e\u043a\u0440\u0430\u0448\u0438\u0432\u0430\u0435\u0442\u0441\u044f \u0432 \u043a\u0440\u0430\u0441\u043d\u044b\u0439 \u0442\u043e\u043b\u044c\u043a\u043e \u0434\u043b\u044f \u0442\u0430\u043a\u0438\u0445 \u0442\u0440\u0435\u043a\u043e\u0432")'

# предзагруз помечаем отдельно
$js = Rep $js 's.style.display="none",document.body.appendChild(s)' 's.style.display="none",s.setAttribute("data-ac-preload","1"),document.body.appendChild(s)'

# если старый аддон успел загрузиться раньше — снять его шкалу и висящий mute
$js = Rep $js 'let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)' 'document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();var st0=0,si=setInterval(function(){if(st0++>22){clearInterval(si);return}var v1=Spicetify.Player.getVolume();if(!isMuted()&&v1>0)u=v1;if(!FIXM&&st0>=2){FIXM=true;if(isMuted()&&!(v1>0)){USER_MUTED=false;LMUT=Date.now();try{Spicetify.Player.setMute(false)}catch(e){}}OBS=isMuted();SES&&(SES.userMuted=false,r&&(r.muted=false))}},1200);let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)'
$js = Rep $js 'document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();' 'window.__AC_DB=e;document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();'

# контроль сборки
foreach ($need in 'function release(){', 'function nativeTarget(){', 'function enforce(', 'function paintRepIcon(){', 'function repSet(', 'function paintSwap(', 'function volTo(', '#ac-swap', 'restoreRepIcon()', 'x-progressBar-fillColor', 'anticensor-replaced', 'userMuted:!!USER_MUTED', 'r.muted=!!USER_MUTED', 'data-ac-replacement', 'window.__AC_UI=1', 'st0>=2', 'setRepAudioVolume(', 'FIXM') {
  if (-not $js.Contains($need)) { throw "patch missing: $need" }
}

$badges = [IO.File]::ReadAllText((Join-Path $root 'extensions\AntiCensorBadges.js'), [Text.Encoding]::UTF8)
$js += "`n" + $badges
if ($js.Length -lt 100000 -or -not $js.Contains('window.__AC_INDEX=MI')) { throw 'Generated AntiCensor.js failed validation' }
[IO.File]::WriteAllText($ext, $js, [Text.UTF8Encoding]::new($false))

if ($NoInstall) { "done: $($rows.Count) entries (no install)"; return }
if (-not (Test-Path $spicetify)) { throw 'Spicetify not found' }

New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item $ext (Join-Path $target 'AntiCensor.js') -Force
& $spicetify --bypass-admin apply
"done: $($rows.Count) entries"
