const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const source=file=>fs.readFileSync(path.join(__dirname,'..',file),'utf8');
const noop=()=>{};
const id='A'.repeat(22);
const first={id:'123',t:'test',a:['artist'],v:[],u:'https://raw.githubusercontent.com/test/audio/main/123'};
const second={...first,id:'456',u:first.u+'4'};
function setup(cache=new Map()) {
  const window={__AC_VERSION:'1.3.3',addEventListener:noop};
  const ctx=vm.createContext({window,console,crypto,AbortSignal,URL,MI:[first,second],SPOTIFY_MATCHES:[],
    localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v)},
    setInterval:fn=>{ctx.tick=fn;return fn;},clearInterval:noop,
    MutationObserver:class {observe(){}}, Spicetify:{Player:{data:{item:{name:'test',artists:[{name:'artist'}]}}},showNotification:noop},
    v:()=>id,swapUrl:()=>first.u,y:()=>({}),acOriginalLookup:noop,SES:null});
  window.__AC_INDEX=ctx.MI;
  for(const file of ['tools/index-runtime.js','extensions/AntiCensorIntegration.js','tools/panel.js'])
    vm.runInContext(source(file),ctx);
  ctx.fetch=async()=>({ok:true,json:async()=>({tag_name:'v1.4.0'})});
  return ctx;
}
test('stable version comparison, cache, offline failure and draft exclusions',async()=>{
  const c=setup(), p=c.acPanel;
  assert.ok(p.newer('v1.10.0','1.9.9'));
  for(const tag of ['v1.3.3','1.3.2','1.4.1-beta','bad','1.04.0'])assert.equal(p.newer(tag,'1.3.3'),false);
  await p.check(false);
  c.fetch=async()=>{throw Error('offline')};
  assert.equal((await p.check(false)).tag,'v1.4.0');
  await assert.rejects(p.check(true),/offline/);
  for(const key of ['prerelease','draft']){
    c.fetch=async()=>({ok:true,json:async()=>({tag_name:'v2.0.0',[key]:true})});
    await assert.rejects(p.check(true));
  }
});
test('a rejected pair does not block another source or a later explicit revision',()=>{
  const c=setup(),p=c.acPanel;
  p.decide(id,first,'confirmed');
  assert.equal(c.LA({},id),first.u);
  p.decide(id,first,'rejected');
  assert.equal(c.window.__AC_REJECTED_PAIR(id,first.u),true);
  assert.equal(c.window.__AC_REJECTED_PAIR(id,second.u),false);
  assert.equal(c.window.__AC_LOCAL_REVIEW_STATE.matches.length,0);
  p.decide(id,second,'confirmed');
  assert.equal(c.LA({},id),second.u);
  assert.throws(()=>p.decide(id,first,'confirmed'));
  p.decide(id,second,'rejected');
  p.decide(id,first,'confirmed');
  assert.equal(c.LA({},id),first.u);
  assert.equal(c.window.__AC_REJECTED_PAIR(id,first.u),false);
});
test('Scanner import requires source URL and unique Spotify ID, no stale writes',()=>{
  const c=setup(),p=c.acPanel;
  const rows=[{spotify_id:id,uri:'spotify:track:'+id,artists:[],candidates:[{source_id:first.id}]}];
  const catalog=[{source_id:first.id,records:[{url:first.u}]}];
  assert.equal(p.candidates(rows,catalog).length,1);
  assert.equal(p.candidates(rows.concat(rows),catalog).length,0);
  assert.equal(p.candidates(rows,[]).length,0);
  c.tracksById.set(first.id,{...first,u:'changed'});
  assert.equal(p.candidates(rows,catalog).length,0);
  assert.throws(()=>p.decide(id,first,'confirmed'));
});
test('history counts changes and retains only the last twenty snapshots',()=>{
  const p=setup().acPanel;
  for(let i=0;i<22;i++)p.record([first,second],[{...first,duration_ms:10000},{...second,id:'42'}],[],[{}]);
  const list=p.history();
  assert.equal(list.length,20);
  const h=list[0];
  assert.deepEqual([h.added,h.removed,h.changed,h.rules],[1,1,1,1]);
});
test('existing decisions are backed up verbatim and author file excludes history, stale and published pairs',()=>{
  const key='ac_track_review_decisions_v1';
  const existing=JSON.stringify({version:1,decisions:[],matches:[],noSpotify:[]});
  const cache=new Map([[key,existing]]);
  const c=setup(cache), api=c.window.__AC_INTEGRATION_API;
  c.acPanel.decide(id,first,'confirmed');
  c.acPanel.decide('B'.repeat(22),second,'rejected');
  assert.equal(cache.get(key+'_before_scanner_133'),existing);
  const rows=api.proposals(c.MI,[]);
  assert.equal(rows.length,1);
  assert.equal(rows[0].candidates[0].spotify_id,id);
  assert.equal(rows[0].schema,'spotify-track-review-queue');
  assert.equal(/reviewed_at|decision_id|reason|playlist|position|rejected/.test(api.toJsonl(rows)),false);
  assert.equal(api.proposals(c.MI,[{spotify_id:id}]).length,0);
  assert.equal(api.proposals([{...first,u:'https://example.org/other'}],[]).length,0);
  const decision={schema:'spotify-track-review-decisions',record_type:'decision'};
  assert.equal(api.extractDecisionRecords(api.parseImportText(JSON.stringify(decision)+'\n')).records.length,1);
});
class Box {
    constructor(){this.children=[];this.isConnected=true;this.value='';}
    get firstElementChild(){return this.children[0]}
    appendChild(n){n.parentElement=this;this.children.push(n);}
    prepend(n){this.children=[n,...this.children.filter(x=>x!==n)]}
    replaceChildren(){this.children=[];}
    addEventListener(){}
    pause(){}
    removeAttribute(){}
    load(){}
    remove(){this.parentElement.children=this.parentElement.children.filter(x=>x!==this)}
    async play(){this.onplaying()}
    all(){return [this,...this.children.flatMap(x=>x.all())]}
}
test('Scanner preview is independent of silenced Spotify and remembers user volume and mute',async()=>{
  const c=setup(), parent=new Box();
  c.document={createElement:()=>new Box(),body:new Box()};
  Object.assign(c.Spicetify.Player,{getVolume:()=>0,isPlaying:()=>false});
  c.acPanel.mount(parent,new Box());
  const files=parent.all().find(x=>x.type==='file');
  const file=(name,data)=>({name,text:async()=>JSON.stringify(data)});
  files.files=[
    file('matches.json',[{spotify_id:id,uri:'spotify:track:'+id,title:'Test',artists:[],
      candidates:[{source_id:first.id},{source_id:second.id}]}]),
    file('catalog.json',[first,second].map(t=>({source_id:t.id,records:[{url:t.u}]})))
  ];
  await files.onchange();
  const click=label=>parent.all().filter(x=>x.textContent===label).at(-1).onclick();
  const listen=()=>{
    click('Слушать замену');
    return parent.all().find(x=>x.controls);
  };
  const a=listen();
  assert.deepEqual([a.volume,a.muted],[1,false]);
  a.volume=0.42; a.onvolumechange();
  click('Дальше →');
  const b=listen();
  assert.deepEqual([b.src,b.volume,b.muted],[second.u,0.42,false]);
  b.muted=true; b.onvolumechange();
  assert.equal(listen().muted,true);
  const last=listen();
  last.volume=1; last.muted=false; last.onvolumechange();
  assert.deepEqual([listen().volume,listen().muted],[1,false]);
});
test('settings mount shows version, handles feedback and never links to a server-supplied URL',async()=>{
  const c=setup(), parent=new Box();
  c.document={createElement:()=>new Box(),body:new Box()};
  c.acPanel.mount(parent,new Box());
  await new Promise(resolve=>setImmediate(resolve));
  const find=text=>parent.all().find(n=>n.textContent?.startsWith(text));
  assert.ok(find('Установлена AntiCensor 1.3.3'));
  assert.equal(find('Доступно обновление').href,'https://github.com/Kochan29k/spotify-anticensor-addons/releases/tag/v1.4.0');
  assert.equal(find('✓ Правильная'),undefined);
  c.SES={heard:true,url:first.u,spotifyId:id};
  c.tick();
  find('✓ Правильная').onclick();
  assert.equal(c.window.__AC_LOCAL_REVIEW_STATE.matches.length,1);
  c.fetch=async()=>({ok:true,json:async()=>({tag_name:'v1.3.3'})});
  find('Проверить обновления').onclick();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(find('Доступно обновление').hidden,true);
});
test('votes sync between the current track and loaded Scanner in both directions',async()=>{
  for(const scanner of [false,true]) {
    const c=setup(), parent=new Box();
    c.document={createElement:()=>new Box(),body:new Box()};
    Object.assign(c.Spicetify.Player,{isPlaying:()=>false});
    c.SES={heard:true,url:first.u,spotifyId:id};
    c.acPanel.mount(parent,new Box());
    const files=parent.all().find(x=>x.type==='file');
    files.files=[
      {name:'matches.json',text:async()=>JSON.stringify([{spotify_id:id,uri:'spotify:track:'+id,title:'Test',artists:[],candidates:[{source_id:first.id}]}])},
      {name:'catalog.json',text:async()=>JSON.stringify([{source_id:first.id,records:[{url:first.u}]}])}
    ];
    await files.onchange();
    const find=text=>parent.all().find(n=>n.textContent?.includes(text));
    assert.ok(find('✓ Подтвердить'));
    if(scanner){find('Слушать замену').onclick();find('✓ Подтвердить').onclick();}
    else find('✓ Правильная').onclick();
    assert.ok(find('Подтверждено вами'));
    assert.ok(find('Нет доступных пар'));
    assert.equal(find('✓ Подтвердить'),undefined);
    assert.equal(c.window.__AC_LOCAL_REVIEW_STATE.matches.length,1);
  }
});

test('author mode submits only explicit new votes, one per click, and disconnects',async()=>{
  const c=setup(),parent=new Box(),sent=[];
  c.document={createElement:()=>new Box(),body:new Box()};
  const api=c.acPanel;
  api.decide('Z'.repeat(22),second,'confirmed');
  c.SES={heard:true,url:first.u,spotifyId:id};
  c.fetch=async(url,options)=>{
    if(!url.startsWith('http://127.0.0.1:47833/'))return {ok:true,json:async()=>({tag_name:'v1.3.3'})};
    const route=url.split('/').pop();
    sent.push({route,body:JSON.parse(options.body)});
    return {ok:true,json:async()=>route==='pair'?{token:'fixture',expires:Date.now()+60000}:{added:1}};
  };
  api.mount(parent,new Box());
  const click=text=>parent.all().find(n=>n.textContent?.startsWith(text)).onclick();
  const wait=()=>new Promise(r=>setImmediate(r));
  const pin=parent.all().find(n=>n.type==='password');
  pin.value='0123';click('Подключить');await wait();
  assert.equal(pin.value,'');
  click('✓ Правильная');await wait();
  assert.deepEqual(sent.map(x=>x.route),['pair','single']);
  assert.equal(sent[1].body.decisions.length,1);
  assert.equal(sent[1].body.rows[0].candidates[0].spotify_id,id);
  click('Отключить');await wait();
  api.decide('C'.repeat(22),first,'confirmed');
  assert.deepEqual(sent.map(x=>x.route),['pair','single','disconnect']);
});

test('paired observation limits metadata to matching tracks and current search rows',()=>{
  const c=setup(),other='B'.repeat(22);
  c.window.__AC_LOOKUP=(key,title)=>title==='test'?first.u:null;
  c.Spicetify.Player.data.item.uri='spotify:track:'+id;
  const collect=sent=>c.acPanel.visibleMatches(new Set(sent));
  assert.equal(collect()[0].candidates[0].spotify_id,id);
  assert.equal(collect([id+'|'+first.u]).length,0);
  c.Spicetify.Platform={History:{location:{pathname:'/search/test'}}};
  const make=title=>({querySelector:q=>q.startsWith('a[')?{getAttribute:()=>'/track/'+other}:{textContent:title},
    querySelectorAll:()=>[{textContent:'artist'}]});
  c.document={querySelectorAll:()=>[make('unrelated'),make('test'),make('test')]};
  const matches=collect();
  assert.equal(matches.length,2);
  assert.deepEqual([...matches[1].candidates[0].match_signals],['client_match','search_result','approximate']);
  c.Spicetify.Platform.History.location.pathname='/collection';
  assert.equal(collect().length,1);
});

test('settings stay between measured bars when dragged, restored or resized on any edge',()=>{
  const {workArea,frame}=setup().acPanel;
  const band=(top,bottom)=>({top,bottom,height:bottom-top,width:1200});
  const area=workArea(1200,900,band(61,810),band(0,70),band(798,900));
  assert.deepEqual({...area},{left:8,right:1192,top:78,bottom:790});
  const start={left:220,top:170,width:500,height:420};
  for(const edge of ['','n','s','e','w','ne','nw','se','sw']){
    for(const delta of [-2000,-12,12,2000]){
      const r=frame(area,start,edge,delta,delta);
      assert.ok(r.top>=78&&r.left>=8&&r.left+r.width<=1192&&r.top+r.height<=790);
      assert.ok(r.width>=360&&r.height>=220);
      if(edge){
        if(!edge.includes('w'))assert.equal(r.left,start.left);
        if(!edge.includes('e'))assert.equal(r.left+r.width,720);
        if(!edge.includes('n'))assert.equal(r.top,start.top);
        if(!edge.includes('s'))assert.equal(r.top+r.height,590);
        if(delta===12)assert.notDeepEqual({...r},start);
      }
    }
  }
  const small=workArea(310,320);
  const box=frame(small,start);
  assert.equal(box.width,294);
  assert.equal(box.top,small.top);
  assert.equal(box.top+box.height,small.bottom);
});
