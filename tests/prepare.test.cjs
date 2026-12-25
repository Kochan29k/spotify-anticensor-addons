const test=require('node:test'),assert=require('node:assert/strict');
const {prepare}=require('../tools/scanner/prepare-rules.cjs');
test('offline review draft requires matching decisions, unchanged version and unclaimed ID',()=>{
  const id='a'.repeat(22),url='https://example.org/audio';
  const d={decision_id:'d1',schema:'spotify-track-review-decisions',schema_version:1,record_type:'decision',scope:'candidate',status:'confirmed',
    reviewed_at:'2026-01-01T00:00:00Z',source_id:'1',spotify_ids:[id],replacement_url:url};
  const track={id:'1',t:'Example',a:['Artist'],url,duration_ms:90000,v:[]};
  const rule={spotify_id:id,yandex_id:'1',status:'verified_review'};
  const draft={format:'anticensor-review-draft-v1',proposed:[{rule,decision_id:'d1',duration_ms:90000,version:[],replacement_url:url}],blocked:[]};
  const before=JSON.stringify(draft), rules=[];
  assert.equal(prepare(draft,[d],[track],rules).additions.length,1);
  assert.equal(rules.length,0);assert.equal(JSON.stringify(draft),before);
  assert.throws(()=>prepare(draft,[],[track],[]));
  assert.throws(()=>prepare(draft,[d],[{...track,v:['live']}],[]));
  assert.throws(()=>prepare(draft,[d],[track],[{...rule,status:'Не совпадает'}]));
  assert.throws(()=>prepare(draft,[d,{...d,decision_id:'x',status:'rejected'}],[track],[]));
});
