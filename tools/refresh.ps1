# Пересборка индекса и патч AntiCensor.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tools/refresh.ps1 [-NoInstall]
# -NoInstall — только собрать extensions/AntiCensor.js, не трогая Spicetify.
param(
  [switch]$NoInstall,
  [switch]$NoApply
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

# Индекс сериализуем как JSON, не собираем исполняемый JS из значений источника.
$indexRows = foreach ($x in (Get-Content $data -Raw -Encoding UTF8 | ConvertFrom-Json)) {
  $trackId = [string]$x.id
  $trackUrl = [Uri]$null
  if ($trackId -notmatch '^\d+$') { throw "Invalid source track ID: $trackId" }
  if (-not [Uri]::TryCreate([string]$x.url, [UriKind]::Absolute, [ref]$trackUrl) -or
      $trackUrl.Scheme -ne 'https' -or $trackUrl.Host -ne 'raw.githubusercontent.com' -or
      -not $trackUrl.IsDefaultPort -or $trackUrl.UserInfo) {
    throw "Refusing non-approved replacement URL for source track $trackId"
  }
  if ([string]::IsNullOrWhiteSpace([string]$x.t) -or
      @($x.a | Where-Object { -not [string]::IsNullOrWhiteSpace([string]$_) }).Count -eq 0) {
    throw "Invalid title or artist list for source track $trackId"
  }
  [ordered]@{
    id = $trackId
    t  = [string]$x.t
    a  = @($x.a | ForEach-Object { [string]$_ })
    v  = @($x.v | ForEach-Object { [string]$_ } | Where-Object { $_ })
    u  = [string]$x.url
  }
}
$rows = @($indexRows)
$indexJson = ConvertTo-Json -InputObject $rows -Depth 8 -Compress
$buildVer = [string](Get-Content (Join-Path $root 'data\index.json') -Raw | ConvertFrom-Json).v
$index = 'var MI=' + $indexJson + ';window.__AC_INDEX=MI;'
$spotifyMatches = Get-Content (Join-Path $root 'data\spotify-matches.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$index += 'var SPOTIFY_MATCHES=' + (ConvertTo-Json -InputObject @($spotifyMatches) -Depth 5 -Compress) + ';'
if ($rows.Count -lt 100) { throw "Refusing to build an unusually small index: $($rows.Count) entries" }
"entries: $($rows.Count)"

# Читаем апстрим в память: не перезаписываем рабочий файл при ошибке сборки.
$upstreamCommit = '396d2018829112b15251060f49bca35cb594f92a'
$upstreamUrl = "https://raw.githubusercontent.com/vvertax/AntiCensor/$upstreamCommit/dist/AntiCensor.js"
$upstreamTemp = Join-Path $env:TEMP ('anticensor-upstream-' + [Guid]::NewGuid().ToString('N') + '.js')
try {
  Invoke-WebRequest $upstreamUrl -OutFile $upstreamTemp -UseBasicParsing
  $upstreamHash = (Get-FileHash -LiteralPath $upstreamTemp -Algorithm SHA256).Hash
  $expectedUpstreamHash = 'B08473FD90B8BFDAA6CF04D78C69138C32776B1A1BB32F9A0781FA916DEF244F'
  if ($upstreamHash -ne $expectedUpstreamHash) {
    throw "Pinned AntiCensor upstream failed SHA-256 verification: $upstreamHash"
  }
  $js = [IO.File]::ReadAllText($upstreamTemp, [Text.Encoding]::UTF8)
} finally {
  Remove-Item $upstreamTemp -Force -ErrorAction SilentlyContinue
}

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

# Клиентский сборщик двух FcCensor-баз и уведомление об обновлении.
$updater = [IO.File]::ReadAllText((Join-Path $PSScriptRoot 'index-updater.js'), [Text.Encoding]::UTF8)
$updater = $updater.Replace('__BUILD__', $buildVer)
$js = Rep $js 'function LA(item, spotifyId) {' ($updater + "`nfunction LA(item, spotifyId) {")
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

var GEN=0,SES=null,ST=0,LMUT=0,USER_MUTED=false,OBS=false;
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
function acInstallAudioMimeFallback(audio,url,generation){
  if(!audio||!url||!/^https:\/\/raw\.githubusercontent\.com\//i.test(url))return;
  audio.addEventListener("error",function(){
    if(generation!==GEN||audio!==r||audio.dataset.acMimeRetry==="1"||!audio.error||audio.error.code!==4)return;
    audio.dataset.acMimeRetry="1";
    var resumeAt=audio.currentTime||0,source=document.createElement("source");
    source.src=url;source.type="audio/mp4";
    audio.addEventListener("canplay",function resumeReplacement(){
      audio.removeEventListener("canplay",resumeReplacement);
      if(generation!==GEN||audio!==r)return;
      try{if(resumeAt>0)audio.currentTime=resumeAt}catch(e){}
      try{if(Spicetify.Player.isPlaying())audio.play().catch(function(error){console.warn("[AntiCensor] M4A resume failed:",error)})}catch(error){console.warn("[AntiCensor] M4A resume failed:",error)}
    });
    audio.removeAttribute("src");audio.replaceChildren(source);audio.load();
  });
}
function repGrad(a){var color=acColorFor("highlightVolume");return "linear-gradient(to right,"+color+" 0%,"+color+" "+(a*100)+"%,color-mix(in srgb,"+color+" 25%,transparent) "+(a*100)+"%,color-mix(in srgb,"+color+" 25%,transparent) 100%)"}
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
function repSet(a){a=Math.max(0,Math.min(1,a));u=a;if(r)setRepAudioVolume(a);try{localStorage.setItem("ac_vol_base",String(a))}catch(e){}repPaint(a);paintVolumePercent();volTrace("replacement-slider",a)}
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
function rmsPaintValues(){var id=v(),playing=false;try{playing=!!Spicetify.Player.isPlaying()}catch(e){}var enabled=!!(playing&&id&&swapUrl()),roots=[rmsPopup(),acSettingsPopup()].filter(Boolean);if(!roots.length)roots=[document];roots.forEach(function(p){var g=p.querySelector("[data-rms-global]"),t=p.querySelector("[data-rms-track]"),gv=p.querySelector("[data-rms-global-value]"),tv=p.querySelector("[data-rms-track-value]"),row=p.querySelector("[data-rms-track-row]");if(g){g.value=String(rmsGlobal());if(gv){var value=rmsGlobal().toFixed(1);if(gv.tagName==="INPUT"){if(document.activeElement!==gv)gv.value=value}else gv.textContent=rmsLabel(rmsGlobal())}}if(t){t.disabled=!enabled;t.value=String(rmsTrack(id));if(tv){var trackValue=rmsTrack(id).toFixed(1);if(tv.tagName==="INPUT"){if(document.activeElement!==tv)tv.value=trackValue}else tv.textContent=rmsLabel(rmsTrack(id))}if(row){row.style.opacity=enabled?"1":"0.45";row.title=enabled?"Настройка громкости для текущего трека":"Для этого трека нет доступной замены"}}})}
function rmsClose(){var p=rmsPopup();if(p)p.remove()}
function rmsOpen(){var old=rmsPopup();if(old){old.remove();return}var b=document.getElementById("ac-rms")||document.getElementById("ac-settings-rms");if(!b)return;var p=document.createElement("div");p.id="ac-rms-popup";p.style.cssText="position:fixed;z-index:10000;width:280px;padding:16px;background:#282828;color:#fff;border-radius:8px;box-shadow:0 8px 24px #000b;font:12px SpotifyCircular,Arial,sans-serif;box-sizing:border-box";p.innerHTML='<div style="font-size:14px;font-weight:700;line-height:20px;margin-bottom:12px">Нормализация громкости</div><label style="display:block;color:#fff;font-weight:700;margin:9px 0 6px">Общая для замен</label><div style="display:flex;align-items:center;gap:8px"><input data-rms-global type="range" min="-12" max="12" step="0.1" style="flex:1;accent-color:#1ed760"><input data-rms-global-value type="number" min="-12" max="12" step="0.1" style="width:58px;background:#3e3e3e;border:1px solid #777;border-radius:3px;color:#fff;padding:3px;text-align:right"><span>dB</span></div><button data-rms-reset-global type="button" style="margin-top:7px;border:0;border-radius:4px;padding:5px 9px;background:#535353;color:#fff;font:inherit;cursor:pointer">Reset</button><label style="display:block;color:#fff;font-weight:700;margin:14px 0 6px">Текущий трек</label><div style="display:flex;align-items:center;gap:8px"><input data-rms-track type="range" min="-12" max="12" step="0.1" style="flex:1;accent-color:#1ed760"><input data-rms-track-value type="number" min="-12" max="12" step="0.1" style="width:58px;background:#3e3e3e;border:1px solid #777;border-radius:3px;color:#fff;padding:3px;text-align:right"><span>dB</span></div><button data-rms-reset-track type="button" style="margin-top:7px;border:0;border-radius:4px;padding:5px 9px;background:#535353;color:#fff;font:inherit;cursor:pointer">Reset</button><div style="margin-top:12px;color:#b3b3b3;line-height:16px">0 dB — без изменения<br>Диапазон: −12…+12 dB</div>';document.body.appendChild(p);var box=b.getBoundingClientRect(),width=280,left=Math.max(8,Math.min(window.innerWidth-width-8,box.left+box.width/2-width/2));p.style.left=left+"px";p.style.bottom=Math.max(8,window.innerHeight-box.top+8)+"px";var g=p.querySelector("[data-rms-global]"),t=p.querySelector("[data-rms-track]"),gv=p.querySelector("[data-rms-global-value]"),tv=p.querySelector("[data-rms-track-value]");g.addEventListener("input",function(){rmsSave(g.value,v(),rmsTrack(v()));rmsApply()});gv.addEventListener("change",function(){var n=Math.max(-12,Math.min(12,parseFloat(gv.value)||0));rmsSave(n,v(),rmsTrack(v()));rmsApply()});t.addEventListener("input",function(){rmsSave(rmsGlobal(),v(),t.value);rmsApply()});tv.addEventListener("change",function(){var n=Math.max(-12,Math.min(12,parseFloat(tv.value)||0));rmsSave(rmsGlobal(),v(),n);rmsApply()});p.querySelector("[data-rms-reset-global]").addEventListener("click",function(){rmsSave(0,v(),rmsTrack(v()));rmsApply()});p.querySelector("[data-rms-reset-track]").addEventListener("click",function(){rmsSave(rmsGlobal(),v(),0);rmsApply()});rmsPaintValues()}
function openRmsSettings(){var p=acSettingsPopup();if(!p){toggleAcSettings();p=acSettingsPopup()}if(p){var slider=p.querySelector("[data-rms-global]");if(slider){var row=slider.closest("details");if(row)row.open=true;slider.scrollIntoView({block:"center",behavior:"smooth"})}}}
function paintRms(){var b=document.getElementById("ac-rms"),prefs=acPrefs();if(b&&!prefs.showRMS){b.remove();b=null}rmsPaintValues();if(b){b.dataset.active=SES?"1":"0";b.style.color=SES?"#e91429":"#1ed760";b.style.borderColor=SES?"#e91429":"#1ed760";b.title="Открыть настройки нормализации громкости (RMS)"}}
function makeRms(){if(!acPrefs().showRMS){var old=document.getElementById("ac-rms");if(old)old.remove();return null}if(document.getElementById("ac-rms"))return document.getElementById("ac-rms");var b=document.createElement("button");b.id="ac-rms";b.type="button";b.textContent="RMS";b.style.cssText="background:transparent;border:1.5px solid #1ed760;border-radius:4px;color:#1ed760;font-size:10px;font-weight:700;line-height:32px;font-family:inherit;height:32px;min-width:44px;padding:0 6px;margin:0 4px;cursor:pointer;letter-spacing:.4px;display:inline-flex;align-items:center;justify-content:center;flex:none";b.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();rmsOpen()});return b}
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
function isKnownNoReplace(id){var row=(window.__AC_SPOTIFY_MATCHES||[]).find(function(match){return match.spotify_id===String(id||"")});return !!(row&&row.status==="Не совпадает")}
var acOriginalLookup=E;E=function(id,db){if(isKnownNoReplace(id))return null;return acOriginalLookup(id,db)}
function swapUrl(){try{var id=v(),db=window.__AC_DB;if(isKnownNoReplace(id))return null;return E(id,db)||(w().has(id)?null:FI())}catch(e){return null}}
var AC_PREFS_KEY="ac_ui_settings",AC_DEFAULTS={colorEnabled:true,color:"#e91429",opacity:94,buttonBackground:true,showEx:true,showEXPLT:true,showRMS:true,showReviewQuick:true,showBadgeOutline:true,showFakeE:true,highlightEx:true,highlightEXPLT:true,highlightVolume:true,highlightProgress:true,highlightIcons:true,highlightTrackRows:true,highlightBadgeOutline:true,highlightFakeE:true};
function acPrefs(){var p={};try{p=JSON.parse(localStorage.getItem(AC_PREFS_KEY)||"{}")||{}}catch(e){};var d=Object.assign({},AC_DEFAULTS,p);if(!/^#[0-9a-f]{6}$/i.test(d.color))d.color=AC_DEFAULTS.color;d.opacity=isFinite(Number(d.opacity))?Math.max(25,Math.min(100,Number(d.opacity))):AC_DEFAULTS.opacity;Object.keys(AC_DEFAULTS).filter(function(k){return k!=="color"&&k!=="opacity"}).forEach(function(k){d[k]=d[k]!==false});return d}
function acAccent(){var p=acPrefs();return p.colorEnabled?p.color:"#b3b3b3"}
function acColorFor(key){var p=acPrefs();return p.colorEnabled&&p[key]===true?p.color:"#b3b3b3"}
function acTint(key,alpha){if(!acPrefs().buttonBackground)return "transparent";var color=acColorFor(key),m=/^#([0-9a-f]{6})$/i.exec(color);if(!m)return color;var value=parseInt(m[1],16);return "rgba("+((value>>16)&255)+","+((value>>8)&255)+","+(value&255)+","+alpha+")"}
function acEqualiserFilter(){var p=acPrefs();if(!p.colorEnabled||!p.highlightTrackRows)return "grayscale(1) opacity(.75)";var m=/^#([0-9a-f]{6})$/i.exec(p.color);if(!m)return "grayscale(1) opacity(.75)";var n=parseInt(m[1],16),r=((n>>16)&255)/255,g=((n>>8)&255)/255,b=(n&255)/255,max=Math.max(r,g,b),min=Math.min(r,g,b),h=0,d=max-min;if(d){if(max===r)h=60*((g-b)/d%6);else if(max===g)h=60*((b-r)/d+2);else h=60*((r-g)/d+4)}if(h<0)h+=360;var rotation=(Math.round(h-13)+360)%360;return "brightness(0) saturate(100%) invert(16%) sepia(95%) saturate(4000%) hue-rotate("+rotation+"deg) brightness(94%) contrast(96%)"}
function acApplyPrefs(){var p=acPrefs(),popup=acSettingsPopup();document.documentElement.style.setProperty("--ac-replacement-color",acAccent());document.documentElement.style.setProperty("--ac-highlight-explt-color",acColorFor("highlightEXPLT"));document.documentElement.style.setProperty("--ac-badge-outline-color",acColorFor("highlightBadgeOutline"));document.documentElement.style.setProperty("--ac-fake-e-color",acColorFor("highlightFakeE"));document.documentElement.style.setProperty("--ac-equaliser-filter",acEqualiserFilter());if(popup)popup.style.backgroundColor="rgba(40,40,40,"+(p.opacity/100)+")";if(document.body){document.body.classList.toggle("ac-color-enabled",p.colorEnabled);document.body.setAttribute("data-ac-show-badge-outline",p.showBadgeOutline?"1":"0");document.body.setAttribute("data-ac-show-fake-e",p.showFakeE?"1":"0");["highlightEx","highlightEXPLT","highlightVolume","highlightProgress","highlightIcons","highlightTrackRows"].forEach(function(k){document.body.setAttribute("data-ac-"+k,p[k]?"1":"0")})}repPaint(u);paintVolumePercent();paintRms();paintSwap();paintTrackToggle()}
function acSavePrefs(changes){var p=Object.assign({},acPrefs(),changes);try{localStorage.setItem(AC_PREFS_KEY,JSON.stringify(p))}catch(e){Spicetify.showNotification("Не удалось сохранить настройки");return false}acApplyPrefs();return true}
function paintTrackToggle(){
  paintSettingsActions();
  var id=v(),existing=document.getElementById("ac-track-toggle");
  var root=document.querySelector('[data-testid="now-playing-widget-v2"]')||document.querySelector('[data-testid="now-playing-widget"]')||document.querySelector('.main-nowPlayingWidget-container');
  var like=root&&(root.querySelector('[data-testid="add-button"]')||root.querySelector('[data-testid="add-button-active"]')||root.querySelector('[data-testid="add-to-library-button"]')||root.querySelector('button[aria-checked]')||root.querySelector('button[aria-label*="библиотек"]')||root.querySelector('button[aria-label*="library"]'));
  var gear=document.getElementById("ac-settings-button"),review=document.getElementById("ac-review-quick");
  var prefs=acPrefs();
  if(!like){if(existing)existing.remove();if(gear)gear.remove();if(review)review.remove();return}
  if(!gear){
    gear=document.createElement("button");gear.id="ac-settings-button";gear.type="button";
     gear.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><circle cx="12" cy="12" r="8"></circle><path d="M12 1.5v2.2M12 20.3v2.2M1.5 12h2.2M20.3 12h2.2M4.57 4.57l1.56 1.56M17.87 17.87l1.56 1.56M19.43 4.57l-1.56 1.56M6.13 17.87l-1.56 1.56"></path></svg>';
     gear.style.cssText="box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:44px;height:32px;min-width:44px;margin-inline-start:5px;padding:0;border:0;border-radius:4px;background:transparent;color:#b3b3b3;cursor:pointer;flex:none;vertical-align:middle";
    gear.title="Настройки AntiCensor";gear.setAttribute("aria-label",gear.title);
     gear.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();toggleAcSettings()});
   }
   if(!review){review=document.createElement("button");review.id="ac-review-quick";review.type="button";review.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.75h8l4 4v12.5H6z"></path><path d="M14 3.75v4h4M9 12h6M9 15h4"></path><path d="M19.5 14.5v6M16.5 17.5h6"></path></svg>';review.title="Добавить текущий трек в список ручной проверки";review.setAttribute("aria-label",review.title);review.style.cssText="box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;min-width:32px;margin-inline-start:3px;padding:0;border:0;border-radius:4px;background:transparent;color:#b3b3b3;cursor:pointer;flex:none";review.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();try{acAddCurrentTrackToReviewQueue();Spicetify.showNotification("Трек добавлен в список ручной проверки")}catch(error){Spicetify.showNotification("Не удалось добавить трек: "+String(error&&error.message||error))}})}
   if(!prefs.showReviewQuick){if(review)review.remove();review=null}
  if(!prefs.showEx||!id||!swapUrl()){
     if(existing)existing.remove();
     if(gear.previousElementSibling!==like)like.insertAdjacentElement("afterend",gear);
      if(review&&review.previousElementSibling!==gear)gear.insertAdjacentElement("afterend",review);
     return;
  }
  var button=existing;
  if(!button){button=document.createElement("button");button.id="ac-track-toggle";button.type="button";button.textContent="Ex";button.style.cssText="box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;width:44px;height:32px;min-width:44px;background:transparent;border:1.5px solid;border-radius:4px;font-family:inherit;font-size:10px;font-weight:700;line-height:32px;letter-spacing:.4px;padding:0;margin-inline-start:6px;cursor:pointer;flex:none;vertical-align:middle";button.addEventListener("click",function(){var current=v();if(current)setNoSwap(current,!isNoSwap(current))})}
  if(button.previousElementSibling!==like)like.insertAdjacentElement("afterend",button);
  if(button.nextElementSibling!==gear)button.insertAdjacentElement("afterend",gear);
  if(review&&review.previousElementSibling!==gear)gear.insertAdjacentElement("afterend",review);
  var disabled=isNoSwap(id);
   button.dataset.disabled=disabled?"1":"0";
   button.textContent=disabled?"Ex":"Ex ✓";
   button.style.color=disabled?"#fff":acColorFor("highlightEx");
   button.style.borderColor=disabled?"#fff":acColorFor("highlightEx");
   button.style.backgroundColor=disabled?"transparent":acTint("highlightEx",.18);
   button.title=disabled?"Трек исключён из автоматической замены":"Автоматическая замена разрешена для трека";
  button.setAttribute("aria-label",button.title);button.setAttribute("aria-pressed",disabled?"true":"false");
}
function acSettingsStatus(){
  var updater=window.__AC_INDEX_UPDATER,status=updater&&updater.status?updater.status():null;
  var last=status&&status.lastCheck;
  var check=last?(last.status==="up to date"?"Источники проверены, обновлений нет":last.status==="update available"?"Доступно обновление базы":last.status==="update dismissed"?"Обновление оставлено на потом":last.status==="error"?"Ошибка проверки: "+last.message:"Проверка ещё не выполнена"):"Модуль обновления недоступен";
  return {tracks:status?status.activeTracks:(window.__AC_INDEX||[]).length,matches:status?status.manualMatches:(window.SPOTIFY_MATCHES||[]).length,build:status?status.build:"—",check:check,checkedAt:last&&last.checkedAt?new Date(last.checkedAt).toLocaleString():"—"};
}
function acCollectDiagnosticReport(){
  var updater=window.__AC_INDEX_UPDATER,diagnostics=updater&&updater.diagnostics?updater.diagnostics():null;
  var item=null;try{item=Spicetify.Player.data&&Spicetify.Player.data.item}catch(e){}
  var uri=item&&item.uri||"",id=uri.split(":").pop()||null;
  var noReplaceRule=(window.__AC_SPOTIFY_MATCHES||[]).find(function(rule){return rule.spotify_id===String(id||"")&&rule.status==="Не совпадает"})||null;
  var artists=item&&Array.isArray(item.artists)?item.artists.map(function(a){return a&&a.name||""}).filter(Boolean):[];
  var lookup=null;try{if(item&&window.__AC_LOOKUP_DIAG)lookup=window.__AC_LOOKUP_DIAG(id,item.name,artists)}catch(e){lookup={error:String(e&&e.message||e)}}
  var legacyDb=window.__AC_DB||null,legacyOverrides={},legacyBlacklist=[],legacyUrl=null,overrideUrl=null,legacyTrackCount=null;
  try{legacyOverrides=typeof y==="function"?y():{}}catch(e){}
  try{legacyBlacklist=typeof w==="function"?Array.from(w()):[]}catch(e){}
  try{legacyUrl=legacyDb&&typeof L==="function"?L(id,legacyDb)||null:null}catch(e){}
  try{overrideUrl=id&&legacyOverrides?legacyOverrides[id]||null:null}catch(e){}
  try{legacyTrackCount=legacyDb&&legacyDb.tracks?Object.keys(legacyDb.tracks).length:null}catch(e){}
  var coreLookupUrl=null,selectedUrl=null,selectedBy="none";
  try{coreLookupUrl=typeof E==="function"?E(id,legacyDb)||null:null}catch(e){}
  try{selectedUrl=swapUrl()||null}catch(e){}
  if(selectedUrl){if(overrideUrl&&selectedUrl===overrideUrl)selectedBy="legacy-per-track-override";else if(legacyUrl&&selectedUrl===legacyUrl)selectedBy="legacy-database";else if(lookup&&lookup.resolved)selectedBy=lookup.reason;else selectedBy="other"}
  var liveAudio=null;try{if(r)liveAudio={src:r.src||null,currentSrc:r.currentSrc||null,readyState:r.readyState,networkState:r.networkState,paused:r.paused,muted:r.muted,volume:r.volume,duration:isFinite(r.duration)?r.duration:null,error:r.error?{code:r.error.code,message:r.error.message||null}:null}}catch(e){}
  var expectedUrl=lookup&&lookup.replacementUrl||null,actualUrl=selectedUrl||(liveAudio&&(liveAudio.currentSrc||liveAudio.src))||null,actualIndexRows=[];
  try{actualIndexRows=(window.__AC_INDEX||[]).filter(function(track){return track.u&&actualUrl&&track.u===actualUrl}).slice(0,10).map(function(track){return{id:String(track.id),title:track.t,artists:track.a,url:track.u}})}catch(e){}
  var config=Spicetify.Config||{},configInfo={};
  ["extensions","custom_apps","spotify_path","prefs_path","color_scheme"].forEach(function(key){if(config[key]!==undefined)configInfo[key]=config[key]});
  var localKeys=[];try{Object.keys(localStorage).filter(function(key){return /^(ac_|anticensor_)/i.test(key)}).forEach(function(key){var value=localStorage.getItem(key)||"";localKeys.push({key:key,characters:value.length})})}catch(e){}
  var legacyCache=null;try{legacyCache=JSON.parse(localStorage.getItem("anticensor_db_cache")||"null")}catch(e){}
  var legacyTracks=legacyCache&&legacyCache.data&&legacyCache.data.tracks;
  return {
    report:"AntiCensor diagnostic bundle",
    generatedAt:new Date().toISOString(),
    extension:{version:window.__AC_VERSION||"unknown",build:diagnostics&&diagnostics.build||"unknown",buildTrackCount:(window.__AC_INDEX||[]).length,windowLoaded:true},
    runtime:{userAgent:navigator.userAgent,language:navigator.language,platform:navigator.platform,spotifyConfig:configInfo,configuredInstallPaths:["%APPDATA%\\spicetify\\Extensions\\AntiCensor.js","%LOCALAPPDATA%\\spicetify\\Extensions\\AntiCensor.js"],physicalPathNote:"Spotify does not expose the physical extension file path to extension JavaScript. The BAT diagnostic is needed to resolve the actual path."},
    database:{
      updater:diagnostics,
      legacyCache:legacyCache?{exists:true,savedAt:legacyCache.ts||null,trackKeys:legacyTracks?Object.keys(legacyTracks).length:null}: {exists:false},
      antiCensorStorageKeys:localKeys,
      excludedTrackCount:(function(){try{return noSwapTracks().size}catch(e){return null}})(),
      rmsSettings:(function(){try{return JSON.parse(localStorage.getItem(RMS_KEY)||"{}")}catch(e){return{parseError:String(e)}}})()
    },
    currentTrack:item?{
      id:id,title:item.name||"",artists:artists,album:item.album&&item.album.name||null,
      durationMs:item.duration&&item.duration.milliseconds||null,
      replacementLookup:lookup,
      replacementResolution:{
        selectedBy:selectedBy,selectedUrl:selectedUrl,coreDatabaseLookupUrl:coreLookupUrl,
        legacyDatabaseTrackUrl:legacyUrl,legacyPerTrackOverrideUrl:overrideUrl,
        explicitNoReplacementRule:noReplaceRule||null,
        legacyBlacklistContainsTrack:legacyBlacklist.indexOf(id)>=0,
        legacyDatabaseTrackCount:legacyTrackCount,legacyOverridesCount:Object.keys(legacyOverrides||{}).length,
        legacyBlacklistCount:legacyBlacklist.length
      },
      liveReplacementAudio:liveAudio,currentlyReplaced:!!SES,excluded:isNoSwap(id)
    }:null,
    replacement:item?{
      lookup:lookup,
      expectedReplacement:lookup&&lookup.selectedReplacement||null,
      resolvedReplacementUrl:selectedUrl,
      activeAudioUrl:liveAudio&&(liveAudio.currentSrc||liveAudio.src)||null,
      selectedBy:selectedBy,
      activeUrlMatchesTitleLookup:expectedUrl&&actualUrl?expectedUrl===actualUrl:null,
      activeUrlIndexMetadata:actualIndexRows,
      currentlyReplaced:!!SES,
      audioElement:liveAudio
    }:null
  };
}
function acSettingsPopup(){return document.getElementById("ac-settings-popup")}
function paintSettingsActions(){var ex=document.getElementById("ac-settings-ex"),explt=document.getElementById("ac-settings-explt"),id=v(),available=!!(id&&swapUrl()),excluded=isNoSwap(id),playingReplacement=!!SES;if(ex){ex.disabled=!available;ex.dataset.active=available&&!excluded?"1":"0";ex.textContent=available&&!excluded?"Ex ✓":"Ex";ex.style.color=!available?"#777":excluded?"#fff":acColorFor("highlightEx");ex.style.borderColor=!available?"#777":excluded?"#fff":acColorFor("highlightEx");ex.style.backgroundColor=available&&!excluded?acTint("highlightEx",.18):"transparent"}if(explt){explt.disabled=!available;explt.dataset.active=playingReplacement?"1":"0";explt.textContent=playingReplacement?"EXPLT ✓":"EXPLT";explt.style.color=!available?"#777":playingReplacement?acColorFor("highlightEXPLT"):"#fff";explt.style.borderColor=!available?"#777":playingReplacement?acColorFor("highlightEXPLT"):"#fff";explt.style.backgroundColor=available&&playingReplacement?acTint("highlightEXPLT",.18):"transparent"}}
var AC_TRACK_REVIEW_KEY="ac_track_review_queue",AC_TRACK_REVIEW_LIMIT=100,AC_REVIEW_AUTO_SEEN=Object.create(null);
function acReadTrackReviewQueue(){try{var value=JSON.parse(localStorage.getItem(AC_TRACK_REVIEW_KEY)||"[]");return Array.isArray(value)?value:[]}catch(e){return[]}}
function acAddCurrentTrackToReviewQueue(){
  var report=acCollectDiagnosticReport(),track=report.currentTrack;
  if(!track)throw new Error("Не удалось определить текущий трек");
  var queue=acReadTrackReviewQueue(),now=new Date().toISOString();
  var observation={time:now,currentlyReplaced:track.currentlyReplaced,lookupReason:track.replacementLookup&&track.replacementLookup.reason||null,selectedBy:report.replacement&&report.replacement.selectedBy||null,expectedReplacement:report.replacement&&report.replacement.expectedReplacement||null,resolvedReplacementUrl:report.replacement&&report.replacement.resolvedReplacementUrl||null,activeAudioUrl:report.replacement&&report.replacement.activeAudioUrl||null,activeUrlMatchesTitleLookup:report.replacement&&report.replacement.activeUrlMatchesTitleLookup};
  var existing=queue.find(function(row){return row.spotifyTrackId===track.id});
  if(existing){
    existing.lastSeenAt=now;existing.title=track.title;existing.artists=track.artists;
    existing.lookup=track.replacementLookup;existing.replacement=report.replacement;
    existing.observations=Array.isArray(existing.observations)?existing.observations:[];
    existing.observations.push(observation);
    if(existing.observations.length>5)existing.observations.shift();
  }else{
    queue.unshift({spotifyTrackId:track.id,title:track.title,artists:track.artists,firstSeenAt:now,lastSeenAt:now,lookup:track.replacementLookup,replacement:report.replacement,observations:[observation]});
  }
  if(queue.length>AC_TRACK_REVIEW_LIMIT)queue.length=AC_TRACK_REVIEW_LIMIT;
  localStorage.setItem(AC_TRACK_REVIEW_KEY,JSON.stringify(queue));
  acRenderTrackReviewManager();
  return queue.length;
}
function acShowManualReviewNotice(track){
  var old=document.getElementById("ac-manual-review-notice");if(old)old.remove();
  var box=document.createElement("div");box.id="ac-manual-review-notice";box.setAttribute("role","status");
  box.style.cssText="position:fixed;z-index:10004;right:24px;bottom:24px;width:min(440px,calc(100vw - 32px));padding:14px;background:#282828;color:#fff;border:1px solid #777;border-radius:8px;box-shadow:0 8px 24px #000b;font:12px SpotifyCircular,Arial,sans-serif;line-height:17px";
  var heading=document.createElement("strong");heading.textContent="Требуется ручная проверка";heading.style.cssText="display:block;font-size:14px;margin-bottom:6px";
  var message=document.createElement("div");message.textContent="«"+(track.title||"Трек")+"» есть в базе, но найдено несколько вариантов замены. Трек автоматически добавлен в список. Экспортируйте список и отправьте разработчику для проверки — после проверки соответствие может попасть в следующее обновление.";
  var actions=document.createElement("div");actions.style.cssText="display:flex;gap:8px;flex-wrap:wrap;margin-top:11px";
  var list=document.createElement("button");list.type="button";list.textContent="Открыть список";list.style.cssText="border:1px solid #777;border-radius:14px;padding:6px 10px;background:transparent;color:#fff;cursor:pointer";list.addEventListener("click",function(){box.remove();acOpenTrackReviewManager()});
  var github=document.createElement("a");github.href="https://github.com/Kochan29k/spotify-anticensor-addons/issues";github.target="_blank";github.rel="noopener noreferrer";github.textContent="GitHub AntiCensor";github.style.cssText="border:1px solid #777;border-radius:14px;padding:6px 10px;color:#fff;text-decoration:none";
  var close=document.createElement("button");close.type="button";close.textContent="Закрыть";close.style.cssText="margin-inline-start:auto;border:0;background:transparent;color:#b3b3b3;cursor:pointer";close.addEventListener("click",function(){box.remove()});
  actions.appendChild(list);actions.appendChild(github);actions.appendChild(close);box.appendChild(heading);box.appendChild(message);box.appendChild(actions);document.body.appendChild(box);
  setTimeout(function(){if(box.isConnected)box.remove()},16000)
}
function acMaybeQueueAmbiguousTrack(){
  try{
    var id=v(),item=Spicetify.Player.data&&Spicetify.Player.data.item;
    if(!id||!item||!Spicetify.Player.isPlaying()||SES||isNoSwap(id)||isKnownNoReplace(id)||swapUrl()||AC_REVIEW_AUTO_SEEN[id])return;
    var lookup=window.__AC_LOOKUP_DIAG&&window.__AC_LOOKUP_DIAG(id,item.name||"",Array.isArray(item.artists)?item.artists.map(function(artist){return artist&&artist.name||artist}):[]);
    if(!lookup||lookup.reason!=="ambiguous-multiple-replacements"||!(lookup.titleAndArtistCandidates>0)||!(lookup.uniqueReplacementUrls>1))return;
    AC_REVIEW_AUTO_SEEN[id]=true;
    acAddCurrentTrackToReviewQueue();
    acShowManualReviewNotice({title:item.name||lookup.title});
  }catch(error){console.warn("[AntiCensor] Automatic manual-review queue failed:",error)}
}
function acTrackReviewManager(){return document.getElementById("ac-track-review-manager")}
function acRenderTrackReviewManager(){
  var root=acTrackReviewManager();if(!root)return;
  var list=root.querySelector("[data-ac-review-list]"),queue=acReadTrackReviewQueue();
  root.querySelector("[data-ac-review-count]").textContent=String(queue.length);
  var outsideCount=document.getElementById("ac-review-count-label");if(outsideCount)outsideCount.textContent=String(queue.length);
  list.textContent="";
  if(!queue.length){var empty=document.createElement("div");empty.textContent="Список пуст. Добавьте текущий трек для диагностики.";empty.style.cssText="padding:18px;color:#b3b3b3;text-align:center";list.appendChild(empty);return}
  queue.forEach(function(item){
    var card=document.createElement("article");card.style.cssText="padding:10px;border-bottom:1px solid #444";
    var row=document.createElement("div");row.style.cssText="display:flex;align-items:center;gap:8px;flex-wrap:wrap";
    var info=document.createElement("div");info.style.cssText="flex:1;min-width:150px";
    var name=document.createElement("div");name.textContent=item.title||"Без названия";name.style.cssText="font-weight:700;overflow-wrap:anywhere";
    var artist=document.createElement("div");artist.textContent=(Array.isArray(item.artists)?item.artists:[]).join(", ")+" · "+(item.spotifyTrackId||"");artist.style.cssText="color:#b3b3b3;font-size:11px;margin-top:3px;overflow-wrap:anywhere";
    info.appendChild(name);info.appendChild(artist);row.appendChild(info);
    var open=document.createElement("a");open.href="spotify:track:"+encodeURIComponent(item.spotifyTrackId||"");open.textContent="Открыть";open.title="Открыть трек в Spotify";open.style.cssText="border:1px solid #777;border-radius:14px;padding:5px 9px;color:#fff;text-decoration:none;white-space:nowrap";
    var toReview=document.createElement("button");toReview.type="button";toReview.textContent="В Track Review";toReview.style.cssText="border:1px solid #777;border-radius:14px;padding:5px 9px;background:transparent;color:#fff;cursor:pointer";
    toReview.addEventListener("click",function(){var api=window.__AC_INTEGRATION_API;if(!api||!api.exportDiagnosticsEntry){Spicetify.showNotification("Модуль обмена недоступен");return}api.exportDiagnosticsEntry(item.spotifyTrackId)});
    var remove=document.createElement("button");remove.type="button";remove.textContent="Удалить";remove.style.cssText="border:1px solid #777;border-radius:14px;padding:5px 9px;background:transparent;color:#fff;cursor:pointer";
    remove.addEventListener("click",function(){var next=acReadTrackReviewQueue().filter(function(entry){return entry.spotifyTrackId!==item.spotifyTrackId});localStorage.setItem(AC_TRACK_REVIEW_KEY,JSON.stringify(next));acRenderTrackReviewManager()});
    row.appendChild(open);row.appendChild(toReview);row.appendChild(remove);card.appendChild(row);
    var more=document.createElement("details");more.style.cssText="margin-top:7px;color:#b3b3b3";
    var summary=document.createElement("summary");summary.textContent="Подробнее";summary.style.cursor="pointer";
    var detail=document.createElement("div");detail.style.cssText="display:grid;gap:8px;padding:9px 0 2px;font-size:11px;line-height:16px";
    var lookup=item.lookup||{},replacement=item.replacement||{},expected=replacement.expectedReplacement||lookup.selectedReplacement||{},observations=Array.isArray(item.observations)?item.observations:[];
    function detailLine(label,value){var line=document.createElement("div");line.style.cssText="display:grid;grid-template-columns:minmax(120px,auto) minmax(0,1fr);gap:8px;align-items:start";var key=document.createElement("span");key.textContent=label+":";key.style.cssText="color:#b3b3b3";var val=document.createElement("span");val.textContent=value||"—";val.style.cssText="color:#fff;overflow-wrap:anywhere";line.appendChild(key);line.appendChild(val);detail.appendChild(line)}
    function copyIdLine(label,value){var line=document.createElement("div");line.style.cssText="display:grid;grid-template-columns:minmax(120px,auto) minmax(0,1fr) auto;gap:8px;align-items:center";var key=document.createElement("strong");key.textContent=label+":";key.style.cssText="color:#fff";var val=document.createElement("code");val.textContent=value||"—";val.style.cssText="color:#b3aaff;font:inherit;font-weight:700;overflow-wrap:anywhere";line.appendChild(key);line.appendChild(val);if(value){var copy=document.createElement("button");copy.type="button";copy.textContent="Копировать";copy.style.cssText="border:1px solid #777;border-radius:12px;padding:3px 8px;background:transparent;color:#fff;font:inherit;font-size:10px;cursor:pointer";copy.addEventListener("click",function(){var done=function(){copy.textContent="Скопировано";setTimeout(function(){copy.textContent="Копировать"},1200)};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(value).then(done).catch(function(){copy.textContent="Ошибка"});else{var input=document.createElement("textarea");input.value=value;input.style.position="fixed";input.style.opacity="0";document.body.appendChild(input);input.select();try{document.execCommand("copy");done()}catch(e){copy.textContent="Ошибка"}input.remove()}});line.appendChild(copy)}detail.appendChild(line)}
    var replacementId=String(expected.yandexTrackId||expected.sourceId||lookup.mappedYandexId||"");
    if(!replacementId){var match=String(replacement.selectedUrl||replacement.resolvedReplacementUrl||"").match(/\/tracks\/(\d+)(?:$|[?#])/);if(match)replacementId=match[1]}
    copyIdLine("ID трека Spotify",item.spotifyTrackId||"");
    copyIdLine("ID трека замены",replacementId);
    detailLine("Первое добавление",item.firstSeenAt||"—");
    detailLine("Последнее наблюдение",item.lastSeenAt||"—");
    detailLine("Причина поиска",lookup.reason||"—");
    detailLine("Выбрано по",replacement.selectedBy||"—");
    detailLine("Ссылка на замену",replacement.selectedUrl||replacement.resolvedReplacementUrl||"—");
    detailLine("Наблюдений",String(observations.length));
    more.appendChild(summary);more.appendChild(detail);card.appendChild(more);list.appendChild(card)
  })
}
function acOpenTrackReviewManager(){
  var old=acTrackReviewManager();if(old){old.remove();return}
  var root=document.createElement("div");root.id="ac-track-review-manager";root.setAttribute("role","dialog");root.setAttribute("aria-label","Список треков для диагностики");
  root.style.cssText="position:fixed;inset:0;z-index:10003;display:flex;align-items:center;justify-content:center;padding:20px;background:#0009;font:12px SpotifyCircular,Arial,sans-serif";
  var panel=document.createElement("div");panel.style.cssText="width:min(620px,100%);max-height:85vh;display:flex;flex-direction:column;padding:16px;background:#282828;color:#fff;border:1px solid #555;border-radius:9px;box-shadow:0 8px 24px #000b";
  var head=document.createElement("div");head.style.cssText="display:flex;align-items:center;gap:8px;margin-bottom:12px";
  var title=document.createElement("strong");title.textContent="Треки для диагностики";title.style.cssText="font-size:15px;flex:1";
  var count=document.createElement("span");count.setAttribute("data-ac-review-count","");count.style.cssText="color:#b3b3b3";
  var close=document.createElement("button");close.type="button";close.textContent="×";close.setAttribute("aria-label","Закрыть");close.style.cssText="border:0;background:transparent;color:#b3b3b3;font-size:22px;cursor:pointer";close.addEventListener("click",function(){root.remove()});
  head.appendChild(title);head.appendChild(count);head.appendChild(close);panel.appendChild(head);
  var actions=document.createElement("div");actions.style.cssText="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px";
  var add=document.createElement("button");add.type="button";add.textContent="Добавить текущий трек";add.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;cursor:pointer";
  add.addEventListener("click",function(){try{acAddCurrentTrackToReviewQueue();Spicetify.showNotification("Трек добавлен в список диагностики")}catch(error){Spicetify.showNotification("Не удалось добавить трек: "+String(error&&error.message||error))}});
  var clear=document.createElement("button");clear.type="button";clear.textContent="Очистить список";clear.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;cursor:pointer";
  clear.addEventListener("click",function(){var queue=acReadTrackReviewQueue();if(!queue.length)return;if(!confirm("Удалить все "+queue.length+" треков из списка диагностики?"))return;localStorage.removeItem(AC_TRACK_REVIEW_KEY);acRenderTrackReviewManager();Spicetify.showNotification("Список диагностики очищен")});
  actions.appendChild(add);actions.appendChild(clear);panel.appendChild(actions);
  var list=document.createElement("div");list.setAttribute("data-ac-review-list","");list.style.cssText="min-height:70px;overflow:auto;border:1px solid #444;border-radius:6px";
  panel.appendChild(list);root.appendChild(panel);root.addEventListener("click",function(event){if(event.target===root)root.remove()});document.body.appendChild(root);acRenderTrackReviewManager()
}
function acDownload(name,value){var blob=new Blob([JSON.stringify(value,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(function(){URL.revokeObjectURL(url)},1000)}
function acImportFile(title,accept,done){var input=document.createElement("input");input.type="file";input.accept=accept;input.addEventListener("change",function(){var file=input.files&&input.files[0];if(!file)return;var reader=new FileReader();reader.onload=function(){try{done(JSON.parse(reader.result))}catch(e){Spicetify.showNotification(title+": "+(e.message||e))}};reader.readAsText(file)});input.click()}
function acTrackSettings(){var rms={};try{rms=JSON.parse(localStorage.getItem(RMS_KEY)||"{}")||{}}catch(e){};return{exclusions:noSwapTracks().values?Array.from(noSwapTracks()):[],rms:rms}}
function acImportTrackSettings(data){if(!data||typeof data!=="object"||!Array.isArray(data.exclusions)||!data.exclusions.every(function(id){return typeof id==="string"}))throw new Error("Неверный файл исключений");var rms=data.rms||{};if(!rms||typeof rms!=="object"||Array.isArray(rms))throw new Error("Неверный файл настроек RMS");localStorage.setItem(NO_SWAP_KEY,JSON.stringify(data.exclusions));localStorage.setItem(RMS_KEY,JSON.stringify(rms));paintTrackToggle();rmsApply();Spicetify.showNotification("Исключения и настройки треков импортированы")}
function toggleAcSettings(){
  var old=acSettingsPopup();if(old){old.remove();return}
  var p=document.createElement("section");p.id="ac-settings-popup";p.setAttribute("role","dialog");p.setAttribute("aria-label","Настройки AntiCensor");
  p.style.cssText="position:fixed;z-index:10001;right:24px;bottom:88px;width:min(460px,calc(100vw - 32px));min-width:min(320px,calc(100vw - 32px));max-width:90vw;max-height:90vh;resize:both;overflow:hidden;display:flex;flex-direction:column;padding:16px;background:rgba(40,40,40,"+(acPrefs().opacity/100)+");color:#fff;border:1px solid #555;border-radius:8px;box-shadow:0 8px 24px #000b;font:12px SpotifyCircular,Arial,sans-serif;box-sizing:border-box";
  var head=document.createElement("div");head.style.cssText="display:flex;align-items:center;justify-content:space-between;flex:none;margin-bottom:12px;cursor:move;touch-action:none";
  var title=document.createElement("strong");title.textContent="Настройки AntiCensor";title.style.fontSize="14px";
  var close=document.createElement("button");close.type="button";close.textContent="×";close.setAttribute("aria-label","Закрыть");close.style.cssText="border:0;background:transparent;color:#b3b3b3;font-size:22px;cursor:pointer";close.addEventListener("click",function(){p.remove()});
  head.appendChild(title);head.appendChild(close);p.appendChild(head);
  head.addEventListener("pointerdown",function(event){if(close.contains(event.target)||event.button!==0)return;var rect=p.getBoundingClientRect(),startX=event.clientX,startY=event.clientY;head.setPointerCapture(event.pointerId);p.style.left=rect.left+"px";p.style.top=rect.top+"px";p.style.right="auto";p.style.bottom="auto";function move(e){p.style.left=Math.max(0,Math.min(window.innerWidth-p.offsetWidth,rect.left+e.clientX-startX))+"px";p.style.top=Math.max(0,Math.min(window.innerHeight-p.offsetHeight,rect.top+e.clientY-startY))+"px"}function stop(){head.removeEventListener("pointermove",move);head.removeEventListener("pointerup",stop);head.removeEventListener("pointercancel",stop)}head.addEventListener("pointermove",move);head.addEventListener("pointerup",stop);head.addEventListener("pointercancel",stop)});
   var section=document.createElement("div");section.style.cssText="padding:10px 18px 10px 0;border-top:1px solid #444;flex:1 1 auto;max-height:calc(90vh - 90px);overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;min-width:0";
  var prefs=acPrefs();
   var contentTarget=section;
   function subhead(text){contentTarget=section;var el=document.createElement("div");el.textContent=text;el.style.cssText="font-size:15px;font-weight:700;margin:14px 0 8px";section.appendChild(el)}
   function category(text){var box=document.createElement("details");box.open=true;box.style.cssText="margin:4px 0 8px;border-bottom:1px solid #444;padding-bottom:7px";var summary=document.createElement("summary");summary.textContent=text;summary.style.cssText="font-size:15px;font-weight:700;cursor:pointer;padding:7px 0;list-style-position:inside";var body=document.createElement("div");body.style.cssText="padding:2px 4px 4px";box.appendChild(summary);box.appendChild(body);section.appendChild(box);contentTarget=body}
   function row(text,control){var r0=document.createElement("label");r0.style.cssText="display:flex;align-items:center;justify-content:space-between;gap:10px;margin:8px 0;color:#ddd";var span=document.createElement("span");span.textContent=text;r0.appendChild(span);r0.appendChild(control);contentTarget.appendChild(r0)}
  function checkbox(key,labelText){var input=document.createElement("input");input.type="checkbox";input.checked=!!prefs[key];input.addEventListener("change",function(){var change={};change[key]=input.checked;acSavePrefs(change)});row(labelText,input)}
    var controls=document.createElement("div");controls.style.cssText="display:flex;flex-direction:column;gap:10px;margin:2px 0 14px";
    function legend(code,id,description,handler){var item=document.createElement("div");item.style.cssText="display:flex;flex-direction:column;gap:5px";var badge=document.createElement("button");badge.type="button";badge.id=id;badge.textContent=code;badge.style.cssText="display:inline-flex;align-self:flex-start;align-items:center;justify-content:center;min-width:48px;height:28px;padding:0 10px;border:1px solid #777;border-radius:5px;background:transparent;color:#fff;font:inherit;font-weight:700;box-sizing:border-box;cursor:pointer";badge.addEventListener("click",handler);var note=document.createElement("span");note.textContent=description;note.style.cssText="color:#b3b3b3;line-height:16px";item.appendChild(badge);item.appendChild(note);controls.appendChild(item)}
    legend("Ex","ac-settings-ex","Не заменять текущий трек на нецензурную версию.",function(){var id=v();if(id)setNoSwap(id,!isNoSwap(id));paintSettingsActions()});
    legend("EXPLT","ac-settings-explt","Переключает версию трека с цензурной на нецензурную.",function(){toggleSwap();paintSettingsActions()});
    section.appendChild(controls);
    category("Нормализация громкости (RMS)");
    var rmsGlobalRow=document.createElement("div");rmsGlobalRow.style.cssText="display:flex;align-items:center;gap:10px;margin:10px 0";
    var rmsGlobalLabel=document.createElement("span");rmsGlobalLabel.textContent="Общая для замен";rmsGlobalLabel.style.cssText="width:145px;flex:none;color:#ddd";
    var rmsGlobalInput=document.createElement("input");rmsGlobalInput.type="range";rmsGlobalInput.setAttribute("data-rms-global","");rmsGlobalInput.min="-12";rmsGlobalInput.max="12";rmsGlobalInput.step="0.1";rmsGlobalInput.style.cssText="flex:1;min-width:70px;accent-color:#1ed760";
    var rmsGlobalValue=document.createElement("span");rmsGlobalValue.setAttribute("data-rms-global-value","");rmsGlobalValue.style.cssText="width:54px;text-align:right;font-variant-numeric:tabular-nums";
    rmsGlobalRow.appendChild(rmsGlobalLabel);rmsGlobalRow.appendChild(rmsGlobalInput);rmsGlobalRow.appendChild(rmsGlobalValue);contentTarget.appendChild(rmsGlobalRow);
    var rmsTrackRow=document.createElement("div");rmsTrackRow.setAttribute("data-rms-track-row","");rmsTrackRow.style.cssText="display:flex;align-items:center;gap:10px;margin:10px 0";
    var rmsTrackLabel=document.createElement("span");rmsTrackLabel.textContent="Текущий трек";rmsTrackLabel.style.cssText="width:145px;flex:none;color:#ddd";
    var rmsTrackInput=document.createElement("input");rmsTrackInput.type="range";rmsTrackInput.setAttribute("data-rms-track","");rmsTrackInput.min="-12";rmsTrackInput.max="12";rmsTrackInput.step="0.1";rmsTrackInput.style.cssText="flex:1;min-width:70px;accent-color:#1ed760";
    var rmsTrackValue=document.createElement("span");rmsTrackValue.setAttribute("data-rms-track-value","");rmsTrackValue.style.cssText="width:54px;text-align:right;font-variant-numeric:tabular-nums";
    rmsTrackRow.appendChild(rmsTrackLabel);rmsTrackRow.appendChild(rmsTrackInput);rmsTrackRow.appendChild(rmsTrackValue);contentTarget.appendChild(rmsTrackRow);
    var rmsNote=document.createElement("div");rmsNote.textContent="0 dB — без изменения. Диапазон: −12…+12 dB.";rmsNote.style.cssText="color:#b3b3b3;line-height:16px;margin-bottom:12px";contentTarget.appendChild(rmsNote);
    rmsGlobalInput.addEventListener("input",function(){rmsSave(rmsGlobalInput.value,v(),rmsTrack(v()));rmsApply()});
    rmsTrackInput.addEventListener("input",function(){rmsSave(rmsGlobal(),v(),rmsTrackInput.value);rmsApply()});
    rmsPaintValues();
   category("Интерфейс при замене");
   checkbox("colorEnabled","Подсвечивать интерфейс при замене");
   checkbox("buttonBackground","Цветная подложка кнопок Ex и EXPLT");
   var color=document.createElement("input");color.type="color";color.value=prefs.color;color.addEventListener("input",function(){acSavePrefs({color:color.value})});row("Цвет подсветки",color);
   var opacity=document.createElement("input");opacity.type="range";opacity.min="25";opacity.max="100";opacity.step="1";opacity.value=String(prefs.opacity);opacity.style.width="140px";var opacityValue=document.createElement("span");opacityValue.textContent=prefs.opacity+"%";opacity.addEventListener("input",function(){var n=Number(opacity.value);opacityValue.textContent=n+"%";acSavePrefs({opacity:n})});var opacityControls=document.createElement("span");opacityControls.style.cssText="display:inline-flex;align-items:center;gap:8px";opacityControls.appendChild(opacity);opacityControls.appendChild(opacityValue);row("Прозрачность окна",opacityControls);
   category("Отображение кнопок");
  checkbox("showEx","Исключение трека — Ex");
   checkbox("showEXPLT","Переключатель замены — EXPLT");
   checkbox("showRMS","Кнопка нормализации громкости — RMS");
   checkbox("showReviewQuick","Иконка добавления в ручную проверку");
  checkbox("showBadgeOutline","Обводка Explicit у треков с заменой");
  checkbox("showFakeE","Показывать отдельную E у треков без Explicit");
   category("Какие элементы подсвечивать");
  checkbox("highlightEx","Кнопка Ex");
  checkbox("highlightEXPLT","Кнопка EXPLT");
  checkbox("highlightVolume","Ползунок и громкость замены");
  checkbox("highlightProgress","Полосы прогресса");
  checkbox("highlightIcons","Иконки управления (лайк, очередь, текст)");
  checkbox("highlightTrackRows","Трек в списках и библиотеке");
  checkbox("highlightBadgeOutline","Цвет обводки Explicit");
  checkbox("highlightFakeE","Цвет отдельной E и EXPLT-метки");
  subhead("Обновление баз");
  var behavior=document.createElement("select");behavior.style.cssText="background:#3e3e3e;color:#fff;border:1px solid #777;border-radius:4px;padding:5px";[["ask","Спрашивать перед обновлением"],["auto","Обновлять автоматически"]].forEach(function(item){var option=document.createElement("option");option.value=item[0];option.textContent=item[1];behavior.appendChild(option)});behavior.value=window.__AC_INDEX_UPDATER&&window.__AC_INDEX_UPDATER.getBehavior?window.__AC_INDEX_UPDATER.getBehavior():"ask";behavior.addEventListener("change",function(){var updater=window.__AC_INDEX_UPDATER;if(updater&&updater.setBehavior){updater.setBehavior(behavior.value);Spicetify.showNotification(behavior.value==="auto"?"Автообновление включено":"Подтверждение обновлений включено")}});row("Поведение обновлений",behavior);
  subhead("Резервная копия баз");
  var dbButtons=document.createElement("div");dbButtons.style.cssText="display:flex;gap:8px;flex-wrap:wrap";
  function actionButton(text,fn){var b=document.createElement("button");b.type="button";b.textContent=text;b.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";b.addEventListener("click",fn);dbButtons.appendChild(b)}
  actionButton("Скачать копию",function(){var updater=window.__AC_INDEX_UPDATER;if(!updater){Spicetify.showNotification("Модуль баз недоступен");return}acDownload("anticensor-databases.json",{format:"anticensor-databases",version:1,exportedAt:new Date().toISOString(),snapshot:updater.exportSnapshot()})});
  actionButton("Восстановить копию",function(){acImportFile("Восстановить копию","application/json,.json",function(data){if(!data||data.format!=="anticensor-databases"||!data.snapshot)throw new Error("Файл не является резервной копией баз AntiCensor");if(!confirm("Восстановить копию? Текущая база будет заменена целиком, изменения не публикуются в Git."))return;window.__AC_INDEX_UPDATER.importSnapshot(data.snapshot);paintAcSettings(values);Spicetify.showNotification("Резервная копия восстановлена")})});
  section.appendChild(dbButtons);
  var dbNote=document.createElement("div");dbNote.textContent="Копия заменяет текущую базу целиком. Для проверки соответствий используйте «Обмен с Track Review».";dbNote.style.cssText="margin-top:8px;color:#b3b3b3;font-size:11px;line-height:15px";section.appendChild(dbNote);
  subhead("Исключения и настройки треков");
  var trackButtons=document.createElement("div");trackButtons.style.cssText="display:flex;gap:8px;flex-wrap:wrap";
  function trackButton(text,fn){var b=document.createElement("button");b.type="button";b.textContent=text;b.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";b.addEventListener("click",fn);trackButtons.appendChild(b)}
  trackButton("Экспорт настроек",function(){acDownload("anticensor-track-settings.json",{format:"anticensor-track-settings",version:1,exportedAt:new Date().toISOString(),settings:acTrackSettings()})});
  trackButton("Импорт настроек",function(){acImportFile("Импорт настроек","application/json,.json",function(data){if(!data||data.format!=="anticensor-track-settings")throw new Error("Файл не является экспортом настроек AntiCensor");acImportTrackSettings(data.settings)})});
  section.appendChild(trackButtons);
  var label=document.createElement("div");label.textContent="Диагностика";label.style.cssText="font-weight:700;margin-bottom:8px";section.appendChild(label);
  var rows=document.createElement("div");rows.style.cssText="display:grid;grid-template-columns:1fr auto;gap:6px;color:#b3b3b3";
  var values={};
  [["Треков в базе","tracks"],["Ручных соответствий","matches"],["Сборка","build"],["Обновление","check"],["Последняя проверка","checkedAt"]].forEach(function(item){
    var k=document.createElement("span"),v0=document.createElement("span");k.textContent=item[0];v0.textContent="—";v0.style.cssText="color:#fff;text-align:right;max-width:190px;overflow-wrap:anywhere";rows.appendChild(k);rows.appendChild(v0);values[item[1]]=v0;
  });
  section.appendChild(rows);
  var actions=document.createElement("div");actions.style.cssText="display:flex;gap:8px;margin-top:12px";
  var check=document.createElement("button");check.type="button";check.textContent="Проверить базы сейчас";check.style.cssText="flex:1;border:0;border-radius:16px;padding:8px;background:#1ed760;color:#000;font:inherit;font-weight:700;cursor:pointer";
  check.addEventListener("click",function(){var updater=window.__AC_INDEX_UPDATER;if(!updater||!updater.check){values.check.textContent="Модуль проверки недоступен";return}check.disabled=true;check.textContent="Проверяю…";updater.check().then(function(){paintAcSettings(values)}).finally(function(){check.disabled=false;check.textContent="Проверить базы сейчас"})});
  var copy=document.createElement("button");copy.type="button";copy.textContent="Скопировать";copy.title="Скопировать диагностические сведения";copy.style.cssText="border:1px solid #777;border-radius:16px;padding:8px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
  copy.addEventListener("click",function(){var d=acSettingsStatus(),text="AntiCensor\nТреков: "+d.tracks+"\nРучных соответствий: "+d.matches+"\nСборка: "+d.build+"\nПроверка: "+d.check+"\nПоследняя проверка: "+d.checkedAt;var done=function(){copy.textContent="Скопировано"};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(text).then(done).catch(function(){copy.textContent="Не удалось скопировать"});else{var ta=document.createElement("textarea");ta.value=text;document.body.appendChild(ta);ta.select();try{document.execCommand("copy");done()}catch(e){copy.textContent="Не удалось скопировать"}ta.remove()}});
  var logs=document.createElement("button");logs.type="button";logs.textContent="Логи трека";logs.title="Скачать подробный отчёт по текущему треку, выбранной замене и активному аудиофайлу.";logs.style.cssText="border:1px solid #777;border-radius:16px;padding:8px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
  logs.addEventListener("click",function(){try{var report=acCollectDiagnosticReport();if(!report.currentTrack){Spicetify.showNotification("Сейчас не удалось определить играющий трек");return}acDownload("anticensor-track-log-"+new Date().toISOString().replace(/[:.]/g,"-")+".json",report);logs.textContent="Лог скачан";Spicetify.showNotification("Лог текущего трека скачан. Отправьте JSON-файл для проверки.")}catch(error){logs.textContent="Ошибка сбора";console.error("[AntiCensor] Track diagnostic report failed:",error);Spicetify.showNotification("Не удалось собрать лог: "+String(error&&error.message||error))}});
  actions.appendChild(check);actions.appendChild(copy);actions.appendChild(logs);
  var privacy=document.createElement("div");privacy.textContent="Лог содержит данные текущего трека, вариантов замены и URL активного аудио.";privacy.style.cssText="margin-top:8px;color:#b3b3b3;font-size:11px;line-height:15px";section.appendChild(privacy);
  subhead("Треки для диагностики");
  var reviewActions=document.createElement("div");reviewActions.style.cssText="display:flex;align-items:center;gap:8px;flex-wrap:wrap";
   var reviewCount=document.createElement("span");reviewCount.id="ac-review-count-label";reviewCount.textContent=String(acReadTrackReviewQueue().length);reviewCount.style.cssText="color:#b3b3b3;margin-inline-start:auto";
   var addReview=document.createElement("button");addReview.type="button";addReview.textContent="Добавить текущий трек";addReview.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
   addReview.addEventListener("click",function(){try{reviewCount.textContent=String(acAddCurrentTrackToReviewQueue());Spicetify.showNotification("Трек добавлен в список диагностики")}catch(error){Spicetify.showNotification("Не удалось добавить трек: "+String(error&&error.message||error))}});
   var manageReview=document.createElement("button");manageReview.type="button";manageReview.textContent="Открыть список";manageReview.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";manageReview.addEventListener("click",acOpenTrackReviewManager);
   var exportTR=document.createElement("button");exportTR.type="button";exportTR.textContent="Экспорт в Track Review";exportTR.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
   exportTR.addEventListener("click",function(){var api=window.__AC_INTEGRATION_API;if(!api||!api.exportDiagnosticsQueue){Spicetify.showNotification("Модуль обмена недоступен");return}api.exportDiagnosticsQueue()});
   var exportReview=document.createElement("button");exportReview.type="button";exportReview.textContent="Экспорт для багрепорта";exportReview.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
   exportReview.addEventListener("click",function(){var queue=acReadTrackReviewQueue();acDownload("anticensor-track-review-queue.json",{format:"anticensor-track-review-queue",version:1,exportedAt:new Date().toISOString(),entries:queue});Spicetify.showNotification("Диагностический список экспортирован")});
   var importReview=document.createElement("button");importReview.type="button";importReview.textContent="Импорт диагностики";importReview.style.cssText="border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
   importReview.addEventListener("click",function(){var api=window.__AC_INTEGRATION_API;if(!api||!api.importDiagnostics){Spicetify.showNotification("Модуль обмена недоступен");return}acImportFile("Импорт диагностики","application/json,.json",function(data){api.importDiagnostics(data);reviewCount.textContent=String(acReadTrackReviewQueue().length)})});
   reviewActions.appendChild(addReview);reviewActions.appendChild(manageReview);reviewActions.appendChild(exportTR);reviewActions.appendChild(exportReview);reviewActions.appendChild(importReview);reviewActions.appendChild(reviewCount);section.appendChild(reviewActions);
   var diagNote=document.createElement("div");diagNote.textContent="«В Track Review» преобразует диагностические записи в очередь проверки. Для отчёта об ошибке используйте экспорт для багрепорта.";diagNote.style.cssText="margin-top:8px;color:#b3b3b3;font-size:11px;line-height:15px";section.appendChild(diagNote);
   section.appendChild(actions);p.appendChild(section);document.body.appendChild(p);paintAcSettings(values);paintSettingsActions();
}
function paintAcSettings(values){var d=acSettingsStatus();Object.keys(values).forEach(function(k){values[k].textContent=d[k]})}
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
   b.addEventListener("click",function(e){e.preventDefault();e.stopPropagation();if(swapUrl())toggleSwap()});
   var play=document.querySelector('[data-testid="control-button-playpause"]');
   var host=(play&&play.parentElement)||sh.parentElement;
   var rms=makeRms();if(rms)host.insertBefore(rms,play||sh);host.insertBefore(b,play?play.nextSibling:sh);
   SWAP=b;return b;
}
function paintSwap(){
  paintSettingsActions();
  var prefs=acPrefs(),play=document.querySelector('[data-testid="control-button-playpause"]'),rms=makeRms();
  if(rms&&play&&play.parentElement&&rms.parentElement!==play.parentElement)play.parentElement.insertBefore(rms,play);
  if(!prefs.showEXPLT){if(SWAP){SWAP.remove();SWAP=null}return}
  var b=SWAP&&SWAP.isConnected?SWAP:makeSwap();
  if(!b)return;
   var available=!!(v()&&swapUrl()),on=!!SES;
   b.disabled=!available;b.dataset.available=available?"1":"0";
   b.dataset.on=on?"1":"0";
   b.style.color=!available?"#777":on?acColorFor("highlightEXPLT"):"#fff";
   b.style.borderColor=!available?"#555":on?acColorFor("highlightEXPLT"):"#fff";
   b.style.backgroundColor=available&&on?acTint("highlightEXPLT",.18):"transparent";
   b.style.cursor=available?"pointer":"not-allowed";
   b.style.opacity=available?"1":"0.65";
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
    try{a.pause();var blob=a.dataset.acBlobUrl;if(blob)URL.revokeObjectURL(blob);a.src="";a.remove()}catch(e){}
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
  acMaybeQueueAmbiguousTrack();
  if(SES&&isMuted()!==true&&Date.now()-LMUT>600)setNative(true);
  if(Date.now()-CTXAT>1800){CTXAT=Date.now();markContext()}
  if(SES&&(!S||!S.isConnected)&&document.querySelector('[data-testid="volume-bar"]'))_r(3);
 },500);
(function(){acApplyPrefs()})();
(function(){
  var s=document.getElementById("ac-red-vol");
  if(s)return;
  s=document.createElement("style"),s.id="ac-red-vol";
   s.textContent='[data-testid="volume-bar"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"]{color:#e91429!important;opacity:1!important}[data-testid="volume-bar"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"] svg{fill:#e91429!important}body.anticensor-replaced .x-progressBar-fillColor{background-color:#e91429!important}body.anticensor-replaced .x-progressBar-progressFillColor{background-color:color-mix(in srgb,var(--ac-replacement-color,#e91429) 35%,transparent)!important}body.anticensor-replaced .progress-bar__slider{background-color:#e91429!important}body.anticensor-replaced .encore-bright-accent-set{background-color:#e91429!important;color:#fff!important}body.anticensor-replaced .encore-bright-accent-set svg{fill:currentColor!important}#ac-swap{-webkit-appearance:none;appearance:none;background:transparent;border:1.5px solid #1ed760;border-radius:4px;color:#1ed760;font-size:10px;font-weight:700;line-height:32px;font-family:inherit;height:32px;min-width:44px;padding:0 6px;margin:0;cursor:pointer;letter-spacing:.4px;display:inline-flex;align-items:center;justify-content:center;flex:none;box-shadow:none}#ac-swap[data-on="1"]{border-color:var(--ac-highlight-explt-color,#e91429);color:var(--ac-highlight-explt-color,#e91429)}#ac-swap:hover{filter:brightness(1.2)}body.anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActive,body.anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActive{color:#e91429!important}body.anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActiveDot:after,body.anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActiveDot:after{background-color:#e91429!important}body.anticensor-replaced button.encore-internal-color-text-bright-accent{color:#e91429!important}body.anticensor-replaced button.encore-internal-color-text-bright-accent svg{fill:#e91429!important}body.anticensor-replaced [data-testid="add-button"],body.anticensor-replaced [data-testid="add-button"] *{color:#e91429!important}body.anticensor-replaced [data-testid="add-button"] svg,body.anticensor-replaced [data-testid="add-button"] path{fill:#e91429!important}body.anticensor-replaced img[src*="equaliser"]{filter:brightness(0) saturate(100%) invert(16%) sepia(95%) saturate(4000%) hue-rotate(347deg) brightness(94%) contrast(96%)!important}body.anticensor-replaced .main-trackList-trackListRow:has(img[src*="equaliser"]) .main-trackList-rowMainContentTitle{color:#e91429!important}body.anticensor-replaced [role="row"]:has(img[src*="equaliser"]) [class*="legacy-list-row-title"]{color:#e91429!important}body.anticensor-replaced .ac-q-current [class*="legacy-list-row-title"],body.anticensor-replaced .ac-q-current [data-encore-id="listRowTitle"]{color:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem svg[style*="--text-bright-accent"]{fill:#e91429!important;--encore-icon-fill:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem:has([class*="dnLJySP7"]) svg{fill:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [class*="legacy-list-row-title"],body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [data-encore-id="listRowTitle"]{color:#e91429!important}body.anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active svg{fill:#e91429!important;--encore-icon-fill:#e91429!important}body.anticensor-replaced [role="tab"][aria-selected="true"],body.anticensor-replaced [class*="tab-item"][aria-selected="true"]{color:#e91429!important}body.anticensor-replaced [role="tab"][aria-selected="true"]:before,body.anticensor-replaced [class*="tab-item"][aria-selected="true"]:before{background-color:#e91429!important}';
  var extra=document.createElement("style");extra.id="ac-highlight-options";extra.textContent='body.ac-color-enabled[data-ac-highlightProgress="0"].anticensor-replaced .x-progressBar-fillColor,body.ac-color-enabled[data-ac-highlightProgress="0"].anticensor-replaced .x-progressBar-progressFillColor,body.ac-color-enabled[data-ac-highlightProgress="0"].anticensor-replaced .progress-bar__slider{background-color:revert!important}body.ac-color-enabled[data-ac-highlightVolume="0"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"],body.ac-color-enabled[data-ac-highlightVolume="0"].anticensor-replaced [data-testid="volume-bar-toggle-mute-button"] svg{color:revert!important;fill:revert!important}body.ac-color-enabled[data-ac-highlightEXPLT="0"] #ac-swap[data-on="1"]{border-color:#b3b3b3!important;color:#b3b3b3!important}body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActive,body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActive,body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced button.encore-internal-color-text-bright-accent,body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="add-button"],body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="add-button"] *{color:revert!important;fill:revert!important}body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="lyrics-button"].main-genericButton-buttonActiveDot:after,body.ac-color-enabled[data-ac-highlightIcons="0"].anticensor-replaced [data-testid="control-button-queue"].main-genericButton-buttonActiveDot:after{background-color:revert!important}body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced img[src*="equaliser"]{filter:revert!important}body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .main-trackList-trackListRow:has(img[src*="equaliser"]) .main-trackList-rowMainContentTitle,body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced [role="row"]:has(img[src*="equaliser"]) [class*="legacy-list-row-title"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .ac-q-current [class*="legacy-list-row-title"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .ac-q-current [data-encore-id="listRowTitle"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [class*="legacy-list-row-title"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active [data-encore-id="listRowTitle"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced [role="tab"][aria-selected="true"],body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced [class*="tab-item"][aria-selected="true"]{color:revert!important}body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced .main-yourLibraryX-listItem.ac-ctx-active svg{fill:revert!important;--encore-icon-fill:revert!important}body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced [role="tab"][aria-selected="true"]:before,body.ac-color-enabled[data-ac-highlightTrackRows="0"].anticensor-replaced [class*="tab-item"][aria-selected="true"]:before{background-color:revert!important}';document.head.appendChild(extra);
   document.head.appendChild(s);
   var equaliserStyle=document.getElementById("ac-equaliser-color");if(!equaliserStyle){equaliserStyle=document.createElement("style");equaliserStyle.id="ac-equaliser-color";equaliserStyle.textContent='body.anticensor-replaced img[src*="equaliser"]{filter:var(--ac-equaliser-filter,grayscale(1))!important}';document.head.appendChild(equaliserStyle)}
})();
window.__AC_M=function(){return{m:isMuted(),u:USER_MUTED,o:OBS,lm:Date.now()-LMUT,ses:!!SES,man:SES?!!SES.userMuted:null,was:SES?!!SES.userMuted:null,rv:r?r.muted:null,sld:!!S,tgt:nativeTarget()}};
'@
$life = $life.Replace('#e91429', 'var(--ac-replacement-color,#e91429)').Replace('body.anticensor-replaced ', 'body.anticensor-replaced.ac-color-enabled ').Replace('color:var(--ac-replacement-color,#e91429);font-size:14px', 'font-size:14px').Replace('rhost.appendChild(rlabel)}rlabel.textContent', 'rhost.appendChild(rlabel)}rlabel.style.color=acColorFor("highlightVolume");rlabel.textContent')
$js = Rep $js 'var s=null,m=null;' ('var s=null,m=null;' + $life)

# g() теперь полный release
$js = Rep $js 'function g(){r&&(r.pause(),r.src="",r.remove(),r=null,d=!1,c=null,J())}' 'function g(){release()}'
$js = Rep $js 'var d=!1,c=null,r=null,u=1;' 'var d=!1,c=null,r=null,u=(function(){try{var v=Spicetify.Player.getVolume();if(v>0)return v}catch(e){}var saved=localStorage.getItem("ac_vol_base"),parsed=saved===null?NaN:parseFloat(saved);return isFinite(parsed)&&parsed>=0&&parsed<=1?parsed:.5})();'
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
$js = Rep $js 'function x(e){g(),u=Spicetify.Player.getVolume(),_(),' 'function x(e){var g0,nativeVol=0;try{nativeVol=Spicetify.Player.getVolume()}catch(err){}if(nativeVol>0)u=nativeVol;g(),g0=GEN,VGEN++,SES={userMuted:!!USER_MUTED,manual:!1,base:u},SES.lastVol=SES.base,u=SES.base,_r(8),document.body.classList.add("anticensor-replaced"),'

# переиспользовать предзагруз только если он ещё в документе
$js = Rep $js 's&&m===e?(r=s,s=null,m=null)' 's&&m===e&&s.isConnected?(r=s,s=null,m=null)'

# пометить замену и заглушить оригинал до play()
$js = Rep $js 'r.src=e,r.style.display="none",document.body.appendChild(r)' 'r.src=e,r.style.display="none",r.setAttribute("data-ac-replacement","1"),document.body.appendChild(r)'
$js = Rep $js 'r.volume=u,d=!0;' 'acInstallAudioMimeFallback(r,e,g0),setRepAudioVolume(u),r.muted=!!USER_MUTED,d=!0,enforce(GEN,8);repPaint(SES.userMuted?0:u);'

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
$js = Rep $js 'function V(e){return function(){c?.(),setTimeout(()=>{let n=v();if(!n)return;let i=E(n,e)||(w().has(n)?null:FI());if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}H(e)},300)}}' 'function V(e){return function(){g(),ST&&(clearTimeout(ST),ST=0);var g0=GEN;ST=setTimeout(function(){if(g0!==GEN)return;let n=v();if(!n)return;let i=(isNoSwap(n)||isKnownNoReplace(n))?null:(E(n,e)||(w().has(n)?null:FI()));if(s&&m!==i){s.src="";s.remove();s=null;m=null}if(i)try{x(i),Spicetify.showNotification(l.replaced)}catch(o){console.error("[AntiCensor] replaceAudio error:",o)}else g();H(e)},300)}}'
$js = [regex]::Replace($js, 'function B\(e\)\{.*?\}(?=async function U\(\))', 'function B(e){new Spicetify.ContextMenu.Item("\u041d\u0435 \u0437\u0430\u043c\u0435\u043d\u044f\u0442\u044c \u043d\u0430 \u043d\u0435\u0446\u0435\u043d\u0437\u0443\u0440\u043d\u0443\u044e \u0432\u0435\u0440\u0441\u0438\u044e",([t])=>{let id=f(t);if(id)setNoSwap(id,true)},([t])=>{let id=f(t);return !!id&&!isNoSwap(id)}).register();new Spicetify.ContextMenu.Item("\u0420\u0430\u0437\u0440\u0435\u0448\u0438\u0442\u044c \u0430\u0432\u0442\u043e\u043c\u0430\u0442\u0438\u0447\u0435\u0441\u043a\u0443\u044e \u0437\u0430\u043c\u0435\u043d\u0443",([t])=>{let id=f(t);if(id)setNoSwap(id,false)},([t])=>{let id=f(t);return !!id&&isNoSwap(id)}).register();new Spicetify.ContextMenu.Item(l.menuReplace,([t])=>{let n=f(t);if(!n)return;let i=M(n,e)||FI(),o=prompt(l.promptLabel,i??"");if(o===null)return;let a=o.trim();a===""?(R(n),Spicetify.showNotification(l.removed)):(O(n,a),Spicetify.showNotification(l.saved),v()===n&&!isNoSwap(n)&&!isKnownNoReplace(n)&&x(a))},([t])=>t.startsWith("spotify:track:")).register(),new Spicetify.ContextMenu.Item(l.menuRemove,([t])=>{let n=f(t);n&&(R(n),v()===n&&(c?.(),Spicetify.Player.seek(Spicetify.Player.getProgress())),Spicetify.showNotification(l.disabled))},([t])=>{let n=f(t);return n!==null&&E(n,e)!==void 0}).register()}')
# кратко объясняем красную иконку в уведомлении
$js = Rep $js 'Spicetify.showNotification(l.replaced)' 'Spicetify.showNotification(l.replaced+", \u0438\u043d\u0442\u0435\u0440\u0444\u0435\u0439\u0441 \u043f\u043e\u0434\u0441\u0432\u0435\u0447\u0438\u0432\u0430\u0435\u0442\u0441\u044f \u0442\u043e\u043b\u044c\u043a\u043e \u043f\u0440\u0438 \u0432\u043e\u0441\u043f\u0440\u043e\u0438\u0437\u0432\u0435\u0434\u0435\u043d\u0438\u0438 \u0442\u0440\u0435\u043a\u043e\u0432 \u0441 \u0437\u0430\u043c\u0435\u043d\u043e\u0439")'

# предзагруз помечаем отдельно
$js = Rep $js 's.style.display="none",document.body.appendChild(s)' 's.style.display="none",s.setAttribute("data-ac-preload","1"),document.body.appendChild(s)'

# если старый аддон успел загрузиться раньше — снять его шкалу и висящий mute
$js = Rep $js 'let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)' 'document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();let t=V(e);Spicetify.Player.addEventListener("songchange",t),t(),B(e)'
$js = Rep $js 'document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();' 'window.__AC_DB=e;document.getElementById("ac-vol")&&document.getElementById("ac-vol").remove();'

# контроль сборки
foreach ($need in 'function release(){', 'function nativeTarget(){', 'function enforce(', 'function paintRepIcon(){', 'function repSet(', 'function paintSwap(', 'function volTo(', '#ac-swap', 'restoreRepIcon()', 'x-progressBar-fillColor', 'anticensor-replaced', 'userMuted:!!USER_MUTED', 'r.muted=!!USER_MUTED', 'data-ac-replacement', 'window.__AC_UI=1', 'setRepAudioVolume(') {
  if (-not $js.Contains($need)) { throw "patch missing: $need" }
}
if ($js.Contains('FIXM') -or $js.Contains('setMute(false)')) {
  throw 'Unsafe startup mute recovery remains in generated AntiCensor.js'
}

$badges = [IO.File]::ReadAllText((Join-Path $root 'extensions\AntiCensorBadges.js'), [Text.Encoding]::UTF8)
$js += "`n" + $badges
# Обмен очередью и решениями с Spotify Track Review: docs/integration-contract.md.
$integration = [IO.File]::ReadAllText((Join-Path $root 'extensions\AntiCensorIntegration.js'), [Text.Encoding]::UTF8)
$js += "`n" + $integration
$js = 'window.__AC_VERSION="1.3.2";' + "`n" + $js
if ($js.Length -lt 100000 -or -not $js.Contains('window.__AC_INDEX=MI')) { throw 'Generated AntiCensor.js failed validation' }
if (-not $js.Contains('window.__AC_INTEGRATION')) { throw 'Integration module missing from generated AntiCensor.js' }
$tempExt = "$ext.tmp-$([Guid]::NewGuid().ToString('N'))"
[IO.File]::WriteAllText($tempExt, $js, [Text.UTF8Encoding]::new($false))
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  & $node.Source --check $tempExt
  if ($LASTEXITCODE -ne 0) {
    Remove-Item $tempExt -Force -ErrorAction SilentlyContinue
    throw 'Generated AntiCensor.js failed node --check; existing extension was left unchanged.'
  }
} else {
  $browser = $null
  foreach ($candidate in @(
      (Get-Command msedge.exe -ErrorAction SilentlyContinue),
      (Get-Command chrome.exe -ErrorAction SilentlyContinue),
      (Get-Item 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe' -ErrorAction SilentlyContinue),
      (Get-Item 'C:\Program Files\Google\Chrome\Application\chrome.exe' -ErrorAction SilentlyContinue))) {
    if ($candidate) { $browser = if ($candidate.Source) { $candidate.Source } else { $candidate.FullName }; break }
  }
  if ($browser) {
    $syntaxHtml = Join-Path $env:TEMP ('ac-js-syntax-' + [Guid]::NewGuid().ToString('N') + '.html')
    $syntaxProfile = Join-Path $env:TEMP ('ac-js-profile-' + [Guid]::NewGuid().ToString('N'))
    $syntaxOutput = "$syntaxHtml.out"
    $syntaxError = "$syntaxHtml.err"
    try {
      $sourceBase64 = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($js))
      $testPage = "<!doctype html><meta charset=utf-8><title>pending</title><script>try{new Function(decodeURIComponent(escape(atob('$sourceBase64'))));document.title='JS_SYNTAX_OK'}catch(e){document.title='JS_SYNTAX_FAIL:'+e.message}</script>"
      [IO.File]::WriteAllText($syntaxHtml, $testPage, [Text.UTF8Encoding]::new($false))
      $browserArgs = @(
        '--headless', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
        '--disable-extensions', ('--user-data-dir="' + $syntaxProfile + '"'),
        '--dump-dom', ([Uri]$syntaxHtml).AbsoluteUri
      )
      $browserProcess = Start-Process -FilePath $browser -ArgumentList $browserArgs -Wait -PassThru -WindowStyle Hidden -RedirectStandardOutput $syntaxOutput -RedirectStandardError $syntaxError
      $browserResult = if (Test-Path $syntaxOutput) { [IO.File]::ReadAllText($syntaxOutput) } else { '' }
      if ($browserProcess.ExitCode -ne 0 -or $browserResult -notmatch '<title>JS_SYNTAX_OK</title>') {
        $reason = if ($browserResult -match '<title>(.*?)</title>') { $Matches[1] } else { "browser exit code $($browserProcess.ExitCode)" }
        throw "Generated AntiCensor.js failed Chromium syntax validation: $reason"
      }
      Write-Output 'PASS Chromium JavaScript syntax check'
    } finally {
      Remove-Item $syntaxHtml, $syntaxOutput, $syntaxError -Force -ErrorAction SilentlyContinue
      Remove-Item $syntaxProfile -Recurse -Force -ErrorAction SilentlyContinue
    }
  } else {
    Write-Warning 'Node.js/Chromium was not found; JavaScript syntax could not be checked.'
  }
}
Move-Item -LiteralPath $tempExt -Destination $ext -Force

if ($NoInstall) { "done: $($rows.Count) entries (no install)"; return }
if (-not (Test-Path $spicetify)) { throw 'Spicetify not found' }

New-Item -ItemType Directory -Force $target | Out-Null
Copy-Item $ext (Join-Path $target 'AntiCensor.js') -Force
if (-not $NoApply) {
  & $spicetify --bypass-admin apply
  if ($LASTEXITCODE -ne 0) { throw "spicetify apply failed with exit code $LASTEXITCODE" }
}
"done: $($rows.Count) entries"
