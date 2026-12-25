'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const vm=require('node:vm');
const {createReview,serverFor}=require('../tools/scanner/review.cjs');
const id='A'.repeat(22);
const base='https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/';
function setup(t) {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ac-review-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir=path.join(root,'tools/scanner/results',id+'-123');
  fs.mkdirSync(dir,{recursive:true});
  const data=path.join(root,'data');
  fs.mkdirSync(data);
  const manual=path.join(data,'spotify-matches.json');
  const write=(file,value)=>fs.writeFileSync(file,JSON.stringify(value));
  const previous=[{spotify_id:'B'.repeat(22),yandex_id:'2',status:'Не совпадает',custom:1}];
  const rows=[id,previous[0].spotify_id].map((spotify_id,i)=>({position:i+1,
    spotify_id,uri:'spotify:track:'+spotify_id,title:'Тест '+i,artists:['Артист'],playable:!!i,
    status:i?'manual':'review',duration_ms:94000,candidates:['1','2'].map(source_id=>({source_id,flags:[]}))}));
  const catalog=['1','2','3','4','5'].map(k=>({source_id:k,records:[{source:'Hazzz895',
    url:base+k,titles:['Замена '+k],artists:['Артист'],duration_ms:94300,v:7}]}));
  const merged=catalog.slice(0,4).map(c=>({id:c.source_id,url:c.records[0].url,t:'тест',a:['артист'],v:[]}));
  merged[2].url=base+'1';
  merged[3].url=catalog[3].records[0].url='https://example.org/4';
  const save=()=>{
    write(path.join(dir,'matches.json'),rows);
    write(path.join(dir,'catalog.json'),catalog);
    write(path.join(data,'merged.json'),merged);
  };
  save();
  write(manual,previous);
  const storage={bytes:Buffer.from('fake mp3'),calls:0};
  const create=(opts={})=>createReview({root,audio:async()=>{
    storage.calls++;
    return storage.bytes;
  },...opts});
  const app=create();
  const req=(fields={})=>({rev:app.view().rev,position:1,id:'1',...fields});
  const approve=async(source='1')=>{
    const body=req({id:source});
    const {digest}=await app.play(body);
    return app.decide({...body,action:'yes',digest});
  };
  const plan=()=>({...app.preview(req()),confirm:true});
  const read=()=>JSON.parse(fs.readFileSync(manual,'utf8'));
  return {app,create,req,approve,plan,dir,data,manual,previous,read,catalog,merged,save,rows,storage,write};
}
test('approval is staged, survives restart, and needs explicit preview and confirmation',async t=>{
  const {app,create,req,approve,plan,read,previous,data,manual}=setup(t);
  const original=fs.readFileSync(manual);
  assert.throws(()=>app.decide(req({action:'yes'})),/прослушайте/);
  await approve();
  assert.equal(create().view().active.length,1);
  assert.deepEqual(read(),previous);
  await assert.rejects(app.apply(req({confirm:true})),/список/);
  const p=plan();
  await assert.rejects(app.apply({...p,confirm:false}),/список/);
  const result=await app.apply(p);
  assert.deepEqual(fs.readFileSync(path.join(data,result.backup)),original);
  assert.deepEqual(read(),[...previous,{spotify_id:id,spotify_title:'Тест 0',artists:['Артист'],
    yandex_id:'1',status:'verified_review'}]);
  assert.equal(app.view().active.length,0);
  assert.equal(app.view().rows[0].problem,'Уже есть в базе');
  await assert.rejects(app.apply(p),/изменились/);
  assert.equal(read().length,2);
});
test('rejection is per pair and does not write a global negative rule',async t=>{
  const {app,approve,req,read,previous,plan}=setup(t);
  app.decide(req({action:'no'}));
  await approve('2');
  assert.deepEqual(app.view().active.map(p=>p.action),['no','yes']);
  await assert.rejects(approve(),/другой пары/);
  assert.deepEqual(read(),previous);
  await app.apply(plan());
  assert.equal(read()[1].yandex_id,'2');
});
test('cannot reuse audio or overwrite manual rules, including a negative decision',async t=>{
  const {app,create,req,storage}=setup(t);
  const {digest}=await app.play(req());
  assert.throws(()=>app.decide(req({id:'2',action:'yes',digest})),/прослушайте/);
  for (const fields of [{position:2},{id:'3'},{id:'4'},{id:'5'},{id:'bogus'}])
    await assert.rejects(app.play(req(fields)));
  assert.equal(storage.calls,1);
  assert.throws(()=>create({readOnly:true}).decide(req({action:'no'})),/чтения/);
});
test('changed audio at unchanged URL blocks the whole batch',async t=>{
  const {app,rows,save,approve,plan,read,previous,req,create}=setup(t);
  const other='C'.repeat(22);
  rows.push({...rows[0],position:3,spotify_id:other,uri:'spotify:track:'+other});
  save();
  await approve();
  const body=req({id:'2',position:3});
  const {digest}=await app.play(body);
  app.decide({...body,action:'yes',digest});
  const changed=create({audio:async url=>Buffer.from(url===base+'2'?'another edition':'fake mp3')});
  const p=changed.preview(req());
  assert.equal(p.entries.length,2);
  await assert.rejects(changed.apply({...p,confirm:true}),/Аудио изменилось/);
  assert.deepEqual(read(),previous);
  assert.equal((await app.apply(plan())).added,2);
  assert.deepEqual(read().map(r=>r.spotify_id),[previous[0].spotify_id,id,other]);
});
test('version change or remapped URL invalidates decisions, even after restart',async t=>{
  const {app,approve,catalog,merged,save,plan,create}=setup(t);
  await approve();
  const p=plan();
  catalog[0].records[0].v=8;
  save();
  assert.equal(create().view().stale.length,1);
  assert.equal(app.view().active.length,0);
  await assert.rejects(app.apply(p),/изменились/);
  catalog[0].records[0].v=7;
  merged[0].url=catalog[0].records[0].url=base.replace('Hazzz895/FckCensorData','fcensor-data/FkCensorData_01')+'1';
  save();
  assert.equal(create().view().active.length,0);
});
test('another editor wins, stale preview and competing browser decisions are refused',async t=>{
  const {app,req,approve,plan,write,manual,previous,read,create,storage}=setup(t);
  const stale=req({action:'no'});
  await approve();
  assert.throws(()=>create().decide(stale),/изменились/);
  const other=[...previous,{spotify_id:id,yandex_id:'2',status:'verified_metadata'}];
  const concurrent=create({audio:async()=>{write(manual,other);return storage.bytes;}});
  const p=concurrent.preview(req());
  await assert.rejects(concurrent.apply({...p,confirm:true}),/изменились/);
  assert.deepEqual(read(),other);
  assert.throws(plan,/Нет подтверждённых/);
  assert.equal(app.view().rows[0].rule.yandex_id,'2');
});
test('duplicate Spotify rows, mismatched URI and duplicate manual IDs cannot be applied',async t=>{
  const {app,rows,save,write,manual,previous,req}=setup(t);
  rows.push({...rows[0],position:3});
  save();
  await assert.rejects(app.play(req()),/Повтор/);
  rows.pop();
  rows[0].uri='spotify:track:'+previous[0].spotify_id;
  save();
  await assert.rejects(app.play(req()),/URI/);
  write(manual,[...previous,...previous]);
  assert.throws(()=>app.view(),/повторяющийся/);
});
test('cancelling a draft invalidates the old preview; no table change',async t=>{
  const {app,approve,req,plan,read,previous}=setup(t);
  await approve();
  const p=plan();
  app.decide(req({action:'reset'}));
  await assert.rejects(app.apply(p),/изменились/);
  assert.deepEqual(read(),previous);
});
test('local HTTP service accepts only same-origin JSON and fixed routes',async t=>{
  const {app}=setup(t);
  const server=serverFor(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>server.close());
  const origin='http://127.0.0.1:'+server.address().port;
  const post=(requestOrigin)=>fetch(origin+'/state',{method:'POST',headers:{origin:requestOrigin,
    'Content-Type':'application/json'},body:'{}'});
  assert.equal((await post('https://example.org')).status,403);
  assert.equal((await fetch(origin+'/state')).status,403);
  assert.equal((await fetch(origin+'/data/spotify-matches.json')).status,403);
  assert.equal((await (await post(origin)).json()).rows.length,2);
  for (const asset of ['/','/app.js','/style.css']) assert.equal((await fetch(origin+asset)).status,200);
});

// Only synthetic DOM and media events. No browser, Spotify or network.
test('client filters, listens, stages and explicitly commits a synthetic pair',async t=>{
  const {app,read,previous}=setup(t);
  const file=name=>fs.readFileSync(path.join(__dirname,'../tools/scanner/review',name),'utf8');
  class Element {
    constructor() { this.value=''; this.children=[]; this.paused=true; }
    append(...parts) { this.children.push(...parts); }
    replaceChildren(...parts) { this.children=parts; }
    querySelector(selector) { return selector==='button'?this.children[0]:null; }
    getBoundingClientRect() { return {top:0,bottom:100}; }
    pause() { this.paused=true; }
    load() {}
    removeAttribute(key) { delete this[key]; }
    async play() { this.currentSrc=this.src; this.paused=false; this.onplaying(); }
    showModal() { this.open=true; }
    close() { this.open=false; }
    select() {}
  }
  const dom=Object.fromEntries([...file('index.html').matchAll(/\bid="(\w+)"/g)].map(m=>[m[1],new Element()]));
  const layout=new Element();
  dom.confirm.append(new Element()); // Close button
  const document={createElement:()=>new Element(),getElementById:k=>dom[k],
    querySelector:()=>layout,querySelectorAll:()=>[]};
  const fetch=async(url,opts)=>{
    const body=JSON.parse(opts.body);
    if (url==='/audio') {
      const {bytes,digest}=await app.play(body);
      return new Response(bytes,{headers:{'X-Audio-Hash':digest}});
    }
    const routes={'/state':app.view,'/decision':app.decide,'/preview':app.preview,'/apply':app.apply};
    const result=await routes[url](body);
    if (url==='/decision') return Response.json({active:result.active,rev:result.rev,stale:result.stale});
    return Response.json(result);
  };
  const client=vm.runInNewContext(file('names.js')+'\n'+file('app.js'),{fetch,document,Option:Element,AbortController,URL});
  await client;
  assert.equal(dom.amount.textContent,'1 из 2',dom.empty.textContent);
  assert.equal(dom.approve.disabled,true);
  dom.filter.value='all';
  dom.filter.onchange();
  assert.equal(dom.list.children.length,2);
  dom.search.value='Artist Test';
  dom.search.oninput();
  assert.equal(dom.list.children.length,2);
  dom.search.value='';
  dom.offline.checked=true;
  dom.offline.onchange();
  assert.equal(dom.list.children.length,1);
  await dom.play.onclick();
  dom.audio.duration=95.25;
  dom.audio.ondurationchange();
  assert.match(dom.evidence.children.at(-1).textContent,/1250 мс/);
  assert.equal(dom.approve.disabled,false);
  dom.candidate.value='2';
  dom.candidate.onchange();
  assert.equal(dom.approve.disabled,true);
  await dom.play.onclick();
  await dom.approve.onclick();
  assert.equal(dom.count.textContent,1,dom.notice.textContent);
  assert.deepEqual(read(),previous);
  await dom.preview.onclick();
  assert.equal(dom.confirm.open,true);
  assert.deepEqual(read(),previous);
  await dom.apply.onclick();
  assert.equal(dom.confirm.open,false);
  assert.equal(read()[1].yandex_id,'2');
  assert.equal(dom.count.textContent,0);
});
