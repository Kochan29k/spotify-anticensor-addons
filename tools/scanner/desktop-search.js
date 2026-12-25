// One-shot local Scanner. No Spotify web requests, player commands or clipboard.
(async function desktopSearch(endpoint){
  if(!endpoint)return;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const post=async data=>{
    const r=await fetch(endpoint,{method:'POST',body:JSON.stringify(data),credentials:'omit',
      redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(15000)});
    if(!r.ok)throw Error('local');
    return r.json();
  };
  function uriIn(obj,depth=0){
    if(!obj||typeof obj!=='object'||depth>5)return;
    for(const k of Object.keys(obj)){
      if(k==='_owner'||k==='return')continue;
      const v=obj[k];
      if(typeof v==='string'){
        const m=/^spotify:track:([a-zA-Z0-9]{22})$/.exec(v);
        if(m)return m[1];
      }else if(v&&typeof v==='object'){
        const id=uriIn(v,depth+1);
        if(id)return id;
      }
    }
  }
  function read(){
    const scope=document.querySelector('main, [role="main"]')||document;
    const rows=scope.querySelectorAll('.main-trackList-trackListRow, [data-testid="tracklist-row"], [role="row"]');
    const tracks=new Map();
    let titles=0,ids=0;
    for(const row of Array.from(rows).slice(0,26)){
      const link=row.querySelector('a[href*="/track/"]');
      const el=row.querySelector('.main-trackList-rowMainContentTitle, [class*="legacy-list-row-title"]')||link;
      const title=el?.textContent?.trim();
      if(!title)continue;
      titles++;
      let id=/^spotify:track:([a-zA-Z0-9]{22})$/.exec(row.dataset.uri||el.dataset.uri||'')?.[1]||
        /\/track\/([a-zA-Z0-9]{22})(?:[?#/]|$)/.exec(link?.getAttribute('href')||'')?.[1];
      for(let e=el;e&&!id;e=e.parentElement){
        const key=Object.keys(e).find(k=>k.startsWith('__reactProps'));
        if(key)id=uriIn(e[key]);
        if(e===row)break;
      }
      if(!id)continue;
      ids++;
      const artists=Array.from(row.querySelectorAll('a[href*="/artist/"]'),a=>a.textContent.trim()).filter(Boolean);
      if(!artists.length)continue;
      const duration=(row.innerText||'').split('\n').map(v=>v.trim()).reverse().find(v=>/^\d{1,3}:[0-5]\d$/.test(v));
      const [m,s]=duration?duration.split(':').map(Number):[];
      tracks.set(id,{spotify_id:id,title,artists,duration_ms:duration?(m*60+s)*1000:undefined});
    }
    return {rows:rows.length,titles,ids,tracks:[...tracks.values()].slice(0,24)};
  }
  let h,start,last,stopped=false;
  const abort=e=>{if(e.key==='Escape')stopped=true;};
  const at=()=>decodeURIComponent(h.location.pathname).replace(/\/$/,'');
  try{
    for(let i=0;i<100&&!window.Spicetify?.Platform?.History;i++)await wait(300);
    h=window.Spicetify?.Platform?.History;
    if(!h?.replace)throw Error('navigation');
    await wait(2500);
    start=h.location.pathname+(h.location.search||'');
    document.addEventListener('keydown',abort,true);
    let next=await post({ready:true});
    while(next.query&&!stopped){
      if(last&&at()!==last)throw Error('interrupted');
      const path='/search/'+encodeURIComponent(next.query)+'/tracks';
      const before=read().tracks.map(t=>t.spotify_id).join();
      last=decodeURIComponent(path);
      h.replace(path);
      let result,signature='',stable=0;
      for(let i=0;i<27&&!stopped;i++){
        await wait(350);
        if(at()!==last){if(i<3)continue;throw Error('interrupted');}
        const notice=document.querySelector?.('[role="alert"], [data-testid="error-page"]')?.textContent||'';
        if(/too many requests|rate limit|слишком много запросов/i.test(notice))throw Error('limited');
        if(i<2)continue;
        const r=read(),key=r.tracks.map(t=>t.spotify_id).join();
        if(key&&key!==before&&signature===key)stable++;else stable=0;
        signature=key;
        if(stable>=2&&i>=4){result=r;break;}
        if(i===26)result={...r,tracks:[],timeout:true};
      }
      if(stopped)break;
      if(!result)throw Error('timeout');
      next=await post({...result,number:next.number});
      if(next.query)await wait(750);
    }
    if(stopped)await post({error:'stopped'});
  }catch(e){
    try{await post({error:['navigation','interrupted','timeout','limited'].includes(e.message)?e.message:'client'});}catch{}
  }finally{
    document.removeEventListener('keydown',abort,true);
    if(last&&at()===last)h.replace(start);
  }
})(null); // LOCAL_DESKTOP_JOB
