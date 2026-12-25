const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const read = file => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const runtime = read("tools/index-runtime.js");
const updater = read("tools/index-updater.js");

// Only the table structure used by the HTML source is needed here.
class TableParser {
  parseFromString(text) {
    const links = cell => Array.from(cell.matchAll(/<a [^>]*href="([^"]+)"[^>]*>(.*?)<\/a>/gs),
      m => ({ getAttribute: () => m[1], textContent: m[2].replace(/&amp;/g,"&").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/&quot;/g,'"') }));
    return {querySelectorAll: () => Array.from(text.matchAll(/<tr>(.*?)<\/tr>/gs), row => ({
      querySelectorAll: () => Array.from(row[1].matchAll(/<td>(.*?)<\/td>/gs), cell => ({
        querySelector: () => links(cell[1])[0], querySelectorAll: () => links(cell[1])
      }))
    }))};
  }
}
function start(files, initial = [], storage = new Map([["ac_update_behavior","auto"]]), rules=[]) {
  const noop = () => {};
  const window = {addEventListener: noop, dispatchEvent: noop};
  const context = { window, Event, DOMParser: TableParser, URL, setTimeout: noop, setInterval: noop,
    document: { getElementById: noop, addEventListener: noop },
    localStorage: {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
    MI: initial, SPOTIFY_MATCHES: rules, MT:new Map(), MTT:new Map(), tracksById:new Map(),
    spotifyMatchRows:null, spotifyMatches:null, NR:String, TKey:String,
    fetch:async url => {
      const base = url.includes("Hazzz895") ? "0" : "1";
      const value = files[base+new URL(url).pathname.split("/").pop()];
      return {ok:value!==false, text:async()=>value, json:async()=>value||[]};
    }};
  vm.runInNewContext(runtime.slice(runtime.indexOf("function VM("),runtime.indexOf("var MTT ="))+updater,context);
  return window.__AC_INDEX_UPDATER;
}
function fixture() {
  const template = "raw.githubusercontent.com/source/repo/main/%%";
  const ids = Array.from({length:101},(_,i)=>i+1);
  const tracks = Object.fromEntries(ids.map(id=>[id,{title:"Track "+id,artists:[{name:"Singer"}]}]));
  tracks[1] = {title:"Incomplete"};
  return {
    "0README.md":'<tr><td>1</td><td><a href="https://music.yandex.ru/track/1">Fallback</a></td><td><a href="artist">Artist</a></td></tr>',
    "1README.md":"[Other](https://music.yandex.ru/track/2) [Name](https://music.yandex.ru/artist/3)",
    "0list_v2.json":{sources:[{tracksStorages:[{urlTemplate:template,trackIds:[1],tracks:{2:99}}]}]},
    "1list_v2.json":{sources:[{tracks, tracksStorages:[{urlTemplate:template.replace("source","second"),trackIds:ids.map(id=>({id,durationMs:123000}))}]}]}
  };
}
test("auto refresh merges full JSON, README fallback, direct URLs and restores cache",async()=>{
  const files=fixture(), store=new Map([["ac_update_behavior","auto"]]);
  const api=start(files,[],store);
  assert.equal((await api.check()).status,"updated automatically");
  const rows=api.exportSnapshot().tracks;
  assert.equal(rows.length,101);
  assert.equal(rows[0].t,"fallback");
  assert.equal(rows[0].duration_ms,undefined);
  assert.match(rows[0].u,/source\/repo/);
  const two=rows.find(x=>x.id==="2");
  assert.equal(two.t,"track 2");
  assert.equal(two.duration_ms,123000);
  assert.match(two.u,/second\/repo\/main\/2$/);
  assert.equal(start(files,[],store).status().activeTracks,101);
  assert.equal((await api.check()).status,"up to date");
  files["1list_v2.json"].sources[0].tracksStorages[0].trackIds.pop();
  assert.equal((await api.check()).status,"update available");
  api.setBehavior("auto");
  assert.equal(api.status().activeTracks,101);
  files["1list_v2.json"]=false;
  assert.equal((await api.check()).status,"error");
  assert.equal(api.status().activeTracks,101);
});
test("ask waits for consent, auto accepts additive changes",async()=>{
  const api=start(fixture(),[],new Map());
  assert.equal((await api.check()).status,"update available");
  assert.equal(api.status().activeTracks,0);
  api.setBehavior("auto");
  assert.equal(api.status().activeTracks,101);
});
test("older public rules and conflicting mappings cannot silently override bundled matches",async()=>{
  const rule={spotify_id:"A".repeat(22),yandex_id:"1",status:"verified_review"};
  for(const newer of [[],[{...rule,yandex_id:"2"}],[{...rule,status:"Не совпадает"}]]){
    const files=fixture();
    files["1spotify-matches.json"]=newer;
    const api=start(files,[],undefined,[rule]);
    assert.equal((await api.check()).status,"update available");
    assert.equal(api.status().activeTracks,101);
    api.setBehavior("auto");
    assert.equal(api.exportSnapshot().matches[0].yandex_id,"1");
    assert.equal(api.exportSnapshot().matches[0].status,rule.status);
  }
});
const dir=process.env.AC_CATALOG_FIXTURES;
test("compare PowerShell and runtime on captured manifests",{skip:!dir},async()=>{
  const files={};
  for(const i of [0,1]) for(const name of ["README.md","list_v2.json"]){
    const body=fs.readFileSync(path.join(dir,i+name),"utf8");
    files[i+name]=name.endsWith("json")?JSON.parse(body):body;
  }
  const api=start(files);
  assert.equal((await api.check()).status,"updated automatically");
  const expected=JSON.parse(fs.readFileSync(path.join(dir,"data/merged.json"),"utf8"));
  const actual=new Map(api.exportSnapshot().tracks.map(x=>[x.id,x]));
  assert.equal(actual.size,expected.length);
  const diffs=[];
  for(const {id,url,t,a,v,duration_ms} of expected){
    const row=actual.get(id);
    if(!row||JSON.stringify([row.u,row.t,row.a,row.v,row.duration_ms])!==JSON.stringify([url,t,a,v,duration_ms]))diffs.push({id,t,a,v,row});
  }
  assert.equal(diffs.length,0,JSON.stringify(diffs.slice(0,2)));
});
