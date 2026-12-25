const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const src = readFileSync('extensions/AntiCensorBadges.js','utf8');
const runtime = readFileSync('tools/index-runtime.js','utf8');
const id = 'A'.repeat(22), other = 'B'.repeat(22);
const url = 'https://raw.githubusercontent.com/fcensor-data/FkCensorData_01/refs/heads/main/tracks/123';
const track = {id:'123',t:'example',a:['artist'],u:url,v:[]};
const rule = {spotify_id:id,yandex_id:'123',status:'verified_review'};
const flush = () => new Promise(resolve=>setImmediate(resolve));

function fixture({lookup, status=200, icon=false, rows=[track], rules=[rule]}={}) {
  let fake, observer;
  const classes = new Set(), events={}, requests=[];
  const native = {textContent:'E',getAttribute:()=> 'Explicit', classList:{
    add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)
  }};
  const sub={querySelector:()=>null,insertBefore(el){fake=el;el.parentElement=sub;sub.firstElementChild=el}};
  const row={dataset:{uri:'spotify:track:'+id},isConnected:true,nodeType:1,
    closest:()=>row,matches:()=>false,
    querySelector(s){
      if(s.includes('rowMainContentTitle'))return title;
      if(s.includes('rowMainContentSubTitle'))return sub;
      if(s==='.ac-cens-fake')return fake;
    },
    querySelectorAll(s){
      if(s.includes('/artist/'))return [{textContent:'artist'}];
      if(s.includes('tagIcon'))return icon?[native]:[];
      return [];
    }};
  const title={isConnected:true,textContent:'Смирись и расслабься',closest:()=>row,parentElement:row};
  const document={readyState:'complete',body:{},getElementById:k=>k==='ac-badge-style'?{}:null,
    createElement:()=>({dataset:{},remove(){fake=null;sub.firstElementChild=null}}),
    querySelector:()=>null,querySelectorAll:s=>s.includes('rowMainContentTitle')?[title]:[]};
  const window={__AC_INDEX:rows,addEventListener:(name,f)=>events[name]=f};
  const ctx=vm.createContext({document,window,MI:rows,SPOTIFY_MATCHES:rules,URL,AbortSignal,
    localStorage:{getItem:()=>JSON.stringify({data:{tracks:{[id]:url}}})},
    fetch:async(u,opts)=>{ requests.push([u,opts.method]);if(status instanceof Error)throw status;
      return {status:await (typeof status==='function'?status(u):status)}; },
    MutationObserver:class{constructor(f){observer=f} observe(){}},
    setTimeout:f=>{queueMicrotask(f);return 1},setInterval:()=>0});
  vm.runInContext(runtime,ctx);
  if(lookup)window.__AC_LOOKUP=lookup;
  vm.runInContext(src,ctx);
  return {get fake(){return fake},classes,requests,row,title,window,
    rescan:()=>events['anticensor:index-changed'](),
    mutate:()=>observer([{type:'attributes',target:row}])};
}

test('a stale legacy ID alone cannot mark a track missing from the active catalogue',()=>{
  const app=fixture({rules:[]});
  assert.ok(!app.fake);
  assert.equal(app.requests.length,0);
});
test('reject a forbidden rule even if title and artist match',()=>{
  const app=fixture({rules:[{...rule,status:'Не совпадает'}]});
  app.title.textContent='example';
  app.rescan();
  assert.ok(!app.fake);
  assert.equal(app.requests.length,0);
});
test('recheck a missing file after replacing the catalogue and clear only our outline',async()=>{
  let status=404;
  const app=fixture({icon:true,status:()=>status});
  await flush();
  assert.equal(app.classes.size,0);
  status=200;
  app.window.__AC_INDEX=[track];
  app.rescan();
  await flush();
  assert.ok(app.classes.has('ac-cens-badge'));
  assert.equal(app.requests.length,2);
});
test('no mark for absent URL, unrelated file, rejected pair or missing runtime',()=>{
  for(const u of ['',null,'null','https://example.org/file',url+'4']){
    const app=fixture({lookup:()=>u});
    assert.ok(!app.fake);
    assert.equal(app.requests.length,0);
  }
  const app=fixture();
  app.window.__AC_REJECTED_PAIR=()=>true;
  app.rescan();
  assert.ok(!app.fake);
  delete app.window.__AC_LOOKUP;
  app.title.textContent='example';
  app.rescan();
  assert.ok(!app.fake);
});
for(const status of [200,403,404,410,429,503,new Error('offline')]){
  test('file metadata only, preserve badge unless missing: '+status,async()=>{
    const app=fixture({status});
    assert.ok(app.fake);
    await flush();
    assert.equal(!!app.fake,![404,410].includes(status));
    assert.deepEqual(app.requests,[[url,'HEAD']]);
  });
}
test('native Explicit keeps its own icon when a reused row loses a match',async()=>{
  const app=fixture({icon:true});
  assert.ok(app.classes.has('ac-cens-badge'));
  assert.ok(!app.fake);
  app.row.dataset.uri='spotify:track:'+other;
  app.mutate();
  await flush();
  assert.equal(app.classes.size,0);
});
test('late missing response cannot remove a different replacement in the same row',async()=>{
  let resolve;
  const delayed=new Promise(r=>{resolve=r});
  const second={...track,id:'456',u:url.replace('123','456')};
  const app=fixture({status:u=>u===url?delayed:200,rows:[track,second],rules:[rule,{...rule,spotify_id:other,yandex_id:'456'}]});
  app.row.dataset.uri='spotify:track:'+other;
  app.mutate();
  await flush();
  assert.equal(app.fake.dataset.acBid,other);
  resolve(404);
  await flush();
  assert.equal(app.fake.dataset.acBid,other);
  app.window.__AC_LOOKUP=()=>null;
  app.rescan();
  assert.ok(!app.fake);
});
