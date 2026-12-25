'use strict';
// Local Scanner review. Only the explicit apply endpoint may write the manual table.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const {createHash, randomUUID} = require('node:crypto');
const hash = b => createHash('sha256').update(b).digest('hex');
const json = b => JSON.parse(b.toString('utf8').replace(/^\uFEFF/, ''));
const validSpotify = id => typeof id==='string' && /^[A-Za-z0-9]{22}$/.test(id);
const validId = id => typeof id==='string' && /^\d{1,24}$/.test(id);
const conflict = message => { throw Object.assign(new Error(message), {status:409}); };
const changed = () => conflict('Данные изменились. Обновите страницу и проверьте выбор ещё раз.');
const pattern = /^[a-zA-Z0-9]{22}-\d+$/;
function latest(dir) {
  const files = fs.readdirSync(dir,{withFileTypes:true}).filter(f=>f.isDirectory() && pattern.test(f.name))
    .map(f=>f.name).sort((a,b)=>Number(b.slice(23))-Number(a.slice(23)));
  if (!files.length) throw Error('Нет отчётов. Сначала запустите node tools/scanner/match.cjs');
  return files[0];
}
function unique(list, key, valid) {
  if (!Array.isArray(list)) conflict('Ожидался массив записей');
  const map = new Map();
  for (const item of list) {
    if (!item || !valid(item[key]) || map.has(item[key])) conflict('Неверный или повторяющийся '+key);
    map.set(item[key],item);
  }
  return map;
}
function atomic(file, data, beforeRename) {
  const tmp = file+'.'+randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,data,{flag:'wx',flush:true});
    beforeRename();
    fs.renameSync(tmp,file);
  } finally {
    if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
  }
}
function trusted(url, id) {
  return typeof url==='string' && /^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData_\d+)\/refs\/heads\/main\/tracks\/\d+$/.test(url)
    && url.endsWith('/'+id);
}
async function download(url) {
  try {
    const res = await fetch(url,{redirect:'error', signal:AbortSignal.timeout(45000),cache:'no-store'});
    if (!res.ok) throw Error('HTTP '+res.status);
    const chunks=[];
    let size=0;
    for await (const chunk of res.body) {
      size+=chunk.length;
      if (size>64*1024*1024) throw Error('>64 MB');
      chunks.push(chunk);
    }
    if (!size) throw Error('empty');
    return Buffer.concat(chunks);
  } catch (e) {
    conflict('Не удалось получить аудио. Проверьте сеть и ссылку ('+e.message+').');
  }
}
const audioType = bytes => bytes.toString('ascii',4,8)==='ftyp'?'audio/mp4':
  bytes.toString('ascii',0,4)==='OggS'?'audio/ogg':
  bytes.toString('ascii',0,4)==='RIFF'?'audio/wav':
  bytes.toString('ascii',0,4)==='fLaC'?'audio/flac':'audio/mpeg';

function createReview({root=path.resolve(__dirname,'../..'), report, audio=download, readOnly=false}={}) {
  const results=path.join(root,'tools/scanner/results');
  const name=report || latest(results);
  if (!pattern.test(name)) throw Error('Неверное имя отчёта');
  const dir=path.join(results,name);
  const manual=path.join(root,'data/spotify-matches.json');
  const decisions=path.join(dir,'review.json');
  const files=[path.join(dir,'matches.json'),path.join(dir,'catalog.json'),path.join(root,'data/merged.json'),manual];
  const lock=path.join(results,'review.lock');
  const heard=new Map();
  let snapshot;
  function current(expected) {
    const buffers=files.map(f=>fs.readFileSync(f));
    const draft=fs.existsSync(decisions)?fs.readFileSync(decisions):Buffer.from('[]');
    const rev=hash([...buffers,draft].map(hash).join(':'));
    if (expected!==undefined && rev!==expected) changed();
    if (snapshot?.rev===rev) return snapshot;
    const [rows,catalog,index,rules]=buffers.map(json);
    const rulesById=unique(rules,'spotify_id',validSpotify);
    if (rules.some(r=>!validId(r.yandex_id))) conflict('Повреждён ID в базе ручных связей');
    const db=unique(index,'id',validId);
    const sources=unique(catalog,'source_id',validId);
    unique(rows,'position',n=>Number.isSafeInteger(n)&&n>0);
    const seen=new Set(), duplicates=new Set();
    for (const t of rows) {
      if (seen.has(t.spotify_id)) duplicates.add(t.spotify_id);
      seen.add(t.spotify_id);
    }
    const options=[];
    const bySource=new Map();
    for (const [id,item] of sources) {
      const entry=db.get(id);
      const exact=item.records.find(r=>r.url && r.url===entry?.url);
      const info=exact || item.records[0];
      const problem=!entry?'ID отсутствует в data/merged.json':
        !exact?'Адрес аудио не совпадает с рабочим каталогом':
        !trusted(entry.url,id)?'Неподдерживаемый адрес аудио':null;
      const opt={id,problem,url:problem?null:entry.url,
        title:info.titles[0] || entry?.t || 'Без названия', artists:info.artists.length?info.artists:entry?.a||[],
        source:info.source, duration:info.duration_ms, version:info.v, albums:item.albums,
        internal:item.possible_internal_id, variants:entry?.v||[],
        signature:hash(JSON.stringify([entry,item]))};
      options.push(opt);
      bySource.set(id,opt);
    }
    const picks=json(draft);
    if (!Array.isArray(picks) || picks.some(p=>!validSpotify(p.spotify_id)||!validId(p.id)||
        !['yes','no'].includes(p.action))) conflict('Повреждён файл черновиков review.json');
    const queue=rows.map(t=>{
      const rule=rulesById.get(t.spotify_id);
      const problem=rule ? (rule.status==='Не совпадает'?'Ручной запрет':'Уже есть в базе') :
        !validSpotify(t.spotify_id)||t.uri!=='spotify:track:'+t.spotify_id?'Проверьте Spotify ID и URI':
        duplicates.has(t.spotify_id)?'Повтор Spotify ID в отчёте':
        t.manual_id?'Ручная связь в отчёте устарела. Повторите сопоставление':null;
      return {...t,problem,rule,signature:hash(JSON.stringify(t))};
    });
    const byPos=new Map(queue.map(t=>[t.position,t]));
    const active=[], stale=[];
    for (const p of picks) {
      const t=byPos.get(p.position), o=bySource.get(p.id);
      if (t?.rule?.yandex_id===p.id && t.rule.status!=='Не совпадает') continue;
      if (!t || t.problem || t.spotify_id!==p.spotify_id || t.signature!==p.track ||
          !o || o.signature!==p.source || o.url!==p.url || (p.action==='yes' && (o.problem || !/^[a-f0-9]{64}$/.test(p.digest)))) {
        stale.push(p);
      } else active.push(p);
    }
    const view={rev,rows:queue,options,active,stale,readOnly,rules:rules.length};
    snapshot={rev,view,picks,byPos,bySource,rules,original:buffers[3]};
    return snapshot;
  }
  function pair(state,{position,id}) {
    const t=state.byPos.get(position), o=state.bySource.get(id);
    if (!t || !o || t.problem) conflict(t?.problem||'Неизвестная пара');
    return {t,o};
  }
  function writable() {
    if (readOnly) conflict('Открыто только для чтения');
  }
  function locked(fn) {
    let fd;
    try { fd=fs.openSync(lock,'wx'); }
    catch(e) {
      if (e.code==='EEXIST') conflict('Запись уже идёт. Проверьте другие окна Scanner.');
      throw e;
    }
    try { return fn(); }
    finally { fs.closeSync(fd); fs.unlinkSync(lock); }
  }
  function stateFor(body) {
    if (!body || typeof body.rev!=='string') changed();
    return current(body.rev);
  }
  async function play(body) {
    const s=stateFor(body);
    const {t,o}=pair(s,body);
    if (o.problem) conflict(o.problem);
    const bytes=await audio(o.url);
    const digest=hash(bytes);
    heard.set(t.signature+o.signature,digest);
    return {bytes,digest};
  }
  function decide(body) {
    writable();
    return locked(()=>{
      const s=stateFor(body);
      const {t,o}=pair(s,body);
      const {action,digest}=body;
      if (!['yes','no','reset'].includes(action)) conflict('Неизвестное решение');
      if (action==='yes') {
        if (o.problem) conflict(o.problem);
        if (!digest || heard.get(t.signature+o.signature)!==digest) conflict('Сначала прослушайте эту версию');
        if (s.view.active.some(p=>p.spotify_id===t.spotify_id && p.action==='yes' && p.id!==o.id))
          conflict('Сначала отмените подтверждение другой пары для этого трека');
      }
      const list=s.picks.filter(p=>!(p.spotify_id===t.spotify_id && p.id===o.id));
      if (action!=='reset') list.push({position:t.position,spotify_id:t.spotify_id,id:o.id,action,
        track:t.signature,source:o.signature,url:o.url,version:o.version,
        digest:action==='yes'?digest:null,at:new Date().toISOString()});
      atomic(decisions,JSON.stringify(list,null,2),()=>current(s.rev));
      return current().view;
    });
  }

  let pending;
  function preview(body) {
    writable();
    const s=stateFor(body);
    const yes=s.view.active.filter(p=>p.action==='yes');
    if (!yes.length) conflict('Нет подтверждённых пар для добавления');
    unique(yes,'spotify_id',validSpotify);
    if (yes.length+s.rules.length>100000) conflict('Превышен размер базы');
    const entries=yes.map(p=>{
      const {t,o}=pair(s,p);
      const rule={spotify_id:t.spotify_id,spotify_title:t.title,artists:t.artists,yandex_id:o.id,status:'verified_review'};
      return {rule,title:o.title,artists:o.artists,url:o.url,version:o.version,digest:p.digest,
        shared:s.rules.some(r=>r.yandex_id===o.id && r.status!=='Не совпадает') || yes.some(q=>q!==p && q.id===o.id)};
    });
    pending={rev:s.rev,entries,token:randomUUID()};
    return pending;
  }
  async function apply(body) {
    writable();
    const s=stateFor(body);
    const plan=pending;
    if (!plan || plan.rev!==s.rev || plan.token!==body.token || body.confirm!==true)
      conflict('Сначала проверьте список добавлений и подтвердите запись');
    pending=null;
    // Re-fetch even on the same URL. Upstream may replace a file in place.
    for (const e of plan.entries) {
      if (hash(await audio(e.url))!==e.digest)
        conflict('Аудио изменилось для ID '+e.rule.yandex_id+'. Отмените подтверждение и прослушайте файл заново.');
    }
    return locked(()=>{
      current(s.rev);
      const next=[...s.rules,...plan.entries.map(e=>e.rule)];
      unique(next,'spotify_id',validSpotify);
      const stamp=new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
      const backup=manual+'.backup-'+stamp;
      fs.writeFileSync(backup,s.original,{flag:'wx',flush:true});
      if (hash(fs.readFileSync(backup))!==hash(s.original)) conflict('Не удалось проверить резервную копию');
      const data=Buffer.from(JSON.stringify(next)+(s.original.at(-1)===10?'\n':''));
      // The private review file retains the reviewed URL and digest. Applied pairs
      // are excluded on reload by comparing them with the live manual table.
      atomic(manual,data,()=>current(s.rev));
      return {added:plan.entries.length,backup:path.basename(backup)};
    });
  }
  return {view:()=>current().view,play,decide,preview,apply};
}

function serverFor(review) {
  const assets=new Map([['/','index.html'],['/app.js','app.js'],['/names.js','names.js'],['/style.css','style.css']]);
  const server=http.createServer(async(req,res)=>{
    const host='127.0.0.1:'+server.address().port;
    const send=(data,status=200)=>{
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
      res.end(JSON.stringify(data));
    };
    res.setHeader('Cache-Control','no-store');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('Content-Security-Policy',"default-src 'self'; media-src blob:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    try {
      if (req.headers.host!==host || (req.headers.origin && req.headers.origin!=='http://'+host))
        return send({error:'Forbidden'},403);
      if (req.method==='GET' && assets.has(req.url)) {
        const file=assets.get(req.url);
        const data=fs.readFileSync(path.join(__dirname,'review',file));
        res.writeHead(200,{'Content-Type':({'/':'text/html','/app.js':'text/javascript','/names.js':'text/javascript','/style.css':'text/css'})[req.url]+'; charset=utf-8'});
        return res.end(data);
      }
      if (req.method!=='POST' || req.headers.origin!=='http://'+host || req.headers['content-type']!=='application/json')
        return send({error:'Недоступно'},403);
      let raw='';
      for await (const chunk of req) {
        raw+=chunk;
        if (raw.length>4096) return send({error:'Слишком большой запрос'},413);
      }
      const body=JSON.parse(raw);
      if (req.url==='/state') return send(review.view());
      if (req.url==='/audio') {
        const {bytes,digest}=await review.play(body);
        res.writeHead(200,{'Content-Type':audioType(bytes),'X-Audio-Hash':digest});
        return res.end(bytes);
      }
      if (req.url==='/decision') {
        const {rev,active,stale}=review.decide(body);
        return send({rev,active,stale});
      }
      if (req.url==='/preview') return send(review.preview(body));
      if (req.url==='/apply') return send(await review.apply(body));
      send({error:'Не найдено'},404);
    } catch(e) {
      if (!e.status) console.error(e.message);
      send({error:e.status?e.message:'Ошибка чтения или записи. Проверьте файлы и окно Scanner.'},e.status||500);
    }
  });
  return server;
}

if (require.main===module) {
  const args=process.argv.slice(2);
  const review=createReview({report:args.find(a=>!a.startsWith('--')),readOnly:args.includes('--read-only')});
  const view=review.view();
  const server=serverFor(review);
  server.listen(0,'127.0.0.1',()=>{
    const url='http://127.0.0.1:'+server.address().port+'/';
    console.log('AntiCensor Scanner · '+view.rows.length+' позиций'+(view.readOnly?' · только чтение':''));
    console.log(url+'\nДля остановки нажмите Ctrl+C');
    if (args.includes('--open') && process.platform==='win32') {
      require('node:child_process').execFile('rundll32.exe',['url.dll,FileProtocolHandler',url],
        {windowsHide:true},err=>{if (err) console.log('Откройте ссылку выше в браузере');});
    }
  });
}
module.exports={createReview,serverFor};
