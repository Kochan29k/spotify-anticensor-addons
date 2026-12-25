'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {scan,row}=require('../extensions/AntiCensorScanner.js');
const {catalog,find,run,csv}=require('../tools/scanner/match.cjs');
const id='A'.repeat(22);
const entry={name:'Ёлки',artists:[{name:'Группа'}],duration:{milliseconds:100000},
  uri:'spotify:track:'+id,isPlayable:false};
const track=row(entry,0);
const storage=tracks=>JSON.stringify({sources:[{tracksStorages:[
  {trackIds:tracks,urlTemplate:'raw.githubusercontent.com/fixture/tracks/%%'}]}]});
const html=(key,name)=>'<tr><a href="/track/'+key+'">'+name+'</a><a href="/artist/1">Группа</a></tr>';
const md=(key,name)=>'['+name+'](https://music.yandex.ru/track/'+key+') [Группа](https://music.yandex.ru/artist/1)';
const record={id:7,durationMs:100124};
function fixture(extra=[],text='',second=[],markdown='') {
  return catalog([storage([record,...extra]),html(7,'Елки')+text,storage(second),markdown]);
}
const input=rows=>({format:'anticensor-scanner-v1',rows});
test('pagination retains unavailable entries, repeated IDs and rows without an ID', async()=>{
  const entries=[entry,{track:entry},null];
  const data=await scan(id,{getContents:async(uri,{offset})=>{
    assert.equal(uri,'spotify:playlist:'+id);
    return {items:entries.slice(offset,offset+2),totalLength:3};
  }},3);
  assert.deepEqual(data.pages,[2,1]);
  assert.equal(data.warning,null);
  assert.deepEqual(data.rows.map(t=>t.spotify_id),[id,id,null]);
  assert.deepEqual(data.rows.map(t=>t.playable),[false,false,null]);
  assert.equal(row({...entry,uri:entry.uri+':bad'},0).spotify_id,null);
  assert.equal(data.rows[2].position,3);
});
test('repeated page and inconsistent counts generate warnings',async()=>{
  const api={getContents:async()=>({items:[entry],total:2})};
  assert.equal((await scan(id,api,2)).warning,'repeated-page');
  assert.equal((await scan(id,{getContents:async()=>({items:[entry],total:1})},2)).warning,'count-mismatch');
  await assert.rejects(scan('bad-id',api),/Invalid/);
});
test('two manifests merge by source ID while preserving each duration and origin',()=>{
  const db=fixture([], '',[record],md(7,'Ёлки'));
  assert.equal(db.byId.size,1);
  assert.equal(db.byId.get('7').records.length,2);
  assert.equal(find(track,db).status,'strong_candidate');
  const conflict=fixture([], '',[{id:7,durationMs:105000}],md(7,'Ёлки'));
  assert.equal(find(track,conflict).status,'review');
  assert.ok(find(track,conflict).candidates[0].flags.includes('sources_disagree'));
});
test('duration, primary credit, alternate versions and similar titles limit confidence',()=>{
  const db=fixture();
  const search=fields=>find({...track,...fields},db);
  assert.equal(search({duration_ms:null}).status,'candidate');
  assert.equal(search({duration_ms:108000}).status,'review');
  assert.equal(search({artists:['Другой']}).status,'unmatched');
  assert.equal(search({artists:['Другой','Группа']}).status,'review');
  assert.equal(search({title:'Elki'}).status,'review');
  assert.ok(search({title:'Ёлки - Live'}).candidates[0].flags.includes('version'));
  assert.equal(search({title:'Ничего общего'}).status,'unmatched');
});
test('same duration with another title by same artist prevents confident assignment',()=>{
  const db=fixture([{id:8,durationMs:100124}],html(8,'Другие елки'));
  const match=find(track,db);
  assert.equal(match.status,'review');
  assert.deepEqual(match.candidates.map(c=>c.source_id),['7','8']);
});
test('manual positives, negatives and stale references override the independent search',()=>{
  for (const [yandex_id,status,want] of [['7','verified_review','manual'],['7','Не совпадает','blocked'],
    ['8','verified_review','missing_manual']]) {
    const report=run(input([track]),fixture(),[{spotify_id:id,yandex_id,status}]);
    assert.equal(report.rows[0].status,want);
    assert.equal(report.rows[0].automatic_status,'strong_candidate');
    assert.equal(report.summary.unavailable,1);
    assert.equal(report.summary.holdout.tested,Number(want!=='blocked'));
  }
});
test('shared releases and relinked IDs require review',()=>{
  const other={...track,position:2,spotify_id:'B'.repeat(22)};
  const report=run(input([track,other]),fixture(),[]);
  assert.deepEqual(report.rows.map(t=>t.status),['review','review']);
  assert.equal(run(input([{...track,original_spotify_id:other.spotify_id}]),fixture(),[]).rows[0].status,'review');
});
test('CSV escapes embedded quotes and protects formula-like titles',()=>{
  const db=fixture();
  const report=run(input([{...track,title:'=1+"x"'}]),db,[]);
  assert.ok(csv(report.rows,db).includes('"\'=1+""x"""'));
});
