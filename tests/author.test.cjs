const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {store}=require('../tools/author/store.cjs');
const {create,issue,spotify}=require('../tools/author/main.cjs');
const url='https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/1';
const src={id:'1',t:'Example',a:['Artist'],url,v:[],duration_ms:99000};
function setup(t,deploy){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ac-owner-test-')),home=path.join(root,'home');
  t.after(()=>{if(path.dirname(root)===path.resolve(os.tmpdir())&&path.basename(root).startsWith('ac-owner-test-'))fs.rmSync(root,{recursive:true,maxRetries:5,retryDelay:150});});
  fs.mkdirSync(path.join(root,'data'));
  fs.writeFileSync(path.join(root,'data/merged.json'),JSON.stringify([src]));
  fs.writeFileSync(path.join(root,'data/spotify-matches.json'),JSON.stringify([{spotify_id:'Z'.repeat(22),yandex_id:'1',status:'Не совпадает'}]));
  const db=store(root,home,deploy);
  return {db,root,home};
}
function pair(id='A'){
  const spotify_id=id.repeat(22);
  return {expected:1,decisions:[{schema:'spotify-track-review-decisions',record_type:'decision',schema_version:1,
    decision_id:'test-'+id,scope:'candidate',status:'confirmed',source_id:'1',replacement_url:url,
    spotify_ids:[spotify_id],reviewed_at:new Date().toISOString()}],
    rows:[{source_id:'1',source_title:src.t,source_artists:src.a,version:[],duration_ms:99000,
      replacement_url:url,candidates:[{spotify_id,title:'Example',artists:src.a}]}]};
}
test('developer adds one explicit approval, preserves a ban, handles duplicates, blocks stale and unreviewed input',async t=>{
  const {db}=setup(t);
  const body=pair();
  const r=await db.commit(body,'single');
  assert.equal(r.added,1);assert.equal(r.installed,false);
  assert.equal((await db.commit(body,'single')).duplicates,1);
  for(const mutate of [b=>b.rows[0].version=['live'],b=>b.rows[0].duration_ms=1,b=>b.decisions[0].replacement_url+='2',
    b=>b.rows[0].candidates=[],b=>b.decisions[0].status='rejected',b=>b.decisions[0].decision_id='']){
    const p=pair('B');mutate(p);await assert.rejects(db.commit(p,'single'));
  }
  await assert.rejects(db.commit(pair('Z'),'single'));
  assert.deepEqual(db.read().rules.map(r=>r.status),['Не совпадает','verified_review']);
});
test('review preserves multiple editions, locks during stage, no apply on replay or outdated revision',async t=>{
  let count=0;
  const {db}=setup(t,async(folder,next)=>{
    assert.equal(JSON.parse(next).length,3);
    assert.equal(db.read().rules.length,1);
    await assert.rejects(db.commit(pair('Q'),'single'));
    return {apply:async()=>count++};
  });
  const p=pair(),b=pair('B');
  p.rows.push(...b.rows);p.decisions.push(...b.decisions);p.expected=2;p.revision=db.read().revision;
  const result=await db.commit(p,'review');
  assert.equal(result.added,2);
  await assert.rejects(db.commit(p,'review'));
  p.revision=result.revision;p.expected=0;
  assert.equal((await db.commit(p,'review')).duplicates,2);
  assert.equal(count,1);
});
test('failed apply rolls back and failed build never commits',async t=>{
  let restored=false;
  const {db}=setup(t,async()=>{
    if(restored)throw Error('build');
    return {apply:async()=>{throw Error('apply');},rollback:async()=>{restored=true;}};
  });
  const revision=db.read().revision;
  for(let i=0;i<2;i++){
    await assert.rejects(db.commit({...pair(),revision},'review'));
    assert.equal(db.read().revision,revision);
    assert.ok(restored);
  }
});
test('HTTP single use pairing, origin and role checks, authenticated write and disconnect',async t=>{
  const {db,home,root}=setup(t);
  const srv=create(db,home,root);
  await new Promise(r=>srv.listen(0,'127.0.0.1',r));
  t.after(()=>srv.close());
  const base='http://127.0.0.1:'+srv.address().port;
  const post=(route,data,origin=spotify,token='')=>fetch(base+'/'+route,{method:'POST',
    headers:{'Content-Type':'application/json',Origin:origin,Authorization:'Bearer '+token},body:JSON.stringify(data)});
  const other=issue(home,'review'),expired=issue(home,'spotify');
  assert.match(expired,/^[0-9]{4}$/);
  assert.notEqual(expired,other);
  for(const [i,wrong] of ['12345678',1234,'abcd',other,other].entries()){
    const res=await post('pair',{pin:wrong});
    assert.equal(res.status,i===4?429:401);
  }
  assert.equal((await post('pair',{pin:expired})).status,401);
  const pin=issue(home,'spotify');
  assert.equal((await post('pair',{pin},'null')).status,403);
  assert.equal((await post('pair',{pin},base)).status,401);
  assert.equal((await fetch(base+'/data/merged.json')).status,404);
  const {token}=await (await post('pair',{pin})).json();
  assert.ok(token);
  assert.equal((await post('pair',{pin})).status,401);
  assert.equal((await post('catalog',{},base,token)).status,401);
  assert.equal((await post('review',pair(),spotify,token)).status,403);
  assert.equal((await (await post('single',pair(),spotify,token)).json()).added,1);
  await post('disconnect',{},spotify,token);
  assert.equal((await post('catalog',{},spotify,token)).status,401);
});
