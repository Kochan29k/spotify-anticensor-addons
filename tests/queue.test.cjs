'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {openQueue,keyOf}=require('../tools/author/queue.cjs');
const {create,issue,spotify}=require('../tools/author/main.cjs');
const a='A'.repeat(22),b='B'.repeat(22);
const src={id:'1',url:'https://example.org/1',t:'Example song',a:['Artist'],duration_ms:90000};
const meta=spotify_id=>({spotify_id,title:src.t,artists:src.a,duration_ms:90000});
const row=(s,...ids)=>({source_id:s.id,replacement_url:s.url,candidates:ids.map(meta)});
function database(index=[src],rules=[]){
  return {index,rules,revision:JSON.stringify([index,rules]),sources:new Map(index.map(s=>[s.id,s])),known:new Map(rules.map(r=>[r.spotify_id,r]))};
}
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ac-queue-test-'));
  let q=openQueue(root,root);
  t.after(()=>{q.close();if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('ac-queue-test-'))fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:150});});
  return {root,q,restart(){q.close();return q=openQueue(root,root);}};
}
const vote={source_id:'1',id:a,card:keyOf(src),decision:{decision_id:'d',source_id:'1',replacement_url:src.url,status:'rejected',reviewed_at:new Date().toISOString()}};
test('two editions, restart, stale vote, atomic imports and changed replacement',t=>{
  const f=fixture(t),db=database(),rows=[row(src,a,b)];
  let q=f.q;
  assert.equal(q.sync(db).counts.missing,1);
  assert.throws(()=>q.ingest(db,[...rows,row({...src,url:'wrong'},b)],'scanner'));
  assert.equal(q.sync(db).counts.missing,1);
  assert.ok(q.ingest(db,rows,'scanner'));
  q.progress(db,vote,'review');
  q=f.restart();
  assert.equal(q.ingest(db,rows,'scanner'),false);
  const feed=q.sync(db);
  assert.equal(feed.cursor,vote.card);
  assert.equal(feed.counts.ready,1);
  assert.equal(feed.rows[0].candidates[0].spotify_id,b);
  assert.equal(feed.rows[0].saved.candidate_decisions[a].status,'rejected');
  const pub=q.sync(database([src],[{spotify_id:a,yandex_id:'1',status:'verified_review'}]));
  assert.equal(pub.counts.extra,1);
  const changed=database([{...src,url:src.url+'x'}]);
  const after=q.sync(changed);
  assert.equal(after.counts.changed,1);
  assert.equal(after.rows[0].saved,undefined);
  assert.equal(after.rows[0].candidates.length,2);
  assert.throws(()=>q.progress(changed,vote,'review'));
});
test('new source uses cached metadata and shared ID is flagged',t=>{
  const {q}=fixture(t),db=database([{...src,t:'Other'}]);
  q.ingest(db,[],'scanner',[meta(a)]);
  const next=database([...db.index,{...src,id:'2'}]);
  assert.equal(q.sync(next).counts.new,1);
  assert.equal(q.sync(next).rows[1].candidates[0].spotify_id,a);
  q.ingest(next,[row(src,a)],'review');
  assert.equal(q.sync(next).counts.conflict,2);
});
test('paired clients exchange candidates and rejections, reports discovered during polling',async t=>{
  const {root,q}=fixture(t),db=database();
  const server=create({read:()=>db},root,root,q);
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  async function client(role){
    let token;
    const post=async(route,body)=>{
      const r=await fetch(url+'/'+route,{method:'POST',headers:{Origin:role==='spotify'?spotify:url,'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)});
      const data=await r.json();assert.equal(r.status,200,data.error);return data;
    };
    token=(await post('pair',{pin:issue(root,role)})).token;
    return post;
  }
  const review=await client('review'),scan=await client('spotify');
  const {feed,revision}=await review('catalog',{});
  const poll=seq=>review('updates',{seq,revision});
  assert.ok((await poll(feed.seq)).unchanged);
  await scan('candidates',{rows:[row(src,a)]});
  const ready=await poll(feed.seq);
  assert.ok(ready.spotify);assert.equal(ready.feed.counts.ready,1);
  await scan('reject',{decisions:[{...vote.decision,spotify_ids:[a]}],rows:[{...row(src,a),duration_ms:90000,version:[]}]});
  const rejected=await poll(ready.feed.seq);
  assert.equal(rejected.feed.counts.ready,undefined);
  const folder=path.join(root,'tools/scanner/results',a+'-1');
  fs.mkdirSync(folder,{recursive:true});
  fs.writeFileSync(path.join(folder,'catalog.json'),JSON.stringify([{source_id:'1',records:[{url:src.url}]}]));
  fs.writeFileSync(path.join(folder,'matches.json'),JSON.stringify([{...meta(b),uri:'spotify:track:'+b,candidates:[{source_id:'1'}]}]));
  assert.equal((await poll(rejected.feed.seq)).feed.counts.ready,1);
  assert.deepEqual(db.rules,[]);
});

test('local suggestions refresh after scan, survive review and never become published rules',t=>{
  const f=fixture(t),db=database();
  const q=f.q;
  assert.equal(q.sync(db).counts.missing,1);
  q.ingest(db,[],'scanner',[{...meta(a),title:'Different',duration_ms:93200}]);
  const loose=q.sync(db);
  assert.equal(loose.counts.approximate,1);
  assert.equal(loose.counts.strong,undefined);
  const candidate=loose.rows[0].candidates[0];
  assert.ok(candidate.match_signals.includes('artist_duration'));
  q.progress(db,{...vote,candidate},'review');
  assert.equal(q.sync(db).counts.missing,1);
  const dir=path.join(f.root,'tools/spotify-api-checkup/results/test');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,'review.jsonl'),JSON.stringify({candidates:[meta(b)]}));
  q.refresh(db);
  const next=q.sync(db);
  assert.equal(next.counts.strong,1);
  assert.equal(next.rows[0].candidates[0].spotify_id,b);
  assert.equal(next.rows[0].saved.candidate_decisions[a].status,'rejected');
  assert.equal(f.restart().sync(db).counts.strong,1);
  assert.deepEqual(db.rules,[]);
});
