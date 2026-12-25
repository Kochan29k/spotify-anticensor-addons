const test=require('node:test'),assert=require('node:assert/strict');
const {suggest}=require('../tools/author/offline.cjs');
const src={id:'1',url:'https://example.org/1',t:'Example song',a:['Example artist'],duration_ms:90000};
const row={queue_id:'x',source_id:'1',source_title:src.t,source_artists:src.a,source_duration_ms:90000,
  replacement_url:src.url,categories:['missing'],candidates:[]};
const track={spotify_id:'a'.repeat(22),title:src.t,artists:src.a,duration_ms:90000,status:'confirmed'};
const db={index:[src],known:new Map()};
test('offline proposals deduplicate, ignore incoming decisions and use the active file',()=>{
  const {rows,summary}=suggest(db,{rows:[row]},[track,track]);
  assert.equal(summary.strong,1);assert.equal(summary.pairs,1);
  assert.equal(rows[0].replacement_url,src.url);
  assert.equal(rows[0].candidates[0].status,undefined);
  assert.equal(rows[0].queue_id,'offline-x');
});
test('offline suggestions exclude occupied, rejected, ambiguous and incompatible tracks',()=>{
  const empty=(d,rows,tracks)=>assert.equal(suggest(d,{rows},tracks).rows.length,0);
  empty({...db,known:new Map([[track.spotify_id,{}]])},[row],[track]);
  empty(db,[row,{categories:['ready'],candidates:[track]}],[track]);
  empty(db,[{...row,saved:{candidate_decisions:{[track.spotify_id]:{status:'rejected'}}}}],[track]);
  empty({...db,index:[src,{...src,id:'2'}]},[row],[track]);
  empty(db,[row],[track,{...track,title:'different song'}]);
  for(const duration_ms of [undefined,100000])empty(db,[row],[{...track,duration_ms}]);
});
