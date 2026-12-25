// Local only. No Spotify credentials, audio downloads, or writes to data/.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {run,find,catalog,parseReadme} = require('./engine.js');
const dir = path.join(__dirname, 'results');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const uniq = list => [...new Set(list.filter(Boolean))];
function csv(rows,db) {
  const cell=v=>{
    const value=String(v??'');
    return '"'+(/^[\s]*[=+@-]/.test(value)?"'":'')+value.replace(/"/g,'""')+'"';
  };
  const header=['Позиция','Spotify ID','Название','Артисты','Альбом','Доступен','Статус','ID из ручной базы',
    'Ручное решение','Название по ручному ID','Артисты по ручному ID','Первый кандидат','Возможно внутренний ID кандидата',
    'Название кандидата','Артисты кандидата','Источники кандидата','Разница мс','Флаги кандидата','Все кандидаты',
    'Только артист и время (для прослушивания)'];
  const lines=rows.map(t=>{
    const c=t.candidates[0], records=db.byId.get(c?.source_id)?.records||[];
    const manual=db.byId.get(t.manual_id)?.records||[];
    return [t.position,t.spotify_id,t.title,t.artists.join(', '),t.album,t.playable,t.status,t.manual_id,
      t.manual_status,uniq(manual.flatMap(r=>r.titles)).join(' / '),uniq(manual.flatMap(r=>r.artists)).join(', '),
      c?.source_id,db.byId.get(c?.source_id)?.possible_internal_id,
      uniq(records.flatMap(r=>r.titles)).join(' / '),uniq(records.flatMap(r=>r.artists)).join(', '),
      uniq(records.map(r=>r.source)).join(', '),c?.delta_ms,c?.flags.join(', '),t.candidates.map(x=>x.source_id).join(' | '),
      t.duration_hints?.map(h=>h.source_id).join(' | ')];
  });
  return '\uFEFF'+[header,...lines].map(row=>row.map(cell).join(';')).join('\r\n')+'\r\n';
}
if (require.main===module) {
  const pattern=/^[A-Za-z0-9]{22}-\d+\.json$/;
  const name=process.argv[2] ?? fs.readdirSync(dir).filter(f=>pattern.test(f))
    .sort((a,b)=>parseInt(b.slice(23))-parseInt(a.slice(23)))[0];
  if (!pattern.test(name||'')) throw Error('Expected <playlist-id>-<timestamp>.json in results/');
  const scan=read(path.join(dir,name));
  if (scan.playlist_id!==name.slice(0,22)) throw Error('Playlist ID mismatch');
  const aliases=path.join(dir,'aliases.json');
  const db=catalog(read(path.join(dir,'sources.json')),fs.existsSync(aliases)?read(aliases):[],
    read(path.join(__dirname,'../../data/merged.json')));
  const manual=read(path.join(__dirname,'../../data/spotify-matches.json'));
  const report=run(scan,db,manual);
  const out=path.join(dir,name.slice(0,-5));
  fs.mkdirSync(out,{recursive:true});
  const write=(file,obj)=>fs.writeFileSync(path.join(out,file),JSON.stringify(obj,null,2)+'\n');
  write('catalog.json',[...db.byId.values()]);
  write('matches.json',report.rows);
  write('unavailable.json',report.unavailable);
  write('summary.json',report.summary);
  fs.writeFileSync(path.join(out,'matches.csv'),csv(report.rows,db));
  fs.writeFileSync(path.join(out,'unavailable.csv'),csv(report.unavailable,db));
  console.log(JSON.stringify(report.summary,null,2));
}
module.exports={run,find,catalog,parseReadme,csv};
