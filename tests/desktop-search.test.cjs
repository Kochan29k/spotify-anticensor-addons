const {test}=require('node:test'),assert=require('node:assert/strict');
const {proposals,validate}=require('../tools/scanner/desktop-search.cjs');
const {readFileSync}=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const src={id:'1',t:'Example song',a:['Example artist'],duration_ms:100000,url:'https://example.org/1'};
const db={index:[src],known:new Map()};
const row={queue_id:'current',source_id:src.id,source_title:src.t,source_artists:src.a,
  replacement_url:src.url,source_duration_ms:src.duration_ms,categories:['missing'],candidates:[]};
const id='A'.repeat(22),t={spotify_id:id,title:src.t,artists:src.a,duration_ms:100000};
test('desktop results cannot confirm tracks or replace another version, a rejection or an existing rule',()=>{
  const records=new Map([['current',[{...t,status:'confirmed'},t]]]);
  const batch=proposals(db,{rows:[row]},records);
  assert.equal(batch.length,1);assert.equal(batch[0].candidates.length,1);
  assert.equal(batch[0].candidates[0].status,undefined);assert.equal(batch[0].candidates[0].strong,true);
  for(const change of [{queue_id:'stale'},{categories:['verified']},{saved:{candidate_decisions:{[id]:{status:'rejected'}}}}])
    assert.equal(proposals(db,{rows:[{...row,...change}]},records).length,0);
  assert.equal(proposals({...db,known:new Map([[id,{}]])},{rows:[row]},records).length,0);
  assert.throws(()=>validate([{...t,spotify_id:'invalid'}]));
  assert.throws(()=>validate(Array(25).fill(t)));
  assert.deepEqual(proposals(db,{rows:[row]},new Map([['current',[{...t,artists:['Other'],title:'Different'}]]])),[]);
});
test('desktop client waits for stable fresh search results, then restores the previous route',async()=>{
  const history={location:{pathname:'/collection'},replace(p){this.location.pathname=p;}};
  let ticks=0;
  const responses=[];
  const el={textContent:src.t,dataset:{}};
  const scope={querySelectorAll:()=>[{dataset:{uri:'spotify:track:'+(ticks>3?id:'B'.repeat(22))},
    querySelector:()=>el,querySelectorAll:()=>[{textContent:src.a[0]}],innerText:'Song\n1:40'}]};
  const code=readFileSync(path.join(__dirname,'../tools/scanner/desktop-search.js'),'utf8')
    .replace('null); // LOCAL_DESKTOP_JOB','"fixture");');
  await vm.runInNewContext(code,{window:{Spicetify:{Platform:{History:history}}},
    document:{addEventListener(){},removeEventListener(){},querySelector:()=>scope},
    setTimeout:f=>{ticks++;f();},AbortSignal,
    fetch:async(endpoint,{body})=>{
      assert.equal(endpoint,'fixture');responses.push(JSON.parse(body));
      return {ok:true,json:async()=>responses.length===1?{number:0,query:'Test / A'}:{}};
    }});
  assert.equal(history.location.pathname,'/collection');
  assert.equal(responses.length,2);assert.equal(responses[1].tracks[0].spotify_id,id);
  assert.equal(responses[1].tracks[0].duration_ms,100000);
});
