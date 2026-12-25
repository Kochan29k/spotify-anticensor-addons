'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
const matcher=require('../scanner/engine.js');
const {hash}=require('./store.cjs');
const encode=JSON.stringify;
const valid=id=>typeof id==='string' && /^[a-zA-Z0-9]{22}$/.test(id);
const strings=a=>Array.isArray(a)?a.filter(t=>typeof t==='string'&&t.length<=500).slice(0,64):[];
const fingerprint=r=>hash(encode([r.id,r.url,r.t,r.a,r.duration_ms||null,r.v||[]])).slice(0,24);
const keyOf=r=>'auto-'+r.id+'-'+fingerprint(r);
function metadata(c){
  const s={spotify_id:c.spotify_id,title:typeof c.title==='string'?c.title.slice(0,500):'',artists:strings(c.artists),
    availability:c.playable===false?'region_unavailable':(['available','region_unavailable'].includes(c.availability)?c.availability:'unknown')};
  if(typeof c.album==='string')s.album=c.album.slice(0,500);
  if(Number.isSafeInteger(c.duration_ms)&&c.duration_ms>0)s.duration_ms=c.duration_ms;
  return s;
}
function openQueue(home,root,{automatic=true}={}){
  const offline=require('./offline.cjs');
  let cache=new Map(),catalogKey,reportKey,external={tracks:[],errors:0},lastFeed;
  function refreshMetadata(){
    if(!automatic)return;
    try{
    const files=[];
    for(const project of [root,path.resolve(root,'../SpotifyTrackReview')]){
      const base=path.join(project,'tools/spotify-api-checkup/results');
      if(!fs.existsSync(base))continue;
      for(const entry of fs.readdirSync(base,{withFileTypes:true})){
        if(!entry.isDirectory())continue;
        const file=path.join(base,entry.name,'review.jsonl');
        const st=fs.lstatSync(file,{throwIfNoEntry:false});
        if(st?.isFile())files.push([file,st.size,st.mtimeMs]);
      }
    }
    const signature=hash(encode(files));
    if(signature===reportKey)return;
    external=offline.readReports(root);
    reportKey=signature;
    if(get('localReports')!==signature){set('localReports',signature);bump();}
    }catch{external={tracks:[],errors:1};reportKey=null;}
  }
  function suggestLocal(db,groups){
    if(!automatic)return;
    if(db.revision!==catalogKey||cache.size>100000){cache.clear();catalogKey=db.revision;}
    const tracks=sql.prepare('SELECT data FROM tracks').all().map(t=>JSON.parse(t.data));
    const result=offline.suggest(db,{rows:[...groups.values()]},tracks.concat(external.tracks),cache);
    for(const row of result.rows){
      const group=groups.get(row.source_id);
      group.categories=group.categories.filter(k=>k!=='missing');
      if(!group.categories.includes('ready'))group.categories.push('ready');
      // Keep duration-only guesses out of the way when stronger evidence exists.
      const fallback=c=>c.match_signals.some(f=>['artist_duration','title_duration','partial_title'].includes(f));
      const matched=row.candidates.filter(c=>!fallback(c));
      const choices=matched.length?matched:row.candidates;
      const options=choices.sort((a,b)=>Number(a.match_signals.includes('approximate'))-Number(b.match_signals.includes('approximate'))||
        b.automated_score-a.automated_score).slice(0,matched.length?6:3);
      for(const c of options){
        c.strong=c.match_signals.includes('strong_candidate');
        c.rank=c.strong?0:1;
        if(c.strong&&!group.categories.includes('strong'))group.categories.push('strong');
        if(c.match_signals.includes('approximate')&&!group.categories.includes('approximate'))group.categories.push('approximate');
      }
      group.candidates.unshift(...options);
    }
  }
  fs.mkdirSync(home,{recursive:true});
  const sql=new DatabaseSync(path.join(home,'queue.sqlite'));
  if(sql.prepare('PRAGMA user_version').get().user_version>1)throw Error('Нужна более новая версия помощника');
  sql.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; BEGIN IMMEDIATE;'+
    'CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY,v TEXT);'+
    'CREATE TABLE IF NOT EXISTS sources(id TEXT PRIMARY KEY,ver TEXT,tag TEXT);'+
    'CREATE TABLE IF NOT EXISTS tracks(id TEXT PRIMARY KEY,data TEXT);'+
    'CREATE TABLE IF NOT EXISTS links(src TEXT,ver TEXT,id TEXT,origin TEXT,score REAL,flags TEXT,strong INTEGER,PRIMARY KEY(src,ver,id,origin));'+
    'CREATE TABLE IF NOT EXISTS runs(digest TEXT PRIMARY KEY,at INTEGER,kind TEXT);'+
    'CREATE TABLE IF NOT EXISTS votes(card TEXT,id TEXT,data TEXT,PRIMARY KEY(card,id));'+
    'PRAGMA user_version=1; COMMIT;');
  const read=sql.prepare('SELECT v FROM meta WHERE k=?'),write=sql.prepare('INSERT OR REPLACE INTO meta VALUES (?,?)');
  const get=k=>read.get(k)?.v,set=(k,v)=>write.run(k,String(v));
  const source=sql.prepare('SELECT * FROM sources WHERE id=?'),putSource=sql.prepare('INSERT OR REPLACE INTO sources VALUES(?,?,?)');
  const putTrack=sql.prepare('INSERT OR REPLACE INTO tracks VALUES(?,?)');
  const putLink=sql.prepare('INSERT OR REPLACE INTO links VALUES(?,?,?,?,?,?,?)');
  const run=sql.prepare('INSERT OR IGNORE INTO runs VALUES(?,?,?)'),seen=sql.prepare('SELECT 1 FROM runs WHERE digest=?');
  const vote=sql.prepare('SELECT data FROM votes WHERE card=? AND id=?');
  const putVote=sql.prepare('INSERT OR REPLACE INTO votes VALUES(?,?,?)');
  function tx(fn){
    sql.exec('BEGIN IMMEDIATE');
    try{const r=fn();sql.exec('COMMIT');return r;}
    catch(e){sql.exec('ROLLBACK');throw e;}
  }
  const bump=()=>set('seq',Number(get('seq')||0)+1);
  const revision=()=>get('seq')||'0';
  function link(row,c,origin,strong){
    if(!row||!valid(c.spotify_id))throw Error('Некорректная пара');
    putLink.run(row.id,fingerprint(row),c.spotify_id,origin,Number.isFinite(c.automated_score)?c.automated_score:null,
      encode(strings(c.match_signals)),strong?1:0);
  }
  function ingest(db,rows,origin,digest,tracks=[]){
    if(!Array.isArray(rows)||rows.length>20000)throw Error('Неверная очередь');
    if(!Array.isArray(tracks)||tracks.length>20000)throw Error('Неверный список метаданных');
    if(seen.get(digest))return false;
    return tx(()=>{
      for(const t of tracks)if(valid(t.spotify_id)&&t.title&&t.artists?.length)
        putTrack.run(t.spotify_id,encode(metadata(t)));
      for(const row of rows){
        const src=db.sources.get(row.source_id);
        if(!src||row.replacement_url!==src.url||!Array.isArray(row.candidates))throw Error('Обновите каталог перед передачей кандидатов');
        if(row.source_duration_ms&&src.duration_ms&&src.duration_ms!==row.source_duration_ms)throw Error('Длительность замены изменилась');
        for(const c of row.candidates){
          if(!valid(c.spotify_id))throw Error('Некорректный Spotify ID');
          if(origin==='scanner'&&c.match_signals?.includes('client_match')){
            // A visible search row may lack duration. Do not downgrade a full scan.
            if(db.known.has(c.spotify_id)||vote.get(keyOf(src),c.spotify_id)||
              sql.prepare('SELECT 1 FROM links WHERE src=? AND ver=? AND id=?').get(src.id,fingerprint(src),c.spotify_id))continue;
          }
          putTrack.run(c.spotify_id,encode(metadata(c)));
          link(src,c,origin,c.strong===true);
        }
      }
      run.run(digest,Date.now(),origin);bump();return true;
    });
  }
  const results=path.join(root,'tools/scanner/results');
  const files=new Map();
  let warnings=0;
  function reports(db){
    warnings=0;
    if(!fs.existsSync(results))return;
    for(const dir of fs.readdirSync(results,{withFileTypes:true})){
      if(!dir.isDirectory()||!/^[a-zA-Z0-9]{22}-\d+$/.test(dir.name))continue;
      try{
        const names=['matches','catalog'].map(n=>path.join(results,dir.name,n+'.json'));
        const stat=names.map(n=>fs.lstatSync(n));
        if(stat.some(s=>!s.isFile()||s.size>64000000))throw Error();
        const sig=encode(stat.map(s=>[s.size,s.mtimeMs]));
        if(files.get(dir.name)===sig)continue;
        const text=names.map(n=>fs.readFileSync(n,'utf8').replace(/^\uFEFF/,''));
        const digest=hash(text.map(hash).join(':'));
        if(!seen.get(digest)){
          const [tracks,catalog]=text.map(x=>JSON.parse(x));
          const refs=new Map(catalog.map(x=>[x.source_id,x.records]));
          const ids=new Set(),dupes=new Set();
          for(const t of tracks)if(ids.has(t.spotify_id))dupes.add(t.spotify_id);else ids.add(t.spotify_id);
          const rows=[];
          for(const t of tracks){
            if(t.manual_id||t.recheck_required||!valid(t.spotify_id)||dupes.has(t.spotify_id)||t.uri!=='spotify:track:'+t.spotify_id)continue;
            for(const opt of t.candidates||[]){
              const src=db.sources.get(opt.source_id);
              if(!src||!refs.get(src.id)?.some(r=>r.url===src.url))continue;
              rows.push({source_id:src.id,replacement_url:src.url,candidates:[{...metadata(t),automated_score:opt.score,
                strong:t.automatic_status==='strong_candidate',match_signals:opt.flags}]});
            }
          }
          ingest(db,rows,'report',digest,tracks);
        }
        files.set(dir.name,sig);
      }catch{warnings++;}
    }
  }
  function reconcile(db){
    if(get('rules')===db.revision)return;
    tx(()=>{
      const first=!get('rules'),changed=new Set();
      for(const row of db.index){
        const prior=source.get(row.id),ver=fingerprint(row);
        if(prior?.ver===ver)continue;
        putSource.run(row.id,ver,first?'':prior?'changed':'new');
        changed.add(row.id);
      }
      if(!first&&changed.size){
        const engine=matcher.fromIndex(db.index);
        for(const record of sql.prepare('SELECT data FROM tracks').all()){
          const track=JSON.parse(record.data),found=matcher.find(track,engine);
          for(const hit of found.candidates)if(changed.has(hit.source_id)){
            link(db.sources.get(hit.source_id),{...track,automated_score:hit.score,match_signals:hit.flags},'rematch',found.status==='strong_candidate');
          }
        }
      }
      set('rules',db.revision);bump();
    });
  }
  function progress(db,body,role){
    const row=db.sources.get(body.source_id);
    if(!row||body.card!==keyOf(row))throw Error('Карточка устарела, обновите очередь');
    const id=body.id||'',d=body.decision;
    if(!d&&!body.clear){set('cursor',body.card);return;}
    const old=vote.get(body.card,id);
    const saved=old&&JSON.parse(old.data);
    if(body.clear){
      if(id||!saved||saved.decision_id!==body.clear)throw Error('Решение уже изменилось');
      sql.prepare('DELETE FROM votes WHERE card=? AND id=?').run(body.card,id);bump();return;
    }
    if(!d||d.source_id!==row.id||d.replacement_url!==row.url||typeof d.decision_id!=='string'||!d.decision_id||
      !Number.isFinite(Date.parse(d.reviewed_at))||!(id?valid(id)&&['confirmed','rejected','ambiguous'].includes(d.status):d.status==='no_spotify_match')||
      role==='spotify'&&d.status!=='rejected')throw Error('Неверное решение');
    if(saved?.decision_id===d.decision_id&&saved.status===d.status)return;
    if(saved&&saved.decision_id!==d.supersedes_decision_id)throw Error('Есть другое решение, обновите очередь');
    tx(()=>{
      if(id&&body.candidate?.spotify_id===id&&!sql.prepare('SELECT 1 FROM links WHERE src=? AND ver=? AND id=?').get(row.id,fingerprint(row),id)){
        putTrack.run(id,encode(metadata(body.candidate)));
        link(row,body.candidate,'review',false);
      }
      if(id&&!sql.prepare('SELECT 1 FROM links WHERE src=? AND ver=? AND id=?').get(row.id,fingerprint(row),id))
        throw Error('Нет кандидата для решения');
      const item={source_id:row.id,replacement_url:row.url,decision_id:d.decision_id,status:d.status,reviewed_at:d.reviewed_at};
      if(['unknown','available','region_unavailable'].includes(d.availability))item.availability=d.availability;
      if(!id)item.reason='not_found_after_search';
      if(saved)item.supersedes_decision_id=saved.decision_id;
      if(role==="review")set("cursor",body.card);
      putVote.run(body.card,id,encode(item));bump();
    });
  }
  function feed(db){
    const groups=new Map(),owners=new Map(),versions=new Map(),reviews=new Map();
    for(const {card,id,data} of sql.prepare('SELECT * FROM votes').all()){
      if(!reviews.has(card))reviews.set(card,{candidate_decisions:{}});
      if(id)reviews.get(card).candidate_decisions[id]=JSON.parse(data);
      else reviews.get(card).source_decision=JSON.parse(data);
    }
    for(const {id,ver,tag} of sql.prepare('SELECT * FROM sources').all())versions.set(id,{ver,tag});
    for(const r of db.index){
      const card=keyOf(r);
      groups.set(r.id,{schema:'spotify-track-review-queue',schema_version:1,record_type:'queue_item',
        queue_id:card,source_id:r.id,source_title:r.t,source_artists:r.a,source_duration_ms:r.duration_ms,
        replacement_url:r.url,candidates:[],categories:[],saved:reviews.get(card)});
    }
    const entries=new Map();
    for(const l of sql.prepare('SELECT links.*,tracks.data FROM links JOIN tracks USING(id) JOIN sources ON sources.id=links.src AND sources.ver=links.ver').all()){
      const group=groups.get(l.src);
      if(!group)continue;
      const k=l.src+':'+l.id;
      if(!entries.has(k)){
        const c={...JSON.parse(l.data),match_signals:[]};
        entries.set(k,c);group.candidates.push(c);
      }
      const c=entries.get(k);
      if(l.strong)c.strong=true;
      if(l.score!=null)c.automated_score=Math.max(c.automated_score||0,l.score);
      c.match_signals=[...new Set([...c.match_signals,l.origin,...JSON.parse(l.flags)])];
      if(group.saved?.candidate_decisions[l.id]?.status==='rejected')continue;
      if(!owners.has(l.id))owners.set(l.id,new Set());
      owners.get(l.id).add(l.src);
    }
    for(const rule of db.rules){
      if(rule.status==='Не совпадает')continue;
      const group=groups.get(rule.yandex_id);
      group.categories=['verified'];
      if(!entries.has(rule.yandex_id+':'+rule.spotify_id))group.candidates.push({
        ...metadata({spotify_id:rule.spotify_id,title:rule.spotify_title,artists:rule.artists}),match_signals:['published']});
    }
    for(const group of groups.values()){
      const tags=group.categories,known=tags.includes('verified');
      const saved=group.saved,tag=versions.get(group.source_id).tag;
      if(tag&&!saved)tags.push(tag);
      for(const c of group.candidates){
        const id=c.spotify_id,rule=db.known.get(id),status=saved?.candidate_decisions[id]?.status;
        if(rule?.status==='Не совпадает'||status==='rejected'){if(rule?.yandex_id===group.source_id&&status==='rejected')tags.push('conflict');c.rank=5;continue;}
        if(rule?.yandex_id===group.source_id){c.rank=4;continue;}
        if(status==='confirmed')tags.push('pending');
        if(rule||owners.get(id)?.size>1||c.match_signals.includes('id_conflict')){
          if(!c.match_signals.includes('id_conflict'))c.match_signals.push('id_conflict');
          tags.push('conflict');c.rank=3;continue;
        }
        if(status==='confirmed'){c.rank=2;continue;}
        if(status==='ambiguous'||saved?.source_decision){tags.push('conflict');c.rank=3;continue;}
        tags.push(known?'extra':'ready');
        if(c.match_signals.includes('approximate'))tags.push('approximate');
        if(c.strong)tags.push('strong');
        c.rank=c.strong?0:1;
      }
      if(!known&&!tags.some(t=>['pending','ready','conflict'].includes(t)))
        tags.push(saved?.source_decision?'reviewed':'missing');
      if(saved)tags.push('reviewed');
      group.categories=[...new Set(tags)];
      group.candidates.sort((a,b)=>a.rank-b.rank||(b.automated_score||0)-(a.automated_score||0));
      group.candidates=group.candidates.filter(c=>c.rank!==5||saved?.candidate_decisions[c.spotify_id]);
    }
    suggestLocal(db,groups);
    const rows=[...groups.values()];
    const counts={};
    for(const row of rows)for(const tag of row.categories)counts[tag]=(counts[tag]||0)+1;
    return {rows,counts,cursor:get('cursor'),seq:revision(),warnings:warnings+external.errors};
  }
  function reject(db,body){
    const d=body.decisions?.[0],row=body.rows?.[0],src=db.sources.get(d?.source_id);
    if(!src||d.status!=='rejected'||row?.source_id!==src.id||d.spotify_ids?.[0]!==row.candidates?.[0]?.spotify_id||
      encode(row.version)!==encode(src.v||[])||row.duration_ms!==src.duration_ms)throw Error('Устаревшая пара');
    reconcile(db);
    ingest(db,[row],'scanner',hash(encode(row)));
    progress(db,{source_id:src.id,id:d.spotify_ids[0],card:keyOf(src),decision:d},'spotify');
  }
  return {revision,feed,progress,reject,close:()=>sql.close(),
    refresh(db){reconcile(db);reports(db);refreshMetadata();},
    sync(db){
      reconcile(db);reports(db);refreshMetadata();
      if(!lastFeed||lastFeed.seq!==revision()||lastFeed.warnings!==warnings+external.errors)lastFeed=feed(db);
      return {...lastFeed,cursor:get('cursor')};
    },
    ingest(db,rows,origin,tracks=[]){reconcile(db);return ingest(db,rows,origin,hash(origin+encode([rows,tracks])),tracks);}};
}
module.exports={openQueue,keyOf};
