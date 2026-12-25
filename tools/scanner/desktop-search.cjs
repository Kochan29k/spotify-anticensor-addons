'use strict';
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {randomUUID}=require('node:crypto'),{execFile}=require('node:child_process');
const {store,hash,atomic}=require('../author/store.cjs'),{openQueue}=require('../author/queue.cjs');
const {backup,DatabaseSync}=require('node:sqlite');
const matcher=require('./engine.js');
const root=path.resolve(__dirname,'../..'),home=path.join(process.env.LOCALAPPDATA||'', 'AntiCensorAuthor');
const dir=path.join(home,'desktop-run'),saved=path.join(dir,'original.js'),state=path.join(dir,'stage.hash');
const cli=path.join(process.env.LOCALAPPDATA||'','spicetify','spicetify.exe');
const installed=path.join(path.dirname(cli),'Extensions','AntiCensor.js');
const live=path.join(process.env.APPDATA||'','Spotify/Apps/xpui/extensions/AntiCensor.js');
const digest=f=>hash(fs.readFileSync(f));
const apply=()=>new Promise((yes,no)=>execFile(cli,['--bypass-admin','apply'],{windowsHide:true,timeout:90000},err=>err?no(Error('Spicetify apply failed')):yes()));
async function restore(){
  if(!fs.existsSync(state))return;
  const {original,staged,pid}=JSON.parse(fs.readFileSync(state));
  if(pid&&pid!==process.pid){
    try{process.kill(pid,0);throw Error('Desktop search is running');}catch(e){if(e.code!=='ESRCH')throw e;}
  }
  if(digest(saved)!==original||![original,staged].includes(digest(installed)))throw Error('Extension changed. Check original.js');
  atomic(installed,fs.readFileSync(saved));
  await apply();
  if(digest(live)!==original)throw Error('Failed to restore Spotify');
  fs.unlinkSync(state);
  console.log('Restored original extension');
}
const file=r=>path.join(dir,r.queue_id+'.json');
function validate(items){
  if(!Array.isArray(items)||items.length>24)throw Error('Invalid search result');
  return items.map(t=>{
    if(typeof t?.spotify_id!=='string'||!/^[a-zA-Z0-9]{22}$/.test(t.spotify_id)||typeof t.title!=='string'||!t.title.trim()||
       !Array.isArray(t.artists)||!t.artists.length||!t.artists.every(a=>typeof a==='string'&&a.trim()))throw Error('Invalid track');
    return {spotify_id:t.spotify_id,title:t.title,artists:t.artists,
      duration_ms:Number.isSafeInteger(t.duration_ms)&&t.duration_ms>0?t.duration_ms:undefined};
  });
}
// Only keep candidates tied to their own search and to the current source version.
function proposals(db,feed,records){
  const searches=new Map(),metadata=[];
  for(const r of feed.rows){
    if(!r.categories.includes('missing'))continue;
    const items=records.get(r.queue_id);
    if(!items)continue;
    const ids=new Set();
    for(const t of validate(items)){
      ids.add(t.spotify_id);metadata.push(t);
    }
    searches.set(r.source_id,ids);
  }
  const result=require('../author/offline.cjs').suggest(db,feed,metadata,new Map());
  const rows=[];
  for(const row of result.rows){
    const possible=row.candidates.filter(t=>searches.get(row.source_id)?.has(t.spotify_id));
    const primary=possible.filter(t=>!t.match_signals.some(f=>['artist_duration','title_duration','partial_title'].includes(f)));
    const candidates=(primary.length?primary:possible).sort((a,b)=>b.automated_score-a.automated_score)
      .slice(0,primary.length?6:3).map(c=>({...c,strong:c.match_signals.includes('strong_candidate')}));
    if(candidates.length)rows.push({...row,candidates});
  }
  return rows;
}
async function run(){
  if(!process.env.LOCALAPPDATA||!process.env.APPDATA)throw Error('Windows desktop required');
  const allowed=new Set(['--restore','--title','--preview','--import']);
  if(process.argv.slice(2).some(x=>!allowed.has(x)))throw Error('Unknown search option');
  if(process.argv.includes('--restore'))return restore();
  fs.mkdirSync(dir,{recursive:true});
  if(fs.existsSync(state))throw Error('Pending job. Restore it before restarting.');
  const db=store(root,home).read(),q=openQueue(home,root);
  const feed=q.sync(db);
  const gaps=feed.rows.filter(r=>r.categories.includes('missing'));
  q.close();
  const titleOnly=process.argv.includes('--title');
  const output=r=>titleOnly?file(r).replace(/\.json$/,'.title.json'):file(r);
  const query=r=>titleOnly?r.source_title.trim():(r.source_title+' '+r.source_artists[0]).replace(/\s+/g,' ').trim();
  if(process.argv.includes('--import')||process.argv.includes('--preview')){
    const records=new Map();
    for(const r of gaps){
      if(!fs.existsSync(output(r)))continue;
      const info=JSON.parse(fs.readFileSync(output(r)));
      if(info.card!==r.queue_id)continue;
      records.set(info.card,info.tracks);
    }
    const rows=proposals(db,feed,records);
    console.log('Reports',records.size,'suggestions',rows.length,'pairs',rows.flatMap(r=>r.candidates).length,
      'strong',rows.filter(r=>r.candidates.some(c=>c.strong)).length);
    if(!rows.length||process.argv.includes('--preview'))return;
    const source=new DatabaseSync(path.join(home,'queue.sqlite'),{readOnly:true});
    try{await backup(source,path.join(dir,'before-'+Date.now()+'.sqlite'));}finally{source.close();}
    const queue=openQueue(home,root);
    try{
      const prior=queue.sync(db);
      if(prior.seq!==feed.seq||store(root,home).read().revision!==db.revision)throw Error('Queue changed, retry');
      queue.ingest(db,rows,'desktop');
      const after=queue.sync(db);
      console.log('New cards',rows.length,'missing',prior.counts.missing,after.counts.missing,'verified',after.counts.verified);
    }finally{queue.close();}
    return;
  }
  const jobs=gaps.filter(r=>!fs.existsSync(output(r))||!JSON.parse(fs.readFileSync(output(r))).tracks.length);
  console.log('Missing',gaps.length,'remaining',jobs.length);
  if(!jobs.length)return;
  if(fs.existsSync(path.join(root,'tools/scanner/results/review.lock')))throw Error('A build is active');
  const original=digest(installed);
  if(original!==digest(live)||original!==digest(path.join(root,'extensions/AntiCensor.js')))throw Error('Extension mismatch');
  const token='/'+randomUUID(),index=matcher.fromIndex(db.index);
  let ownsStage=false,done,position=0,hits=0,empty=0,connected=false,timeout;
  const finished=new Promise(resolve=>done=resolve);
  const touch=()=>{clearTimeout(timeout);timeout=setTimeout(()=>done('idle'),90000);};
  const server=http.createServer(async(req,res)=>{
    if(req.headers.origin!=='https://xpui.app.spotify.com'||req.url!==token)return res.writeHead(403).end();
    res.setHeader('Access-Control-Allow-Origin',req.headers.origin);
    res.setHeader('Access-Control-Allow-Private-Network','true');
    if(req.method==='OPTIONS')return res.writeHead(204,{'Access-Control-Allow-Methods':'POST'}).end();
    if(req.method!=='POST')return res.writeHead(405).end();
    try{
      let raw='';
      req.setEncoding('utf8');
      for await(const part of req){raw+=part;if(raw.length>100000)throw Error();}
      const body=JSON.parse(raw);
      touch();
      const stop=why=>{res.end('{}');done(why);};
      if(body.error)return stop(['interrupted','navigation','stopped','timeout','limited'].includes(body.error)?body.error:'client');
      if(body.ready){if(connected)return res.end('{}');connected=true;console.log('Connected');}
      else{
        if(body.number!==position||!connected)throw Error();
        const r=jobs[position],tracks=validate(body.tracks);
        const matches=tracks.filter(t=>matcher.find(t,index).candidates.some(c=>c.source_id===r.source_id)).length;
        if(matches)hits++;
        empty=tracks.length?0:empty+1;
        atomic(output(r),Buffer.from(JSON.stringify({card:r.queue_id,tracks})));
        console.log(++position,'rows',Number(body.rows),'titles',Number(body.titles),'ids',Number(body.ids),'saved',tracks.length,'matches',matches);
        if(empty>=3)return stop('no results');
        if(!titleOnly&&position===3&&!hits)return stop('check pilot');
      }
      if(position>=jobs.length)return stop('complete');
      res.end(JSON.stringify({query:query(jobs[position]),number:position}));
    }catch{res.writeHead(400).end();done('invalid response');}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{
    const endpoint='http://127.0.0.1:'+server.address().port+token;
    const client=fs.readFileSync(path.join(__dirname,'desktop-search.js'),'utf8').replace('null); // LOCAL_DESKTOP_JOB',JSON.stringify(endpoint)+');');
    const base=fs.readFileSync(installed),data=Buffer.concat([base,Buffer.from('\n;'+client+'\n')]);

    if(digest(installed)!==original||hash(base)!==original)throw Error('Extension changed during setup');
    fs.writeFileSync(state,JSON.stringify({original,staged:hash(data),pid:process.pid}),{flag:'wx',flush:true});
    atomic(saved,base);
    ownsStage=true;
    atomic(installed,data);
    touch();
    await apply();
    console.log('Result',await finished,'processed',position,'hits',hits);
  }finally{
    clearTimeout(timeout);server.close();
    await new Promise(r=>setTimeout(r,1500));
    if(ownsStage)await restore();
  }
}
module.exports={proposals,validate};
if(require.main===module)run().catch(err=>{console.error(err.message);process.exitCode=1;});
