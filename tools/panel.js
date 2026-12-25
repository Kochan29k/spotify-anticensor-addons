// Settings panel, bundled inside the playback closure by refresh.ps1.
var acPanel = (function () {
  "use strict";
  const repo = "Kochan29k/spotify-anticensor-addons";
  const releases = "https://github.com/"+repo+"/releases";
  const historyKey = "ac_catalog_history_v1";
  const previewKey = "ac_scanner_preview_sound_v1";
  const releaseKey = "ac_stable_release_v1";
  const valid = id => typeof id==="string" && /^[A-Za-z0-9]{22}$/.test(id);
  const version = s => /^v?(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})\.(0|[1-9]\d{0,7})$/.exec(s||"")?.slice(1).map(Number);
  function newer(tag, installed) {
    const a=version(tag), b=version(installed);
    if (!a || !b) return false;
    for (let i=0;i<3;i++) if (a[i]!==b[i]) return a[i]>b[i];
    return false;
  }
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch (_) { return null; }
  }
  function write(key,value) {
    try { localStorage.setItem(key,JSON.stringify(value)); }
    catch (_) { console.warn("[AntiCensor] Не удалось сохранить "+key); }
  }
  let checking;
  async function check(force) {
    const cached=read(releaseKey);
    const age=Date.now()-cached?.at;
    if (!force && age>=0 && age<21600000 && version(cached.tag)) return cached;
    if (checking) return checking;
    checking=(async()=>{
      const response=await fetch("https://api.github.com/repos/"+repo+"/releases/latest",{
        credentials:"omit",referrerPolicy:"no-referrer",cache:"no-store",signal:AbortSignal.timeout(9000)
      });
      if (!response.ok) throw Error("HTTP "+response.status);
      const data=await response.json();
      if (data.draft || data.prerelease || typeof data.tag_name!=="string" || !version(data.tag_name))
        throw Error("Неподдерживаемый тег");
      const result={tag:data.tag_name,at:Date.now()};
      write(releaseKey,result);
      return result;
    })();
    try { return await checking; } finally { checking=null; }
  }
  function history() {
    const list=read(historyKey);
    return Array.isArray(list)?list.filter(x=>x && Number.isFinite(x.at)):[];
  }
  function record(before,after,oldRules,rules) {
    const previous=new Map(before.map(t=>[String(t.id),t]));
    let added=0,changed=0;
    for (const t of after) {
      const id=String(t.id), old=previous.get(id);
      if (!old) added++;
      else if (JSON.stringify([old.u,old.t,old.a,old.v,old.duration_ms])!==JSON.stringify([t.u,t.t,t.a,t.v,t.duration_ms])) changed++;
      previous.delete(id);
    }
    const event={at:Date.now(),added,removed:previous.size,changed,total:after.length,rules:rules.length-oldRules.length};
    write(historyKey,[event,...history()].slice(0,20));
  }
  const state=()=>window.__AC_LOCAL_REVIEW_STATE||{matches:[],decisions:[]};
  function prior(id,source) {
    return state().decisions.find(d=>d.spotify_id===id && d.source_id===String(source.id) &&
      d.replacement_url===source.u && !d.recheck_required && !d.superseded_by);
  }
  // Memory-only pairing. Local review remains usable when the owner service is offline.
  const owner={session:null,busy:false,queue:[],note:"",failed:null,redraw:null};
  // Only paired sessions share metadata for tracks with a replacement.
  // Read rows already displayed by Spotify. Never navigate or start playback.
  function visibleMatches(sent){
    const result=new Map();
    function inspect(id,title,artists,ms,origin){
      if(!valid(id)||!title||!artists.length||spotifyMatchRows.has(id)||result.has(id))return;
      const url=window.__AC_LOOKUP(id,title,artists,ms);
      if(!url)return;
      const track=MI.find(t=>t.u===url);
      if(!track||prior(id,track)||sent.has(id+"|"+url))return;
      result.set(id,{source_id:track.id,replacement_url:url,source_duration_ms:track.duration_ms,
        candidates:[{spotify_id:id,title,artists,duration_ms:ms||undefined,match_signals:['client_match',origin,'approximate']}]});
    }
    const current=Spicetify.Player.data?.item;
    if(current&&/^spotify:track:/.test(current.uri||""))
      inspect(current.uri.split(":")[2],current.name,(current.artists||[]).map(a=>a.name||a).filter(a=>typeof a==="string"),ACDuration(current),"now_playing");
    const route=Spicetify.Platform?.History?.location?.pathname||window.location?.pathname||"";
    if(route.startsWith("/search/")){
      const rows=document.querySelectorAll('.main-trackList-trackListRow, [data-testid="tracklist-row"], [role="row"]');
      for(const row of Array.from(rows).slice(0,80)){
        const link=row.querySelector('a[href*="/track/"]');
        const id=link?.getAttribute('href')?.match(/\/track\/([a-zA-Z0-9]{22})(?:[?#/]|$)/)?.[1];
        const title=(row.querySelector('.main-trackList-rowMainContentTitle, [class*="legacy-list-row-title"]')||link)?.textContent?.trim();
        const artists=Array.from(row.querySelectorAll('a[href*="/artist/"]'),a=>a.textContent.trim()).filter(Boolean);
        inspect(id,title,artists,null,"search_result");
      }
    }
    return Array.from(result.values());
  }
  function watchOwner(){
    clearInterval(owner.observer);
    const sent=new Set();
    let running=false;
    owner.observer=setInterval(async()=>{
      if(!connected()){clearInterval(owner.observer);return;}
      if(running||owner.busy)return;
      running=true;
      try{
        const rows=visibleMatches(sent);
        if(rows.length){
          await callOwner("candidates",{rows});
          for(const row of rows)sent.add(row.candidates[0].spotify_id+"|"+row.replacement_url);
        }
      }catch(e){owner.note="Ошибка передачи кандидатов · "+e.message;owner.redraw?.();}
      finally{running=false;}
    },3000);
    clearInterval(owner.timer);
    owner.revision=null;
    owner.timer=setInterval(async()=>{
      if(!connected()){clearInterval(owner.timer);return;}
      if(owner.busy||owner.polling)return;
      const session=owner.session;
      owner.polling=true;
      try{
        const data=await callOwner("updates",{revision:owner.revision});
        if(session!==owner.session)return;
        let changed=false;
        for(const {url,...rule} of data.rules||[]){
          if(rule.status!=="verified_review"||spotifyMatchRows.has(rule.spotify_id)||
              !url||tracksById.get(rule.yandex_id)?.u!==url)continue;
          SPOTIFY_MATCHES.push(rule);
          spotifyMatchRows.set(rule.spotify_id,rule);
          spotifyMatches.set(rule.spotify_id,rule.yandex_id);
          changed=true;
        }
        owner.revision=data.revision;
        if(changed)window.dispatchEvent(new Event("anticensor:decisions-changed"));
      }catch(e){owner.note="Нет синхронизации · "+e.message;owner.redraw?.();}
      finally{owner.polling=false;}
    },12000);
  }
  function connected(){
    if (owner.session && Date.now()>=owner.session.expires) {
      owner.session=null;
      owner.queue=[];
      owner.note="Сессия завершена. Решения сохраняются локально.";
    }
    return !!owner.session;
  }
  async function callOwner(route,data={},session=owner.session) {
    const headers={"Content-Type":"application/json"};
    if (session) headers.Authorization="Bearer "+session.token;
    let response;
    try {
      response=await fetch("http://127.0.0.1:47833/"+route,{method:"POST",headers,body:JSON.stringify(data),
        credentials:"omit",referrerPolicy:"no-referrer",redirect:"error",cache:"no-store",
        signal:AbortSignal.timeout(route==="install"?480000:10000)});
    } catch {throw Error("Нет связи с помощником. Запустите AntiCensor-Review.cmd и проверьте состояние базы.");}
    const result=await response.json();
    if(!response.ok){
      if(response.status===401 && session===owner.session){owner.session=null;owner.queue=[];}
      throw Error(result.error||"Запись недоступна");
    }
    return result;
  }
  async function drainOwner(){
    if(owner.busy || !connected())return;
    owner.busy=true;
    try{
      while(connected() && owner.queue.length){
        const job=owner.queue.shift();
        const d=job.decisions[0],id=d.spotify_ids[0];
        const source=tracksById.get(d.source_id);
        if(!source || prior(id,source)?.decision_id!==d.decision_id)continue;
        owner.note="Запись в локальную базу…";
        owner.redraw?.();
        try{
          const response=await callOwner(d.status==="rejected"?"reject":"single",job);
          owner.note=d.status==="rejected"?"Отклонение сохранено в Track Review.":response.added?"Пара в базе. Примените сборку после проверки треков.":"Пара уже в базе.";
          if(owner.failed===job)owner.failed=null;
          Spicetify.showNotification(owner.note);
        }catch(e){
          owner.failed=job;
          owner.note="Только локально · "+e.message;
          Spicetify.showNotification(owner.note,true);
        }
      }
    }finally{owner.busy=false;owner.redraw?.();}
  }
  function submitOwner(decision,source,title,artists){
    if(!connected()||!["confirmed","rejected"].includes(decision.status))return;
    owner.queue.push({
      decisions:[{...decision,schema:"spotify-track-review-decisions",schema_version:1,record_type:"decision"}],
      rows:[{source_id:String(source.id),source_title:source.t,source_artists:source.a,
        replacement_url:source.u,version:source.v||[],duration_ms:source.duration_ms,
        candidates:[{spotify_id:decision.spotify_ids[0],title,artists}]}]
    });
    drainOwner();
  }
  function developerPanel(root) {
    const box=details(root,"Разработчик");
    const label=el(box,"div",null,"accent");
    el(box,"p","Запустите AntiCensor-Review.cmd на этом компьютере. Во время сеанса новые подтверждения из Scanner и текущего трека записываются в проект. В локальный Track Review передаются сканы, отклонения и метаданные треков с найденной заменой при воспроизведении и в открытом поиске Spotify. Старые оценки остаются в Spotify.","hint");
    const pin=el(box,"input");
    pin.type="password";pin.autocomplete="off";pin.inputMode="numeric";pin.maxLength=4;
    pin.placeholder="PIN Spotify · 4 цифры";
    const actions=el(box,"div",null,"buttons");
    const note=el(box,"div",null,"hint");
    const task=fn=>async()=>{
      if(owner.busy)return;
      owner.busy=true;owner.note="Подождите…";render();
      try{await fn();}catch(e){owner.note=e.message;}
      finally{owner.busy=false;render();drainOwner();}
    };
    const login=button(actions,"Подключить",task(async()=>{
      const code=pin.value.trim();pin.value="";
      if(!/^\d{4}$/.test(code))throw Error("Введите 4 цифры PIN Spotify");
      owner.session=await callOwner("pair",{pin:code},null);
      watchOwner();
      owner.note="Запись включена до "+new Date(owner.session.expires).toLocaleTimeString();
    }),"yes");
    const disconnect=button(actions,"Отключить",task(async()=>{
      const session=owner.session;
      owner.session=null;owner.queue=[];owner.failed=null;
      clearInterval(owner.timer);clearInterval(owner.observer);
      await callOwner("disconnect",{},session);
      owner.note="Отключено";
    }));
    const install=button(actions,"Собрать и перезапустить Spotify",task(async()=>{
      const {revision}=await callOwner("catalog");
      owner.note="Проверяю и собираю расширение…";render();
      await callOwner("install",{revision});
      owner.note="Установлено";
    }));
    const retry=button(actions,"Повторить запись",()=>{
      if(owner.failed&&!owner.busy){
        owner.queue.push(owner.failed);owner.failed=null;drainOwner();
      }
    });
    function render(){
      const on=connected();
      label.textContent=on?"Запись в базу включена":"Локальные решения";
      pin.hidden=login.hidden=on;disconnect.hidden=install.hidden=!on;
      retry.hidden=!on||!owner.failed;
      for(const b of [login,disconnect,install,retry])b.disabled=owner.busy;
      note.textContent=owner.note;
    }
    owner.redraw=render;render();
    return render;
  }
  function decide(id,source,status,title,artists) {
    if (!valid(id) || !source?.u || !["confirmed","rejected"].includes(status) ||
        tracksById.get(String(source.id))?.u!==source.u) throw Error("База изменилась. Проверьте пару заново.");
    const old=prior(id,source);
    if (old?.status===status) return;
    const decision={decision_id:"panel-"+crypto.randomUUID(),queue_id:"panel-"+id+"-"+source.id,
      source_id:String(source.id),spotify_ids:[id],scope:"candidate",status,replacement_url:source.u,
      reviewed_at:new Date().toISOString(),supersedes_decision_id:old?.decision_id||""};
    const result=window.__AC_INTEGRATION_API.applyReviewedDecisions([decision],MI);
    if (!result.saved || result.applied!==1) throw Error("Не сохранено. Проверьте конфликты в разделе обмена с Track Review.");
    submitOwner(decision,source,title,artists);
  }
  function candidates(rows,catalog) {
    if (!Array.isArray(rows)||!Array.isArray(catalog)) throw Error("Ожидаются два массива Scanner");
    const sources=new Map(catalog.map(c=>[c.source_id,c.records]));
    const seen=new Set(), duplicate=new Set(), out=[];
    for (const t of rows) {
      if (seen.has(t.spotify_id)) duplicate.add(t.spotify_id);
      seen.add(t.spotify_id);
    }
    for (const t of rows) {
      const id=t.spotify_id;
      if (!valid(id)||t.uri!=="spotify:track:"+id||duplicate.has(id)||t.manual_id||spotifyMatchRows.has(id)) continue;
      for (const c of t.candidates||[]) {
        const track=tracksById.get(c.source_id);
        const file=sources.get(c.source_id)?.find(r=>r.url===track?.u);
        if (!track?.u || !file || prior(id,track) || state().matches.some(m=>m.spotify_id===id && !m.recheck_required)) continue;
        out.push({id,title:t.title,artists:t.artists,ms:t.duration_ms,status:t.status,track,file,
          score:c.score,strong:(t.automatic_status||t.status)==="strong_candidate",url:track.u,position:t.position,flags:c.flags||[]});
      }
    }
    return out;
  }
  const el=(parent,type,text,cls)=>{
    const n=document.createElement(type);
    if (cls) n.className=cls;
    if (text!=null) n.textContent=text;
    parent.appendChild(n);
    return n;
  };
  function button(parent,title,run,cls) {
    const b=el(parent,"button",title,cls);
    b.type="button";
    b.onclick=()=>{try{run();}catch(e){Spicetify.showNotification(e.message,true);}};
    return b;
  }
  function link(parent,text,url) {
    const a=el(parent,"a",text);
    a.href=url; a.target="_blank"; a.rel="noopener noreferrer";
    return a;
  }
  function details(parent,title) {
    const d=el(parent,"details");
    el(d,"summary",title);
    return el(d,"div",null,"box");
  }
  const clock=ms=>Number.isFinite(ms)&&ms>0?Math.floor(ms/60000)+":"+String(Math.floor(ms/1000)%60).padStart(2,"0"):"—";
  const date=n=>new Date(n).toLocaleString("ru-RU",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"});
  function versionPanel(parent) {
    const box=details(parent,"Версия");
    const installed=window.__AC_VERSION;
    const title=box.parentElement.firstElementChild;
    const badge=el(title,"span",installed,"badge");
    el(box,"b","Установлена AntiCensor "+installed);
    const message=el(box,"div","","hint"), actions=el(box,"div",null,"buttons");
    const retry=button(actions,"Проверить обновления",()=>refresh(true));
    const available=link(actions,"",""); available.hidden=true;
    async function refresh(force) {
      retry.disabled=true;
      message.textContent="Проверяю стабильные релизы на GitHub…";
      let data,offline=false;
      try { data=await check(force); } catch (_) { offline=true; data=read(releaseKey); }
      retry.disabled=false;
      if (!version(data?.tag)) {
        message.textContent="Проверка недоступна. Повторите позже.";
        available.hidden=true; return;
      }
      const update=newer(data.tag,installed);
      message.textContent=(offline?"Нет связи. Последние данные · ":"Проверено · ")+date(data.at)+
        " · Стабильный релиз GitHub "+data.tag+(update?"":newer(installed,data.tag)?" · Локальная сборка новее":" · Версия актуальна");
      badge.textContent=update?installed+" → "+data.tag:installed;
      available.hidden=!update;
      available.textContent="Доступно обновление · "+data.tag+" ↗";
      available.href=releases+"/tag/"+encodeURIComponent(data.tag);
    }
    refresh(false);
    return ()=>refresh(false);
  }
  // Use client coordinates throughout. Keep the opposite edge fixed on resize.
  function workArea(width,height,main,nav,bar) {
    const gap=8;
    const valid=r=>r&&r.height>0&&r.width>0&&r.bottom>0&&r.top<height;
    let top=valid(nav)&&nav.bottom<height/2?nav.bottom:Math.min(64,height*.28);
    let bottom=valid(bar)&&bar.top>height/2?bar.top:height-Math.min(96,height*.34);
    if(valid(main)&&main.height>height*.25){
      top=Math.max(top,main.top);
      bottom=Math.min(bottom,main.bottom);
    }
    return {left:gap,right:Math.max(gap,width-gap),top:Math.ceil(top+gap),bottom:Math.floor(bottom-gap)};
  }
  function frame(area,rect,edge="",dx=0,dy=0){
    const clamp=(x,min,max)=>Math.max(min,Math.min(max,x));
    const W=area.right-area.left,H=Math.max(0,area.bottom-area.top);
    const minW=Math.min(360,W),minH=Math.min(220,H);
    const width=clamp(rect.width,minW,W),height=clamp(rect.height,minH,H);
    let x=clamp(rect.left+(edge?0:dx),area.left,area.right-width);
    let y=clamp(rect.top+(edge?0:dy),area.top,area.bottom-height);
    let right=x+width,bottom=y+height;
    if(edge.includes("w"))x=clamp(x+dx,area.left,right-minW);
    if(edge.includes("e"))right=clamp(right+dx,x+minW,area.right);
    if(edge.includes("n"))y=clamp(y+dy,area.top,bottom-minH);
    if(edge.includes("s"))bottom=clamp(bottom+dy,y+minH,area.bottom);
    return {left:x,top:y,width:right-x,height:bottom-y};
  }
  function setupWindow(p,head,section){
    const key="ac_settings_window_v1";
    const controller=new AbortController(),opts={signal:controller.signal};
    const targets=()=>[".Root__main-view",".Root__globalNav, [data-testid=global-nav-bar]",".Root__now-playing-bar, [data-testid=now-playing-bar]"]
      .map(selector=>document.querySelector(selector));
    const area=()=>workArea(window.innerWidth,window.innerHeight,...targets().map(n=>n?.getBoundingClientRect()));
    let bounds=area(),preferred={left:bounds.right-476,top:bounds.top,width:460,height:bounds.bottom-bounds.top};
    try{
      const saved=JSON.parse(localStorage.getItem(key));
      if(saved&&Object.keys(preferred).every(k=>Number.isFinite(saved[k])))preferred=saved;
    }catch{}
    let active=null,shown;
    function draw(box){
      shown=box;
      for(const [name,value] of Object.entries(box))p.style[name]=value+"px";
    }
    function fit(){
      bounds=area();
      draw(frame(bounds,active?shown:preferred));
    }
    function start(e){
      if(e.button!==0||active||e.target.closest("button"))return;
      e.preventDefault();
      fit();
      const handle=e.currentTarget;
      handle.setPointerCapture(e.pointerId);
      active={id:e.pointerId,x:e.clientX,y:e.clientY,rect:shown,edge:handle.dataset.edge||""};
      p.style.userSelect="none";
      head.style.cursor=active.edge?"grab":"grabbing";
    }
    function move(e){
      if(active?.id!==e.pointerId)return;
      draw(frame(bounds,active.rect,active.edge,e.clientX-active.x,e.clientY-active.y));
    }
    function stop(e){
      if(!active||e.pointerId!=null&&active.id!==e.pointerId)return;
      active=null;head.style.cursor="grab";p.style.userSelect="";
      preferred=shown;
      try{localStorage.setItem(key,JSON.stringify(shown));}catch{}
    }
    head.addEventListener("pointerdown",start,opts);
    for(const edge of ["n","s","e","w","nw","ne","sw","se"]){
      const grip=document.createElement("div");
      grip.dataset.edge=edge;
      grip.setAttribute("aria-hidden","true");
      grip.style.cssText="position:absolute;z-index:3;touch-action:none;cursor:"+edge+"-resize";
      const corner=edge.length===2;
      for(const [letter,side] of [["w","left"],["e","right"],["n","top"],["s","bottom"]]){
        if(edge.includes(letter))grip.style[side]="0";
        else if(!corner&&("we".includes(letter)!=="we".includes(edge)))grip.style[side]="12px";
      }
      if(/[we]/.test(edge))grip.style.width=corner?"13px":"7px";
      if(/[ns]/.test(edge))grip.style.height=corner?"13px":"7px";
      grip.addEventListener("pointerdown",start,opts);
      // Integration injects decisions into the last child, the scroll pane.
      p.insertBefore(grip,section);
    }
    p.addEventListener("pointermove",move,opts);
    for(const type of ["pointerup","pointercancel","lostpointercapture"])p.addEventListener(type,stop,opts);
    window.addEventListener("blur",stop,opts);
    window.addEventListener("resize",fit,opts);
    const resize=new ResizeObserver(fit);
    for(const target of targets())if(target)resize.observe(target);
    const dispose=new MutationObserver(()=>{
      if(!p.isConnected){controller.abort();resize.disconnect();dispose.disconnect();}
    });
    dispose.observe(document.body,{childList:true});
    fit();
  }
  let sessionReport=null;
  function mount(section,popup,groups={}) {
    const root=el(section,"div");
    section.prepend(root);
    root.id="ac-overview";
    el(root,"style",
      "#ac-overview{font:13px/1.45 SpotifyCircular,Arial,sans-serif;color:#fafafa;overflow-wrap:anywhere}"+
      "#ac-overview [hidden]{display:none!important}#ac-overview .box{background:#1a1b1d;border:1px solid #404145;border-radius:12px;padding:13px;margin:6px 0 12px}"+
      "#ac-overview summary{cursor:pointer;font-size:15px;font-weight:700;padding:10px 0;list-style-position:inside}"+
      "#ac-overview details{border-bottom:1px solid #444}#ac-overview .badge{font-size:12px;color:#82e8ae;float:right}"+
      "#ac-overview .stats{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin:4px 0 10px}"+
      "#ac-overview .stat{background:#333538;border-radius:9px;padding:10px;color:#d3d5d7;font-size:11px}"+
      "#ac-overview strong{display:block;font-size:20px;color:#fff;font-variant-numeric:tabular-nums}"+
      "#ac-overview .hint{font-size:12px;color:#c2c5c8;margin:5px 0}#ac-overview .accent{color:#82e8ae;font-weight:bold;margin:5px 0}"+
      "#ac-overview .buttons{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}"+
      "#ac-overview button,#ac-overview a{border:0;background:#393b40;padding:8px 11px;border-radius:16px;font:600 12px Arial;color:white;cursor:pointer}"+
      "#ac-overview .yes,#ac-overview a{color:#102517;background:#76e7a0}#ac-overview .no{color:#ffa2a2}"+
      "#ac-overview button:hover{filter:brightness(1.2)}#ac-overview button:disabled{opacity:.45;cursor:default}"+
      "#ac-overview audio{width:100%;height:38px}#ac-overview input:is([type=file],[type=text],[type=password]){width:100%;box-sizing:border-box;color:white;background:#333;padding:8px;border-radius:6px;border:1px solid #585858}");
    el(root,"style",`
      #ac-overview .ac-col,#ac-overview .ac-side{min-width:0}
      #ac-overview .ac-col :is(input,select,textarea,button){max-width:100%}
      #ac-overview .ac-col input[type=range]{min-width:0!important}
      #ac-overview .ac-col summary:hover{color:#82e8ae}
      @container ac-settings (min-width:760px){
        #ac-overview{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:22px;align-items:start}
        #ac-overview .ac-side{border-left:1px solid #ffffff20;padding-left:20px}
      }
      @container ac-settings (min-width:1140px){
        #ac-overview{grid-template-columns:repeat(3,minmax(0,1fr))}
        #ac-overview .ac-side{display:contents}
        #ac-overview .ac-side>.ac-col{border-left:1px solid #ffffff20;padding-left:20px}
      }
    `);
    const left=el(root,"div",null,"ac-col"),side=el(root,"div",null,"ac-side");
    const center=el(side,"div",null,"ac-col"),right=el(side,"div",null,"ac-col");
    const stats=el(left,"div",null,"stats");
    const current=el(left,"div",null,"box");
    function group(title,nodes,column=left) {
      const box=details(column,title);
      for (const node of nodes || []) box.appendChild(node);
      return box;
    }
    group("Воспроизведение",groups.playback);
    group("Внешний вид",groups.appearance);
    const database=group("База треков",groups.database,center);
    const log=details(database,"История обновлений базы");
    const scan=details(center,"Scanner · проверка кандидатов");
    el(center,"div").id="ac-decisions-slot";
    group("Диагностика",groups.diagnostics,right);
    const renderOwner=developerPanel(right);
    const refreshVersion=versionPanel(right);
    let report=sessionReport?.index===MI?sessionReport:null;
    let lastRevision,loading=false,last="",lastIndex,local,session,heard,queue=[],pointer=0,preview=null;
    const player=Spicetify.Player;
    function repaint() {
      const n=state();
      stats.replaceChildren();
      for (const [value,label] of [[MI.length,"Треков"],[SPOTIFY_MATCHES.filter(x=>x.status!=="Не совпадает").length,"Проверено"],
        [n.matches.filter(x=>!x.recheck_required).length,"Локальных пар"]]) {
        const cell=el(stats,"div",null,"stat");
        el(cell,"strong",value.toLocaleString("ru-RU"));
        el(cell,"span",label);
      }
      log.replaceChildren();
      const list=history();
      if (!list.length) el(log,"div","Здесь появятся следующие применённые обновления и восстановления базы.","hint");
      for (const h of list) {
        el(log,"b",date(h.at)+" · "+h.total+" треков");
        el(log,"div","Добавлено "+h.added+" · Удалено "+h.removed+" · Изменено "+h.changed+" · Правила "+(h.rules>0?"+":"")+h.rules,"hint");
      }
    }
    function drawCurrent() {
      current.replaceChildren();
      const item=player.data?.item, id=v();
      if (!item || !valid(id)) {el(current,"div","Включите трек в Spotify","hint");return;}
      const active=SES?.spotifyId===id?SES:null;
      const chosen=state().matches.find(m=>m.spotify_id===id && !m.recheck_required &&
        tracksById.get(m.source_id)?.u===m.replacement_url);
      const published=spotifyMatchRows.get(id);
      const url=active?active.url:swapUrl();
      const source=url && MI.find(t=>t.u===url);
      const artists=(item.artists||[]).map(a=>typeof a==="string"?a:a?.name||a?.profile?.name).filter(Boolean);
      if(!artists.length&&item.metadata?.artist_name)artists.push(item.metadata.artist_name);
      el(current,"div",active?"СЕЙЧАС · ЗАМЕНА":"СЕЙЧАС · ОРИГИНАЛ","accent");
      el(current,"b",item.name+" · "+clock(ACDuration(item)));
      el(current,"div",artists.join(", "),"hint");
      if (chosen && published && (published.status==="Не совпадает" || String(published.yandex_id)!==chosen.source_id))
        el(current,"div","Конфликт с общей базой · проверьте «Мои решения»","hint");
      else if (chosen && chosen.replacement_url!==url)
        el(current,"div","Подтверждено вами · другая замена, ID "+chosen.source_id,"accent");
      else if (state().matches.some(m=>m.spotify_id===id && m.recheck_required))
        el(current,"div","Замена требует перепроверки","hint");
      if (!source) {
        el(current,"div",url?"Источник вне активного каталога":isKnownNoReplace(id)?"Ручной запрет":"Нет доступной замены","hint");
        return;
      }
      const method=spotifyMatches.get(id)===String(source.id)?"Подтверждено в базе":
        chosen?.replacement_url===url?"Подтверждено вами":
        y()[id]===url?"Пользовательская ссылка":
        window.__AC_DB?.tracks && acOriginalLookup(id,window.__AC_DB)===url?"Старая база по ID":
        NR(source.t)===NR(item.name) && source.a.some(a=>artists.some(b=>NR(b)===NR(a)))?"Название и артист":
        TKey(source.t)===TKey(item.name)?"Транслитерация":"Другой способ поиска";
      el(current,"div","→ "+source.t+" · "+clock(source.duration_ms),"accent");
      el(current,"div",source.a.join(", ")+" · ID "+source.id+" · "+method,"hint");
      const actions=el(current,"div",null,"buttons");
      button(actions,active?"Оригинал":(typeof AC_LOAD!=="undefined"&&AC_LOAD)?"Отменить загрузку":"Слушать замену",()=>{
        if (v()===id && (active?SES===active:!SES && swapUrl()===url)) {stopPreview();toggleSwap();}
      });
      if (!active?.heard) {el(current,"div","Оценка доступна после запуска замены.","hint");return;}
      function vote(status) {
        if (v()!==id || active!==SES || !active.heard) throw Error("Трек уже сменился");
        decide(id,source,status,item.name,artists);
        if (status==="rejected") release();
        Spicetify.showNotification(status==="confirmed"?"Пара подтверждена локально":"Пара отклонена. Включён оригинал.");
        syncReview();
      }
      if (chosen?.replacement_url!==url && !published)
        button(actions,"✓ Правильная замена",()=>vote("confirmed"),"yes");
      button(actions,"× Неверная замена",()=>vote("rejected"),"no");
    }

    function stopPreview() {
      if (!preview) return;
      const a=preview; preview=null;
      a.onvolumechange=null;
      a.pause(); a.removeAttribute("src"); a.load(); a.remove();
    }
    const start=el(scan,"div",null,"buttons");
    const openList=button(start,"Открытый плейлист",()=>scanLibrary(false),"yes");
    const favorites=button(start,"Любимые треки",()=>scanLibrary(true));
    const cancel=button(start,"Остановить",()=>job?.abort(),"no");
    cancel.hidden=true;
    let job=null;
    const activity=el(scan,"div","Сканирование выполняется локально. Прослушивание приостановит Spotify.","hint");
    const imported=details(scan,"Загрузить готовый отчёт");
    el(imported,"div","Выберите вместе matches.json и catalog.json из одной папки Scanner.","hint");
    const files=el(imported,"input");
    files.type="file"; files.accept=".json"; files.multiple=true;
    const query=el(scan,"input");
    query.type="text";
    query.placeholder="Поиск по названию, артисту или ID";
    query.hidden=true;
    const view=el(scan,"div");
    function scannerRows(){
      const grouped=new Map();
      for (const q of queue) {
        if(tracksById.get(q.track.id)?.u!==q.url) throw Error("Каталог изменился. Повторите проверку.");
        if(!grouped.has(q.track.id)) grouped.set(q.track.id,{
          schema:"spotify-track-review-queue",schema_version:1,record_type:"queue_item",queue_id:"scanner-"+q.track.id,
          source_id:q.track.id,source_title:q.track.t,source_artists:q.track.a,replacement_url:q.url,
          source_duration_ms:q.track.duration_ms,candidates:[]
        });
        const group=grouped.get(q.track.id);
        if(!group.candidates.some(c=>c.spotify_id===q.id))
          group.candidates.push({spotify_id:q.id,spotify_url:"https://open.spotify.com/track/"+q.id,
            title:q.title,artists:q.artists,duration_ms:q.ms||undefined,availability:"unknown",automated_score:q.score,strong:q.strong,match_signals:["scanner",...q.flags]});
      }
      return Array.from(grouped.values());
    }
    async function sendScan(rows){
      if(!connected())return;
      const session=owner.session;
      try{
        const tracks=rows.filter(t=>valid(t.spotify_id)).map(({spotify_id,title,artists,album,playable,duration_ms})=>
          ({spotify_id,title,artists,album,playable,duration_ms}));
        await callOwner("candidates",{rows:scannerRows(),tracks});
        if(session===owner.session&&report?.rows===rows)activity.textContent+=" · передано в Track Review";
      }catch(e){
        if(report?.rows===rows)activity.textContent+=" · не передано в Track Review · "+e.message;
      }
    }
    const saveQueue=button(scan,"Экспорт кандидатов для Track Review",()=>{
      if (!queue.length) return;
      if (!window.confirm("Сохранить непроверенных кандидатов? Файл включает ID, названия и исполнителей из списка. Для передачи только подтверждений используйте «Мои решения».")) return;
      const records=scannerRows();
      const link=document.createElement("a");
      link.href=URL.createObjectURL(new Blob([window.__AC_INTEGRATION_API.toJsonl(records)],{type:"application/x-ndjson"}));
      link.download="scanner-candidates-"+Date.now()+".jsonl";
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    });
    saveQueue.hidden=true;
    async function scanLibrary(liked) {
      if(job)return;
      const path=Spicetify.Platform?.History?.location?.pathname||window.location?.pathname||"";
      const id=path.match(/\/playlist\/([a-zA-Z0-9]{22})(?:\/|$)/)?.[1];
      if (!liked && !id) {activity.textContent="Сначала откройте плейлист в Spotify.";return;}
      stopPreview();
      const currentIndex=MI;
      job=new AbortController();
      const signal=job.signal;
      openList.disabled=favorites.disabled=files.disabled=true;
      cancel.hidden=false;
      activity.textContent="Читаю треки…";
      try {
        const opts={signal,progress:(n,total)=>{activity.textContent="Получено "+n+(total==null?"":" из "+total);}};
        const data=await (liked?window.AntiCensorScanner.liked(opts):window.AntiCensorScanner.scan(id,0,opts));
        if (!data.rows.length) throw Error("Spotify не вернул треков.");
        if (data.warning) throw Error("Неполный список · получено "+data.rows.length+
          (data.total===null?"":" из "+data.total)+". Проверьте подключение и повторите сканирование.");
        activity.textContent="Читаю метаданные двух баз…";
        let db,mode="Две базы";
        try {
          db=await acScannerEngine.enrich(currentIndex,AbortSignal.any([signal,AbortSignal.timeout(15000)]));
        } catch(error) {
          if(signal.aborted) throw Error("Сканирование остановлено");
          mode="Упрощённый индекс · полные данные недоступны";
          db=acScannerEngine.fromIndex(currentIndex);
        }
        activity.textContent="Сопоставляю с базой…";
        const result=await acScannerEngine.batch(data,db,SPOTIFY_MATCHES,(n,total)=>{
          activity.textContent="Проверено "+n+" из "+total;
        },signal);
        if(signal.aborted || !popup.isConnected) return;
        if(currentIndex!==MI) throw Error("База изменилась. Повторите сканирование.");
        const catalog=Array.from(db.byId.values());
        const rows=result.rows;
        queue=candidates(rows,catalog);
        report=sessionReport={rows,catalog,index:MI};
        pointer=0;query.hidden=false;query.value="";
        report.summary=mode+" · треков "+rows.length+" · недоступно "+result.summary.unavailable+" · без совпадений "+(result.summary.statuses.unmatched||0);
        if(liked) {
          const label=/^\/collection\/tracks\/?$/.test(path) &&
            document.querySelector("main, [role=main]")?.innerText?.match(/([0-9][0-9 \u00a0\u202f,]*)\s+(?:трек(?:а|ов)?|songs?|tracks?)(?!\p{L})/iu);
          const expected=label && Number(label[1].replace(/\D/g,""));
          report.summary+=expected>rows.length?
            " · неполный список, Spotify показывает "+expected+", библиотека вернула на "+(expected-rows.length)+" меньше":
            " · только позиции, возвращённые библиотекой Spotify";
        }
        activity.textContent=report.summary;
        drawScan();sendScan(rows);
      } catch(e) {activity.textContent=signal.aborted?"Сканирование остановлено.":e.message;}
      finally {job=null;cancel.hidden=true;openList.disabled=favorites.disabled=files.disabled=false;}
    }
    const filtered=()=>queue.filter(q=>[q.title,...q.artists,q.id,q.track.id].join(" ").toLowerCase().includes(query.value.trim().toLowerCase()));
    function syncReview() {
      local=state();
      if (report) {
        const before=filtered()[pointer];
        queue=candidates(report.rows,report.catalog);
        saveQueue.hidden=!queue.length;
        const index=before?filtered().findIndex(q=>q.id===before.id && q.url===before.url):-1;
        if (index>=0) pointer=index;
        else drawScan();
      }
      repaint(); drawCurrent();
    }
    function drawScan() {
      stopPreview();
      saveQueue.hidden=!queue.length;
      view.replaceChildren();
      const list=filtered();
      if (!list.length) { el(view,"div","Нет доступных пар по этим условиям.","hint");return; }
      pointer=Math.min(pointer,list.length-1);
      if (report) {report.pointer=pointer; report.query=query.value;}
      const q=list[pointer];
      el(view,"div",(pointer+1)+" / "+list.length+" · № "+q.position,"accent");
      el(view,"b",q.title+" · "+clock(q.ms));
      el(view,"div",q.artists.join(", ")+" · "+q.id,"hint");
      el(view,"div","→ "+(q.file.titles?.[0]||q.track.t)+" · "+clock(q.file.duration_ms),"accent");
      el(view,"div",q.track.a.join(", ")+" · ID "+q.track.id,"hint");
      const info=el(view,"div",q.status==="strong_candidate"?"Высокая уверенность":"Требуется сверка версии","hint");
      const controls=el(view,"div",null,"buttons");
      link(controls,"Spotify ↗","https://open.spotify.com/track/"+q.id);
      button(controls,"Слушать замену",()=>{
        stopPreview();
        if (tracksById.get(q.track.id)?.u!==q.url) throw Error("Источник изменился. Загрузите отчёт заново.");
        if (player.isPlaying()) player.pause();
        const a=preview=el(view,"audio");
        a.controls=true;
        // Native playback can be at zero while AntiCensor plays a replacement.
        const sound=read(previewKey);
        a.volume=Number.isFinite(sound?.volume) && sound.volume>=0 && sound.volume<=1 ? sound.volume : 1;
        a.muted=sound?.muted===true;
        a.onvolumechange=()=>{
          if (preview===a) write(previewKey,{volume:a.volume,muted:a.muted});
        };
        a.onplaying=()=>{if (preview===a) {
          if (player.isPlaying()) {a.pause();info.textContent="Поставьте Spotify на паузу.";return;}
          approve.disabled=reject.disabled=false;
          if (Number.isFinite(a.duration) && q.ms) info.textContent="Разница с файлом · "+Math.abs(Math.round(a.duration*1000)-q.ms)+" мс";
        }};
        a.onerror=()=>{if (preview===a) info.textContent="Не удалось загрузить замену.";};
        a.src=q.url;
        a.play().catch(()=>{if(preview===a)info.textContent="Не удалось запустить аудио.";});
      });
      const actions=el(view,"div",null,"buttons");
      function save(status) {
        decide(q.id,q.track,status,q.title,q.artists);
        if (status==="rejected" && SES?.spotifyId===q.id && SES.url===q.url) release();
        syncReview();
        Spicetify.showNotification("Решение сохранено локально");
      }
      const approve=button(actions,"✓ Подтвердить",()=>save("confirmed"),"yes");
      const reject=button(actions,"Отклонить пару",()=>save("rejected"),"no");
      approve.disabled=reject.disabled=true;
      button(actions,"←",()=>{pointer=(pointer+list.length-1)%list.length;drawScan();});
      button(actions,"Дальше →",()=>{pointer=(pointer+1)%list.length;drawScan();});
    }
    query.oninput=()=>{pointer=0;drawScan();};
    scan.parentElement.ontoggle=()=>{if(!scan.parentElement.open) stopPreview();};
    files.onchange=async()=>{
      stopPreview(); view.replaceChildren(); queue=[]; report=sessionReport=null; query.hidden=saveQueue.hidden=true;
      try {
        const selected=Array.from(files.files);
        async function load(name) {
          const file=selected.find(f=>f.name===name);
          if (!file||file.size>32000000) throw Error("Ожидаются matches.json и catalog.json до 32 МБ");
          return JSON.parse((await file.text()).replace(/^\uFEFF/,""));
        }
        const [rows,catalog]=await Promise.all([load("matches.json"),load("catalog.json")]);
        queue=candidates(rows,catalog);
        report=sessionReport={rows,catalog,index:MI};
        activity.textContent="Отчёт загружен · "+rows.length+" треков";
        pointer=0; query.value="";query.hidden=false;drawScan();sendScan(rows);
      } catch(e) {view.textContent="Ошибка отчёта. "+e.message;}
      finally {files.value="";}
    };
    function tick() {
      if(owner.session && !connected())renderOwner();
      if (!popup.isConnected) {job?.abort();stopPreview(); clearInterval(timer);return;}
      if (preview && !preview.paused && player.isPlaying()) preview.pause();
      const id=v();
      if (lastIndex!==MI || local!==state() || lastRevision!==owner.revision) {
        lastRevision=owner.revision;
        if (lastIndex && lastIndex!==MI && report) {
          stopPreview(); queue=[]; report=sessionReport=null; query.hidden=saveQueue.hidden=true; view.textContent="База изменилась. Выберите отчёт повторно.";
        }
        syncReview();
        lastIndex=MI;
      } else if (last!==id || loading!==(typeof AC_LOAD!=="undefined"&&!!AC_LOAD) || session!==SES || heard!==SES?.heard) drawCurrent();
      loading=typeof AC_LOAD!=="undefined"&&!!AC_LOAD; last=id; session=SES; heard=SES?.heard;
    }
    if (report) {query.hidden=false;query.value=report.query||"";pointer=report.pointer||0;activity.textContent=report.summary||"Отчёт загружен";}
    const timer=setInterval(tick,500);
    const observer=new MutationObserver(()=>{
      if (!popup.isConnected) {observer.disconnect();if(owner.redraw===renderOwner)owner.redraw=null;stopPreview();clearInterval(timer);}
    });
    observer.observe(document.body,{childList:true});
    tick();
    let checkedAt=Date.now();
    root.addEventListener("toggle",()=>{
      if (Date.now()-checkedAt>21600000) {checkedAt=Date.now();refreshVersion();}
    },true);
  }
  return {setupWindow,frame,workArea,mount,record,history,newer,check,candidates,decide,visibleMatches};
})();
