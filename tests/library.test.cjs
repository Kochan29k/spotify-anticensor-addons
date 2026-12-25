const test=require('node:test'), assert=require('node:assert/strict');
const {scan}=require('../extensions/AntiCensorScanner.js');
const engine=require('../tools/scanner/engine.js');
const track={name:'Song',uri:'spotify:track:'+'A'.repeat(22),artists:[{name:'Band'}],duration_ms:123000};
test('liked songs support paging, cancellation and fail clearly on unsupported platforms',async()=>{
  let pages=[];
  const result=await scan(null,{getTracks:async ({offset=0})=>({totalCount:2,items:[{track:{...track,name:'Song'+offset}}]})},0,{progress:n=>pages.push(n)});
  assert.deepEqual(pages,[1,2]);assert.equal(result.rows.length,2);
  await assert.rejects(scan(null,{}),/не поддерживает/);
  await assert.rejects(scan(null,{getTracks:()=>{throw Error('unexpected call')}},0,{signal:{aborted:true}}),/остановлено/);
  const partial=await scan(null,{getTracks:()=>({items:[track],totalCount:3})});
  assert.equal(partial.warning,'repeated-page');
});
test('interactive matcher and CLI return same flags, scores and manual decisions',async()=>{
  const input=await scan(null,{getTracks:()=>({items:[track],totalCount:1})});
  const db=engine.fromIndex([{id:'1',t:'song',a:['band'],duration_ms:123050,u:'https://example.org/song'}]);
  const report=await engine.batch(input,db,[]);
  assert.deepEqual(report,engine.run(input,db,[]));
  assert.equal(report.rows[0].status,'strong_candidate');
  const rules=[{spotify_id:input.rows[0].spotify_id,yandex_id:'1',status:'Не совпадает'}];
  assert.equal((await engine.batch(input,db,rules)).rows[0].status,'blocked');
  await assert.rejects(engine.batch(input,db,[],null,{aborted:true}),/остановлено/);
});
