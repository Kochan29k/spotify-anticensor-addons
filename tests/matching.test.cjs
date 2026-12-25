'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const {catalog,find}=require('../tools/scanner/match.cjs');
const names=require('../tools/scanner/review/names.js');
const read=name=>fs.readFileSync(path.join(__dirname,'../tools',name),'utf8');
const prefix='raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main/tracks/';
const spotify={title:'Ночной город',artists:['Холод'],duration_ms:120000};
const storage=(ids,url=prefix)=>({urlTemplate:url+'%%',trackIds:ids});
const manifest=(ids,url)=>JSON.stringify({sources:[{tracksStorages:[storage(ids,url)]}]});
const line=(name,artist)=>'<tr><a href="/track/1">'+name+'</a><a href="/artist/2">'+artist+'</a></tr>';
const files=[manifest([{id:1,durationMs:120245}]),line('Ночной город','Холод'),manifest([]),''];

test('both artist and title can be transliterated in either direction, but require review',()=>{
  const latin={title:'Nochnoy gorod',artists:['Kholod'],duration_ms:120000};
  for (const [track,source] of [[latin,spotify],[spotify,latin]]) {
    const match=find(track,catalog([files[0],line(source.title,source.artists[0]),...files.slice(2)]));
    assert.equal(match.status,'review');
    assert.deepEqual(match.candidates[0].flags,['artist_spelling','transliteration']);
  }
  for(const [a,b] of [['Щука','Schuka'],['Холод','Holod'],['Ёлки','Yolki'],['Тёмный','Temnyi'],['Хьюстон','Khiuston']])
    assert.ok(names.equivalent(a,b),a);
});
test('same duration and artist alone only produce audition hints',()=>{
  const track={...spotify,title:'City at night'};
  const match=find(track,catalog(files));
  assert.equal(match.status,'unmatched');
  assert.deepEqual(match.hints,[{source_id:'1',delta_ms:245}]);
  const alias=catalog(files,[{source_id:'1',titles:['City at night']}]);
  assert.equal(find(track,alias).status,'review');
  assert.equal(find({...track,artists:['Другой']},alias).status,'unmatched');
  assert.equal(find({...track,title:'City at night - Live'},catalog(files)).hints.length,0);
});
test('only the selected URL can provide timing for a strong match',()=>{
  const index=[{id:'1',url:'https://'+prefix+'1'}];
  const alternate='raw.githubusercontent.com/fcensor-data/FkCensorData_02/refs/heads/main/tracks/';
  const other=manifest([{id:1,durationMs:120250}],alternate);
  const db=catalog([manifest([1]),files[1],other,''],[],index);
  const m=find(spotify,db);
  assert.equal(m.status,'review');
  assert.ok(m.candidates[0].flags.includes('other_url_duration'));
  const mismatch=catalog([manifest([{id:1,durationMs:130000}]),files[1],other,''],[],index);
  assert.equal(find(spotify,mismatch).candidates[0].delta_ms,10000);
  assert.equal(find(spotify,catalog([manifest([{id:1,durationMs:-7}]),...files.slice(1)])).status,'candidate');
});
test('masked titles and spelling changes stay out of strong matches, numbered songs stay distinct',()=>{
  assert.equal(find({...spotify,title:'Ночной ####'},catalog(files)).status,'review');
  assert.equal(find({...spotify,title:'Ночной город 2'},catalog(files)).status,'unmatched');
  assert.equal(find({...spotify,title:'Ночной город - Remix'},catalog(files)).status,'review');
  assert.equal(find({...spotify,title:'Nochnoy gorod'},catalog([manifest([1]),...files.slice(1)])).status,'review');
});
function row(id,ms) {
  return {id:String(id),t:'город',a:['холод'],v:[],u:'https://'+prefix+id,...(ms?{duration_ms:ms}:{})};
}
function runtime(rows) {
  const context=vm.createContext({MI:rows,SPOTIFY_MATCHES:[
    {spotify_id:'manual',yandex_id:'2'},{spotify_id:'blocked',yandex_id:'1',status:'Не совпадает'}],
    window:{addEventListener(){},dispatchEvent(){}},Event,URL,console});
  vm.runInContext(read('index-runtime.js'),context);
  return context;
}
test('runtime checks duration after ID rules and does not guess between ambiguous or unknown durations',()=>{
  const item={name:'Город',artists:[{name:'Холод'}],duration:{milliseconds:120000}};
  const c=runtime([row(1,120055),row(2,160000)]);
  assert.equal(c.LA(item,'x'),row(1).u);
  assert.equal(c.LA(item,'manual'),row(2).u);
  assert.equal(c.LA(item,'blocked'),null);
  assert.equal(c.LA({...item,duration:null},'x'),null);
  for(const ms of [undefined,122000]) assert.equal(runtime([row(1,ms),row(2,160000)]).LA(item,'x'),null);
  assert.equal(runtime([row(1,119900),row(2,120050)]).LA(item,'x'),null);
  const diag=runtime([row(1,150000)]).window.__AC_LOOKUP_DIAG('x','Город',['Холод'],120000);
  assert.equal(diag.reason,'duration-mismatch');
  assert.equal(diag.selectedReplacement,null);
  assert.equal(diag.candidates[0].deltaMs,30000);
  assert.equal(runtime([row(1)]).LA(item,'x'),row(1).u);
  assert.equal(runtime([row(1)]).LA({...item,name:'Город (Ремикс)'},'x'),null);
  assert.equal(runtime([{...row(1),v:['live']}]).LA({...item,name:'Город (Лайв)'},'x'),row(1).u);
});
test('updater preserves selected manifest times through live snapshots, URLs and escaped Markdown',async()=>{
  const c=runtime([]);
  c.SPOTIFY_MATCHES=[];
  const cache=new Map([['ac_update_behavior','auto']]);
  const ids=Array.from({length:100},(_,i)=>i+1);
  const md=ids.map(id=>'[Город \\[ночь\\] &amp; свет](https://music.yandex.ru/track/'+id+') [Холод](https://music.yandex.ru/artist/2)').join('\n');
  const first={sources:[{tracks:{2:{durationMs:123000}},tracksStorages:[storage([{id:1,durationMs:120000},2,3])]}]};
  const second={sources:[{tracksStorages:[storage(ids.map(id=>({id,durationMs:150000})),'raw.githubusercontent.com/test/files/main/')]}]};
  Object.assign(c,{
    localStorage:{getItem:k=>cache.get(k),setItem:(k,v)=>cache.set(k,v),removeItem:k=>cache.delete(k)},
    document:{getElementById:()=>null},setTimeout(){},setInterval(){},
    DOMParser:class {parseFromString(){return {querySelectorAll:()=>[{querySelectorAll:()=>[
      {},{querySelector:()=>({getAttribute:()=>'/track/1',textContent:'Город'})},
      {querySelectorAll:()=>[{textContent:'Холод'}]}
    ]}]};}},
    fetch:async url=>({ok:true,text:async()=>md,json:async()=>url.includes('spotify-matches')?[]:
      url.includes('Hazzz895')?first:second})
  });
  vm.runInContext(read('index-updater.js'),c);
  const updater=c.window.__AC_INDEX_UPDATER;
  const result=await updater.check();
  assert.equal(result.status,'updated automatically',result.message);
  const snapshot=updater.exportSnapshot();
  const byId=new Map(snapshot.tracks.map(t=>[t.id,t]));
  assert.equal(byId.get('1').duration_ms,120000);
  assert.equal(byId.get('2').duration_ms,123000);
  assert.equal(byId.get('2').t,'город свет');
  assert.equal(byId.get('3').duration_ms,undefined);
  assert.equal(byId.get('4').duration_ms,150000);
  assert.equal((await updater.check()).status,'up to date');
  byId.get('1').duration_ms=-10;
  assert.throws(()=>updater.importSnapshot(snapshot),/Invalid/);
});
