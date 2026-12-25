'use strict';
const $=id=>document.getElementById(id);
const audio=$('audio');
const size=40;
const labels={
  todo:'К проверке', strong_candidate:'Высокая уверенность', candidate:'Вероятные',
  review:'Спорные', unmatched:'Без совпадений', hints:'Только артист и время', blocked:'Нет подходящего URL',
  yes:'Подтверждённые', no:'С отклонениями', manual:'Ручные правила', all:'Все треки'
};
const flags={
  other_url_duration:'Время известно только для другого файла',
  artist_spelling:'Вариант написания артиста', artist_initials:'Инициалы артиста',
  transliteration:'Транслитерация названия', title_alias:'Альтернативное название', spelling:'Другое написание',
  version:'Другая версия', sources_disagree:'Разные длительности в базах', duration:'Расхождение длительности',
  secondary_artist:'Совпал второй артист', artist_variant:'Другое имя артиста', credits:'Различается состав',
  title_conflict:'Разные названия в базах', masked_title:'Скрытая часть названия', title_variant:'Вариант названия',
  masked:'Маска в названии', storage_ref:'Ссылка на другой источник', shared_source:'Несколько изданий',
  missing_spotify_id:'Нет Spotify ID', relinked:'Spotify сменил ID'
};
let state, catalog, filtered=[], track, source, decision, plan;
let digest, loaded, url, controller, generation=0, busy=false;
const chosen=new Map();
function node(tag,text,cls='') {
  const n=document.createElement(tag);
  n.textContent=text;
  n.className=cls;
  return n;
}
const tag=(text,color='gray')=>node('span',text,'tag '+color);
const time=ms=>Number.isFinite(ms)?Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0'):'—';
const fold=s=>s.toLowerCase().replace(/ё/g,'е').trim();
const searchable=s=>({text:fold(s),key:ScannerNames.loose(s)});
const matches=({text,key},q)=>fold(q).split(/\s+/).every(word=>{
  const form=ScannerNames.loose(word);
  return text.includes(word) || (form.length>=3 && key.includes(form));
});
function notice(text='') {
  $('notice').textContent=text;
  $('notice').hidden=!text;
}
function link(title,href) {
  const a=node('a',title+' ↗');
  a.href=href;
  a.target='_blank';
  a.rel='noopener noreferrer';
  return a;
}
function fields(entries) {
  const dl=node('dl','');
  for (const [title,value] of entries) {
    const row=node('div',''),dd=node('dd','');
    dd.append(value||'—');
    row.append(node('dt',title),dd);
    dl.append(row);
  }
  return dl;
}
async function api(path,body={},signal) {
  const res=await fetch('/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({rev:state?.rev,...body}),signal});
  if (!res.ok) throw Error((await res.json()).error);
  return path==='audio'?res:res.json();
}
function rowButton(title,subtitle,color,run,active=false) {
  const btn=node('button','','row'+(active?' active':''));
  const label=node('span','');
  label.append(node('b',title),node('small',subtitle));
  btn.append(label,node('span','','dot '+color));
  btn.title=title+' · '+subtitle;
  btn.onclick=run;
  return btn;
}
function indexRows() {
  const decisions=new Map();
  for (const p of state.active) {
    if (!decisions.has(p.position)) decisions.set(p.position,new Map());
    decisions.get(p.position).set(p.id,p.action);
  }
  const totals=Object.fromEntries(Object.keys(labels).map(k=>[k,0]));
  for (const t of state.rows) {
    t.actions=decisions.get(t.position)||new Map();
    t.yes=[...t.actions].find(([,action])=>action==='yes')?.[0];
    const available=t.candidates.filter(c=>catalog.has(c.source_id)&&!catalog.get(c.source_id).problem);
    t.nextId=available.find(c=>!t.actions.has(c.source_id))?.source_id;
    t.filters=['all'];
    if (t.problem) t.filters.push('manual');
    else {
      if (t.yes) t.filters.push('yes');
      if ([...t.actions.values()].includes('no')) t.filters.push('no');
      if (!t.yes) {
        t.filters.push(t.status);
        if (t.nextId) t.filters.push('todo');
        if (t.duration_hints?.length) t.filters.push('hints');
        if (!available.length && t.candidates.length) t.filters.push('blocked');
      }
    }
    for (const key of t.filters) totals[key]++;
  }
  const current=$('filter').value || (totals.todo?'todo':'all');
  $('filter').replaceChildren(...Object.entries(labels).map(([k,n])=>new Option(n+' · '+totals[k],k)));
  $('filter').value=current;
  $('count').textContent=totals.yes;
  $('preview').disabled=!totals.yes || state.readOnly;
  $('mode').textContent=state.readOnly?'Только чтение':'В базе · '+state.rules+' правил';
}
function filterRows(prefer) {
  filtered=state.rows.filter(t=>t.filters.includes($('filter').value)&&
    (!$('offline').checked || t.playable===false)&&matches(t.search,$('search').value));
  $('amount').textContent=filtered.length+' из '+state.rows.length;
  selectTrack(filtered.find(t=>t.position===prefer)||filtered[0]);
}
function color(t) {
  return t.problem?'gray':t.yes || t.status==='strong_candidate'?'good':t.status==='candidate'?'soft':'warn';
}
function drawList() {
  const index=filtered.indexOf(track);
  const page=Math.max(0,Math.floor(index/size));
  const pages=Math.ceil(filtered.length/size);
  $('page').textContent=pages?(page+1)+' / '+pages:'Нет результатов';
  $('prev').disabled=!page;
  $('next').disabled=page+1>=pages;
  $('prev').onclick=()=>selectTrack(filtered[(page-1)*size]);
  $('next').onclick=()=>selectTrack(filtered[(page+1)*size]);
  $('back').disabled=index<=0;
  $('forward').disabled=$('skip').disabled=index>=filtered.length-1;
  $('list').replaceChildren(...filtered.slice(page*size,(page+1)*size).map(t=>{
    const btn=rowButton((t.yes?'✓ ':'')+t.title,t.artists.join(', '),color(t),()=>selectTrack(t),t===track);
    btn.title+=' · '+(t.problem||labels[t.yes?'yes':t.status]);
    return btn;
  }));
  const current=$('list').querySelector('.active');
  if (current) {
    const box=current.getBoundingClientRect(), area=$('list').getBoundingClientRect();
    if (box.bottom>area.bottom || box.top<area.top) $('list').scrollTop+=box.top-area.top;
  }
}
function stop() {
  generation++;
  controller?.abort();
  audio.pause();
  audio.removeAttribute('src');
  audio.load();
  if (url) URL.revokeObjectURL(url);
  url=loaded=digest=null;
  $('seek').value=0;
  $('seek').disabled=true;
  $('play').textContent='▶';
  $('playing').textContent='Прослушать замену';
  $('clock').textContent='0:00';
}
function selectTrack(t,explicit) {
  if (busy) return;
  stop();
  track=t;
  drawList();
  $('empty').hidden=!!t;
  $('detail').hidden=!t;
  if (!t) {
    $('empty').textContent='В этой выборке нет треков. Измените фильтр или поисковый запрос.';
    return;
  }
  $('position').textContent='№ '+t.position+' в плейлисте';
  const ids=[...new Set([t.rule?.yandex_id,t.yes,chosen.get(t.position),...t.actions.keys(),
    ...t.candidates.map(c=>c.source_id),...(t.duration_hints||[]).map(h=>h.source_id)].filter(id=>catalog.has(id)))];
  const id=explicit||t.rule?.yandex_id||t.yes||chosen.get(t.position)||t.nextId||ids[0];
  source=catalog.get(id);
  decision=t.actions.get(id);
  const select=$('candidate');
  select.replaceChildren(...ids.map(k=>{
    const o=catalog.get(k);
    const prefix=t.actions.get(k)==='no'?'Отклонён · ':o.problem?'Недоступен · ':'';
    return new Option(prefix+o.title+' — '+o.artists.join(', ')+' · '+o.id,k);
  }));
  if (!source) select.add(new Option('Нет кандидата',''));
  select.value=source?.id||'';
  select.disabled=ids.length<2;
  $('lookup').disabled=!!t.problem;
  const spotify=$('spotify'), replacement=$('replacement');
  const line=node('div','','line');
  line.append(node('span','Spotify','label'),tag(t.playable===false?'Недоступен':t.playable?'Доступен':'Неизвестно',
    t.playable===false?'warn':t.playable?'good':'gray'));
  spotify.replaceChildren(line,node('h3',t.title),node('p',t.artists.join(', '),'artist'),
    fields([['Альбом',t.album],['Длительность',time(t.duration_ms)],['Spotify ID',node('code',t.spotify_id)]]));
  if (/^[a-zA-Z0-9]{22}$/.test(t.spotify_id)) spotify.append(link('Открыть в Spotify','https://open.spotify.com/track/'+t.spotify_id));
  const evidence=$('evidence');
  evidence.replaceChildren();
  const o=source;
  if (o) {
    const right=node('div','','line');
    right.append(node('span','Замена','label'),tag(o.source,'soft'));
    replacement.replaceChildren(right,node('h3',o.title),node('p',o.artists.join(', '),'artist'),
      fields([['Версия', [o.version,...o.variants].filter(v=>v!=null&&v!=='').join(' · ')||'Не указана'],
        ['Длительность',time(o.duration)],['ID источника',node('code',o.id)]]));
    if (o.url) replacement.append(link('Открыть аудиофайл',o.url));
    const c=t.candidates.find(c=>c.source_id===o.id);
    const hint=t.duration_hints?.some(h=>h.source_id===o.id);
    evidence.append(tag(t.problem||(hint?'Только артист и время · название не совпало':c?labels[t.status]:'Ручной выбор'),
      hint?'warn':c?color(t):'gray'));
    if (o.duration && t.duration_ms) {
      const delta=Math.abs(o.duration-t.duration_ms);
      evidence.append(tag('Разница '+delta+' мс',delta<=1500?'good':'warn'));
    } else evidence.append(tag('В базе нет длительности','warn'));
    for (const flag of c?.flags||[]) evidence.append(tag(flags[flag]||flag,'warn'));
    if (o.internal) evidence.append(tag('Возможный внутренний ID','warn'));
    if (state.stale.some(p=>p.spotify_id===t.spotify_id && p.id===o.id)) evidence.append(tag('Решение устарело','warn'));
  } else {
    replacement.replaceChildren(node('span','Замена','label'),node('h3','Нет совпадений'),
      node('p','Найдите запись по названию, артисту или ID в каталоге.','note'));
  }
  controls();
}
function controls() {
  const reason=track.problem||source?.problem||(!source?'Выберите источник в каталоге.':'');
  const locked=!!track.problem||!source||state.readOnly;
  $('play').disabled=!!reason;
  $('reset').hidden=!decision||locked;
  $('reject').hidden=$('approve').hidden=!!decision||!!track.problem;
  $('approve').disabled=locked||!!reason||!digest||!!track.yes;
  $('reject').disabled=locked;
  $('hint').textContent=reason||(decision==='yes'?'Пара подтверждена и ждёт добавления в базу.':
    decision==='no'?'Отклонена только эта пара. Можно выбрать другого кандидата.':
    track.yes?'Для трека уже подтверждена другая пара.':
    digest?'Сверьте исполнителя, запись и версию перед подтверждением.':
    'Сначала прослушайте замену. Оригинал можно открыть по ссылке Spotify.');
  $('foot').textContent=state.readOnly?'Режим просмотра. Сохранение отключено.':
    'Решения сохраняются локально. Для записи в базу откройте «К добавлению».';
}

const pair=()=>({position:track.position,id:source.id});
$('play').onclick=async()=>{
  if (!audio.paused) return audio.pause();
  const n=generation;
  try {
    if (!url) {
      controller=new AbortController();
      $('play').disabled=true;
      $('playing').textContent='Загружаю аудио…';
      const res=await api('audio',pair(),controller.signal);
      const blob=await res.blob();
      if (generation!==n) return;
      loaded=res.headers.get('X-Audio-Hash');
      url=URL.createObjectURL(blob);
      audio.src=url;
    }
    await audio.play();
  } catch(e) {
    if (generation!==n) return;
    stop();
    controls();
    $('hint').textContent='Не удалось начать воспроизведение. '+e.message;
  }
};
audio.onplaying=()=>{
  if (!url||audio.currentSrc!==url) return;
  $('play').textContent='Ⅱ';
  $('playing').textContent=source.title+' · '+source.artists.join(', ');
  digest=loaded;
  controls();
};
audio.onerror=()=>{
  if (!url) return;
  stop();
  controls();
  $('hint').textContent='Браузер не смог воспроизвести файл. Проверьте источник.';
};
audio.onpause=()=>{ $('play').textContent='▶'; };
audio.ondurationchange=()=>{
  if (!url || audio.currentSrc!==url || !Number.isFinite(audio.duration) || audio.duration<=0) return;
  const ms=Math.round(audio.duration*1000);
  const delta=track.duration_ms?Math.abs(track.duration_ms-ms):null;
  const label='Файл '+time(ms)+(delta===null?'':' · разница '+delta+' мс');
  $('evidence').querySelector('.measured')?.remove();
  $('evidence').append(tag(label,'measured '+(delta===null?'gray':delta<=1500?'good':'warn')));
};
audio.ontimeupdate=()=>{
  if (!url||!Number.isFinite(audio.duration)||!audio.duration) return;
  $('seek').disabled=false;
  $('clock').textContent=time(audio.currentTime*1000)+' / '+time(audio.duration*1000);
  $('seek').value=1000*audio.currentTime/audio.duration;
};
$('seek').oninput=()=>{audio.currentTime=audio.duration*Number($('seek').value)/1000;};
function move(step) {
  const t=filtered[filtered.indexOf(track)+step];
  if (t) selectTrack(t);
}
$('forward').onclick=$('skip').onclick=()=>move(1);
$('back').onclick=()=>move(-1);
$('candidate').onchange=()=>{
  chosen.set(track.position,$('candidate').value);
  selectTrack(track,$('candidate').value);
};
$('search').oninput=$('filter').onchange=$('offline').onchange=()=>filterRows();
function lookup() {
  const options=[...catalog.values()].filter(o=>matches(o.search,$('query').value)).slice(0,60);
  $('found').replaceChildren(...options.map(o=>rowButton(o.title+' · '+o.id,
    o.artists.join(', ')+' · '+(o.problem||time(o.duration)),o.problem?'warn':'good',()=>{
      $('catalog').close();
      chosen.set(track.position,o.id);
      selectTrack(track,o.id);
    })));
  if (!options.length) $('found').textContent='Ничего не найдено';
}
$('lookup').onclick=()=>{
  audio.pause();
  $('query').value=track.title;
  lookup();
  $('catalog').showModal();
  $('query').select();
};
$('query').oninput=lookup;
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
async function decide(action) {
  if (busy) return;
  const position=track.position;
  const next=filtered[filtered.indexOf(track)+1]?.position;
  const id=source.id;
  audio.pause();
  notice();
  busy=true;
  document.querySelector('.layout').inert=true;
  $('preview').disabled=true;
  try {
    const result=await api('decision',{...pair(),action,digest});
    Object.assign(state,result);
    chosen.delete(position);
    indexRows();
    busy=false;
    if (action==='reset') chosen.set(position,id);
    const keep=action==='reset'||(action==='no' && track.nextId);
    filterRows(keep?position:next||position);
    notice(action==='yes'?'Пара сохранена в черновик.':action==='no'?'Пара отклонена.':'Решение отменено.');
  } catch(e) {
    notice(e.message);
    indexRows();
  } finally {
    document.querySelector('.layout').inert=false;
    busy=false;
  }
}
$('approve').onclick=()=>decide('yes');
$('reject').onclick=()=>decide('no');
$('reset').onclick=()=>decide('reset');
$('preview').onclick=async()=>{
  audio.pause();
  notice();
  $('preview').disabled=true;
  try {
    plan=await api('preview');
    $('summary').textContent='Новых пар — '+plan.entries.length+'. Файл data/spotify-matches.json. Существующие правила сохранятся.';
    $('batch').replaceChildren(...plan.entries.map(e=>{
      const row=node('div','','entry');
      const r=e.rule;
      row.append(node('b',r.artists.join(', ')+' — '+r.spotify_title),
        node('small','→ '+e.artists.join(', ')+' — '+e.title),
        node('code',r.spotify_id+' → '+r.yandex_id),
        link('Аудио · '+(e.version??'версия не указана'),e.url));
      if (e.shared) row.append(tag('Общий источник для нескольких Spotify ID','warn'));
      return row;
    }));
    $('error').textContent='';
    $('apply').disabled=false;
    $('apply').textContent='Добавить в базу · '+plan.entries.length;
    $('confirm').showModal();
  } catch(e) { notice(e.message); }
  finally { $('preview').disabled=false; }
};
$('confirm').oncancel=e=>{if ($('apply').disabled && busy) e.preventDefault();};
$('apply').onclick=async()=>{
  if (busy) return;
  const close=$('confirm').querySelector('button');
  busy=close.disabled=$('apply').disabled=true;
  $('apply').textContent='Проверяю аудио и сохраняю…';
  try {
    const result=await api('apply',{token:plan.token,confirm:true});
    $('confirm').close();
    busy=false;
    notice('Добавлено пар — '+result.added+'. Копия в data/'+result.backup);
    await init();
  } catch(e) {
    if ($('confirm').open) {
      $('error').textContent=e.message;
      $('apply').textContent='Закройте и проверьте список заново';
    } else notice('Изменения записаны. Обновите страницу. '+e.message);
  } finally { busy=close.disabled=false; }
};
async function init() {
  state=await api('state');
  catalog=new Map(state.options.map(o=>[o.id,o]));
  for (const o of catalog.values()) o.search=searchable([o.title,...o.artists,o.id].join(' '));
  for (const t of state.rows) t.search=searchable([t.title,...t.artists,t.album,t.spotify_id,t.rule?.yandex_id,
    ...t.candidates.map(c=>c.source_id),...(t.duration_hints||[]).map(h=>h.source_id)].join(' '));
  if (state.stale.length) notice('Устаревших решений — '+state.stale.length+'. Они исключены из записи. Проверьте пары повторно.');
  indexRows();
  filterRows();
}
init().catch(e=>{ $('empty').textContent=e.message; });
