'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {prepare}=require('../scanner/prepare-rules.cjs');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const json=bytes=>JSON.parse(bytes.toString().replace(/^\uFEFF/,''));
const bytes=obj=>Buffer.from(JSON.stringify(obj)+'\n');
function check(ok,msg){if(!ok)throw Error(msg);}
function atomic(file,data){
  const tmp=file+'.'+crypto.randomUUID()+'.tmp';
  try {
    fs.writeFileSync(tmp,data,{flag:'wx',flush:true});
    check(hash(fs.readFileSync(tmp))===hash(data),'Повреждена временная копия');
    fs.renameSync(tmp,file);
  } finally {fs.rmSync(tmp,{force:true});}
}
function snapshot(root){
  const read=name=>fs.readFileSync(path.join(root,'data',name+'.json'));
  const original=read('spotify-matches'), catalog=read('merged');
  const index=json(catalog),rules=json(original);
  const sources=new Map(index.map(r=>[r.id,r])),known=new Map(rules.map(r=>[r.spotify_id,r]));
  check(index.length && sources.size===index.length && known.size===rules.length &&
    rules.every(r=>sources.has(r.yandex_id) && /^[A-Za-z0-9]{22}$/.test(r.spotify_id)),'Ошибка действующей базы');
  return {original,index,rules,known,sources,revision:hash(hash(catalog)+hash(original))};
}
function validate(db,payload){
  const {decisions,rows}=payload;
  check(Array.isArray(decisions)&&decisions.length>0&&Array.isArray(rows),'Нет решений или очереди');
  const byId=new Map(), pairs=new Map(),seen=new Map();
  for(const row of rows){
    check(Array.isArray(row.candidates),'Нет кандидатов');
    for(const c of row.candidates){
      const key=JSON.stringify([row.source_id,row.replacement_url,c.spotify_id]);
      check(!c.match_signals?.includes('id_conflict'),'Конфликт кандидатов');
      pairs.set(key,{c,row});
    }
  }
  for(const d of decisions){
    check(d?.schema==='spotify-track-review-decisions'&&d.schema_version===1&&d.record_type==='decision'&&
      typeof d.decision_id==='string'&&d.decision_id.trim()&&Number.isFinite(Date.parse(d.reviewed_at))&&
      Array.isArray(d.spotify_ids)&&typeof d.source_id==='string'&&/^\d+$/.test(d.source_id)&&
      (d.scope==='candidate'&&['confirmed','rejected','ambiguous'].includes(d.status)&&d.spotify_ids.length===1&&
       typeof d.spotify_ids[0]==='string'&&/^[A-Za-z0-9]{22}$/.test(d.spotify_ids[0])||
       d.scope==='source'&&d.status==='no_spotify_match'&&!d.spotify_ids.length),'Неверный формат решения');
    check(!byId.has(d.decision_id)||JSON.stringify(byId.get(d.decision_id))===JSON.stringify(d),'Конфликт decision_id');
    check(!d.supersedes_decision_id || (typeof d.supersedes_decision_id==='string'&&d.supersedes_decision_id!==d.decision_id),'Ошибка пересмотра');
    byId.set(d.decision_id,d);
  }
  const proposed=[];
  let duplicates=0;
  for(const d of byId.values()){
    // A submission must contain the current snapshot, never both sides of a revision.
    check(!byId.has(d.supersedes_decision_id),'Оставьте только последнее решение по паре');
    if(d.status!=='confirmed')continue;
    const id=d.spotify_ids[0],src=db.sources.get(d.source_id),old=db.known.get(id);
    const match=pairs.get(JSON.stringify([d.source_id,d.replacement_url,id]));
    check(src && match && src.url===d.replacement_url && src.url.endsWith('/'+src.id) &&
      /^https:\/\/raw\.githubusercontent\.com\/(?:Hazzz895\/FckCensorData|fcensor-data\/FkCensorData(?:_\d+)?)\/(?:refs\/heads\/)?main\/tracks\/\d+$/i.test(src.url),
      'Изменилась ссылка или отсутствует кандидат. Проверьте очередь');
    const {row,c}=match;
    check(JSON.stringify(src.v||[])===JSON.stringify(row.version)&&
      (src.duration_ms??null)===(row.duration_ms??null)&&src.t===row.source_title&&
      JSON.stringify(src.a)===JSON.stringify(row.source_artists),'Изменились данные или версия замены');
    check(!old||(old.yandex_id===src.id&&old.status!=='Не совпадает'),'Другая привязка или запрет в базе');
    check(!seen.has(id)||seen.get(id)===src.id,'Два источника у одного Spotify ID');
    check(![...byId.values()].some(o=>o.source_id===src.id&&o.status!=='confirmed'&&
      (o.scope==='source'||o.spotify_ids.includes(id))),'Противоречащие решения');
    if(old||seen.has(id)){duplicates++;continue;}
    seen.set(id,src.id);
    const text=x=>typeof x==='string'&&x.trim().length>0&&x.length<=500;
    proposed.push({decision_id:d.decision_id,replacement_url:src.url,version:src.v||[],duration_ms:src.duration_ms,
      rule:{spotify_id:id,yandex_id:src.id,status:'verified_review',spotify_title:text(c.title)?c.title:src.t,
        artists:Array.isArray(c.artists)&&c.artists.length&&c.artists.every(text)?c.artists:src.a}});
  }
  const draft={format:'anticensor-review-draft-v1',proposed,blocked:[]};
  const additions=proposed.length?prepare(draft,decisions,db.index,db.rules).additions:[];
  return {additions,duplicates};
}

function store(root,home,deployer){
  const file=path.join(root,'data/spotify-matches.json');
  const lock=path.join(root,'tools/scanner/results/review.lock');
  fs.mkdirSync(path.dirname(lock),{recursive:true});
  fs.mkdirSync(home,{recursive:true});
  let busy=false;
  async function commit(body,mode){
    check(!busy,'Запись занята. Повторите позднее');
    try{fs.writeFileSync(lock,String(process.pid),{flag:'wx'});}catch{throw Error('Занято другой проверкой. Проверьте review.lock');}
    busy=true;
    try{
      const db=snapshot(root);
      const install=mode==='install';
      if(mode!=='single')check(db.revision===body.revision,'База обновлена. Сверьте решения ещё раз');
      if(mode==='single')check(body.decisions?.length===1&&body.decisions[0].status==='confirmed','Нужно одно подтверждение');
      const {additions,duplicates}=install?{additions:[],duplicates:0}:validate(db,body);
      const ledger=path.join(home,'receipts.json');
      const receipts=fs.existsSync(ledger)?json(fs.readFileSync(ledger)):{};
      for(const d of install?[]:body.decisions){
        const key=hash(d.decision_id);
        const fingerprint=hash(JSON.stringify([d.scope,d.status,d.source_id,d.spotify_ids,d.replacement_url,d.reviewed_at,d.supersedes_decision_id||'']));
        check(!receipts[key]||receipts[key]===fingerprint,'Этот decision_id уже использован для другого решения');
        if(d.status==='confirmed')receipts[key]=fingerprint;
      }
      if(mode==='review')check(body.expected===additions.length,'Изменился предпросмотр');
      if(!install&&!additions.length)return {added:0,duplicates,installed:false,revision:db.revision};
      const next=install?db.original:bytes([...db.rules,...additions]);
      const folder=path.join(home,'backup-'+Date.now()+'-'+crypto.randomUUID());
      fs.mkdirSync(folder);
      const backup=path.join(folder,'spotify-matches.json');
      fs.writeFileSync(backup,db.original,{flag:'wx',flush:true});
      check(hash(fs.readFileSync(backup))===hash(db.original),'Резервная копия повреждена');
      const release=mode==='single'?null:await deployer(folder,next);
      check(snapshot(root).revision===db.revision,'База изменилась при сборке');
      if(!install)atomic(file,next);
      try{
        if(release)await release.apply();
        check(hash(fs.readFileSync(file))===hash(next),'Правила изменены другой программой');
        if(!install)atomic(ledger,bytes(receipts));
      }catch(e){
        let restored=true;
        try{if(release)await release.rollback();}catch{restored=false;}
        if(!install&&hash(fs.readFileSync(file))===hash(next))atomic(file,db.original);
        else if(!install)restored=false;
        throw Error(restored?'Установка не удалась. Изменения отменены.':'Нужна ручная проверка резервной копии '+path.basename(folder));
      }
      return {added:additions.length,duplicates,installed:!!release,revision:snapshot(root).revision,backup:path.basename(folder)};
    }finally{busy=false;fs.unlinkSync(lock);}
  }
  return {commit,read:()=>snapshot(root),get busy(){return busy;}};
}
module.exports={store,validate,hash,atomic};
