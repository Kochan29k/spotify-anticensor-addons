'use strict';
// Local metadata only. Never modify the source database, votes or published rules.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {DatabaseSync,backup}=require('node:sqlite');

const {store}=require('./store.cjs');
const matcher=require('../scanner/engine.js');

const names=require('../scanner/review/names.js');
function hints(t,index){
  const artists=new Set(t.artists.map(names.loose).filter(Boolean));
  const title=names.loose(t.title);
  const ids=new Set(index.byTitle.get(matcher.norm(t.title))||[]);
  for(const a of t.artists)for(const key of names.keys(a))
    for(const id of index.byCredit.get(key)||[])ids.add(id);
  const out=[];
  for(const id of ids){
    const r=index.byId.get(id).records[0],target=names.loose(r.titles[0]);
    const same=title&&target===title;
    const artist=r.artists.some(a=>artists.has(names.loose(a)));
    const delta=Math.abs(t.duration_ms-r.duration_ms);
    if(artist&&delta<=6000){
      out.push({source_id:id,delta_ms:delta,flags:['artist_duration'],score:Math.round(32-delta/250)});
    }else if(same&&title.length>=5&&delta<=1500){
      out.push({source_id:id,delta_ms:delta,flags:['title_duration'],score:22});
    }else if(artist&&Math.min(title.length,target.length)>=6&&(title.includes(target)||target.includes(title))&&
        (!Number.isFinite(delta)||delta<=10000)){
      out.push({source_id:id,delta_ms:Number.isFinite(delta)?delta:null,flags:['partial_title'],score:27});
    }
  }
  return out;
}

function suggest(db,feed,metadata,cache){
  const pool=new Map(),ambiguous=new Set(),taken=new Set(db.known.keys());
  const gaps=new Map();
  for(const r of feed.rows){
    for(const c of r.candidates){
      if(r.saved?.candidate_decisions?.[c.spotify_id]?.status!=='rejected')taken.add(c.spotify_id);
    }
    for(const [id,d] of Object.entries(r.saved?.candidate_decisions||{}))if(d.status!=='rejected')taken.add(id);
    if((r.categories.includes('missing')||cache&&r.categories.includes('pending')&&r.candidates.some(c=>c.match_signals?.includes('offline')))&&!r.saved?.source_decision)gaps.set(r.source_id,r);
  }
  if(!gaps.size&&cache)return {rows:[]};
  for(const t of metadata){
    const id=t?.spotify_id;
    if(typeof id!=='string'||!/^[A-Za-z0-9]{22}$/.test(id)||typeof t.title!=='string'||!t.title.trim()||
       !Array.isArray(t.artists)||!t.artists.length||!t.artists.every(a=>typeof a==='string'&&a.trim()))continue;
    const entry={spotify_id:id,title:t.title,artists:t.artists,album:typeof t.album==='string'?t.album:''};
    if(Number.isSafeInteger(t.duration_ms)&&t.duration_ms>0)entry.duration_ms=t.duration_ms;
    const prior=pool.get(id);
    if(prior&&(matcher.norm(prior.title)!==matcher.norm(entry.title)||
      matcher.norm(prior.artists[0])!==matcher.norm(entry.artists[0])||
      Math.abs(prior.duration_ms-entry.duration_ms)>1500))ambiguous.add(id);
    if(!prior||(!prior.duration_ms&&entry.duration_ms))pool.set(id,entry);
  }
  const index=matcher.fromIndex(db.index),rows=new Map(),possible=new Set(),unique=new Set(),strong=new Set();
  // assess() requires either the normalized title, a common credit or
  // an equivalent primary artist. Still run the full index for competing IDs.
  const wanted=cache&&matcher.fromIndex(db.index.filter(r=>gaps.has(r.id)));
  const relevant=t=>wanted.byTitle.has(matcher.norm(t.title))||t.artists.some(a=>
    wanted.byArtist.has(matcher.norm(a))||names.keys(a).some(k=>wanted.byCredit.has(k)));
  let pairs=0;
  for(const [id,t] of pool){
    if(db.known.has(id)||cache&&(taken.has(id)||ambiguous.has(id)))continue;
    const key=cache&&JSON.stringify(t);
    let hit=cache?.get(key);
    if(!hit){
      if(cache&&!relevant(t))continue;
      hit=matcher.find(t,index);
      if(cache){
        if(!hit.candidates.length)hit.near=hints(t,index);
        cache.set(key,hit);
      }
    }
    const options=cache&&!hit.candidates.length?
      hit.near:hit.candidates;
    for(const c of options){
      const r=gaps.get(c.source_id);
      if(!r)continue;
      possible.add(r.source_id);
      if(taken.has(id)||ambiguous.has(id)||r.saved?.candidate_decisions?.[id])continue;
      const shared=options.length>1;
      if(!shared)unique.add(r.source_id);
      const approximate=shared||c.delta_ms===null||c.delta_ms>3000||
        c.flags.some(f=>!['credits','artist_spelling','spelling','transliteration'].includes(f));
      if(approximate&&!cache)continue;
      const flags=['offline',...c.flags];
      if(cache&&c.flags.includes('artist_duration')&&c.delta_ms>4000)flags.push('wide_duration');
      if(cache){
        if(approximate)flags.push('approximate');
        if(shared)flags.push('multiple_sources');
        if(hit.status==='strong_candidate')flags.push('strong_candidate');
      }
      if(!rows.has(r.source_id))rows.set(r.source_id,{
        schema:'spotify-track-review-queue',schema_version:1,record_type:'queue_item',
        queue_id:'offline-'+r.queue_id,source_id:r.source_id,source_title:r.source_title,
        source_artists:r.source_artists,source_duration_ms:r.source_duration_ms,replacement_url:r.replacement_url,candidates:[]
      });
      if(hit.status==='strong_candidate')strong.add(r.source_id);
      rows.get(r.source_id).candidates.push({...t,spotify_url:'https://open.spotify.com/track/'+id,
        availability:'unknown',automated_score:c.score,match_signals:flags});
      pairs++;
    }
  }
  return {summary:{tracks:pool.size,missing:gaps.size,possible:possible.size,unique:unique.size,
    suggested:rows.size,strong:strong.size,pairs},rows:[...rows.values()]};
}

function readReports(root){
    let reports=0,errors=0;const tracks=[];
    for(const project of [root,path.resolve(root,'../SpotifyTrackReview')]){
      const base=path.join(project,'tools/spotify-api-checkup/results');
      if(!fs.existsSync(base))continue;
      for(const folder of fs.readdirSync(base,{withFileTypes:true})){
        if(!folder.isDirectory())continue;
        const file=path.join(base,folder.name,'review.jsonl');
        if(!fs.existsSync(file))continue;
        try{
          const stat=fs.lstatSync(file);
          if(!stat.isFile()||stat.size>64000000)throw Error();
          const records=fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'').split(/\r?\n/).filter(l=>l.trim()).map(JSON.parse);
          for(const r of records)if(Array.isArray(r?.candidates))for(const c of r.candidates)tracks.push(c);
          reports++;
        }catch{errors++;}
      }
    }
    return {tracks,reports,errors};
}

async function run(root,home){
  const dest=fs.mkdtempSync(path.join(os.tmpdir(),'ac-offline-'));
  let source,q;
  try{
    source=new DatabaseSync(path.join(home,'queue.sqlite'),{readOnly:true});
    await backup(source,path.join(dest,'queue.sqlite'));
    const db=store(root,dest).read();
    q=require("./queue.cjs").openQueue(dest,root,{automatic:false});
    const feed=q.sync(db);
    const data=new DatabaseSync(path.join(dest,'queue.sqlite'),{readOnly:true});
    let tracks;
    try{tracks=data.prepare('SELECT data FROM tracks').all().map(r=>JSON.parse(r.data));}finally{data.close();}
    const {tracks:cached,reports,errors}=readReports(root);
    tracks=tracks.concat(cached);
    const result=suggest(db,feed,tracks);
    return {...result,summary:{...result.summary,reports,errors:errors+feed.warnings}};
  }finally{
    q?.close();source?.close();
    if(path.dirname(dest)===path.resolve(os.tmpdir())&&path.basename(dest).startsWith('ac-offline-'))
      fs.rmSync(dest,{recursive:true,maxRetries:5,retryDelay:150});
  }
}
if(require.main===module){
  const home=path.join(process.env.LOCALAPPDATA,'AntiCensorAuthor');
  run(path.resolve(__dirname,'../..'),home).then(({summary,rows})=>{
    console.log(summary);
    if(process.argv[2]==='--export'&&rows.length){
      const file=path.join(home,'offline-'+Date.now()+'.jsonl');
      fs.writeFileSync(file,rows.map(r=>JSON.stringify(r)).join('\n')+'\n',{flag:'wx'});
      console.log(file);
    }
  }).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports={suggest,run,readReports};
