// Offline comparison only. Never write data/ or infer review from scores.
'use strict';
const fs=require('node:fs'),path=require('node:path');
function prepare(draft,decisions,index,rules){
  const fail=why=>{throw Error(why);};
  if(draft?.format!=='anticensor-review-draft-v1'||!Array.isArray(draft.proposed)||!draft.proposed.length||
     !Array.isArray(draft.blocked)||draft.blocked.length)fail('Нужен черновик без блокировок');
  const rows=new Map(index.map(t=>[t.id,t])),known=new Map(rules.map(r=>[r.spotify_id,r]));
  if(rows.size!==index.length||known.size!==rules.length)fail('Повторы в действующей базе');
  const byId=new Map(), additions=[];
  for(const d of decisions){
    if(!d?.decision_id||d.schema!=='spotify-track-review-decisions'||d.record_type!=='decision'||d.schema_version!==1||
       !Array.isArray(d.spotify_ids))fail('Неизвестная строка решений');
    if(byId.has(d.decision_id)&&JSON.stringify(byId.get(d.decision_id))!==JSON.stringify(d))fail('Разные решения с одним ID');
    byId.set(d.decision_id,d);
  }
  for(const entry of draft.proposed){
    const r=entry.rule, id=r.spotify_id, source=r.yandex_id, row=rows.get(source), d=byId.get(entry.decision_id);
    if(typeof id!=='string'||!/^[A-Za-z0-9]{22}$/.test(id)||typeof source!=='string'||!/^\d+$/.test(source)||
       r.status!=='verified_review'||!row||known.has(id))fail('Повтор, запрет или неизвестная пара '+id);
    if(!d||d.scope!=='candidate'||d.status!=='confirmed'||d.source_id!==source||d.spotify_ids.length!==1||
       d.spotify_ids[0]!==id||!Number.isFinite(Date.parse(d.reviewed_at)))fail('Нет явного подтверждения '+id);
    if(row.url!==d.replacement_url||row.url!==entry.replacement_url||row.duration_ms!==entry.duration_ms||
       JSON.stringify(row.v||[])!==JSON.stringify(entry.version))fail('Сменился источник, время или версия '+source);
    for(const other of byId.values()){
      if(other.source_id===source&&(other.scope==='source'||other.spotify_ids.includes(id)&&other.status!=='confirmed')||
         other.source_id!==source&&other.status==='confirmed'&&other.spotify_ids.includes(id))fail('Спорное решение '+id);
    }
    const rule={spotify_id:id,spotify_title:typeof r.spotify_title==='string'&&r.spotify_title.trim()?r.spotify_title:row.t,
      artists:Array.isArray(r.artists)&&r.artists.length&&r.artists.every(a=>typeof a==='string')?r.artists:row.a,
      yandex_id:source,status:'verified_review'};
    additions.push(rule);known.set(id,rule);
  }
  return {format:'anticensor-rule-preview-v1',original_count:rules.length,additions,
    resulting_count:rules.length+additions.length};
}
if(require.main===module){
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error('node tools/scanner/prepare-rules.cjs draft.json decisions.jsonl');
  const text=file=>fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').trim();
  const data=name=>JSON.parse(text(path.join(__dirname,'../../data',name+'.json')));
  const preview=prepare(JSON.parse(text(args[0])),text(args[1]).split(/\r?\n/).filter(x=>x.trim()).map(s=>JSON.parse(s)),data('merged'),data('spotify-matches'));
  const dir=path.join(__dirname,'results');
  fs.mkdirSync(dir,{recursive:true});
  const file=path.join(dir,'rules-preview-'+Date.now()+'.json');
  fs.writeFileSync(file,JSON.stringify(preview,null,2)+'\n',{flag:'wx'});
  console.log('Новых пар для ручного просмотра: '+preview.additions.length+'. База не изменена. '+file);
}
module.exports={prepare};
