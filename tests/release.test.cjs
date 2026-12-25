// Offline tests for the actual bundle. Run with node --test tests/release.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash } = require('node:crypto');
const vm = require('node:vm');

const bytes = path => readFileSync(join(__dirname, '..', path));
const read = path => bytes(path).toString('utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
const bundle = new vm.Script(read('extensions/AntiCensor.js'));
const A = 'A'.repeat(22), B = 'B'.repeat(22);
const url = 'https://raw.githubusercontent.com/test/catalog/main/';
const flush = () => new Promise(resolve => setImmediate(resolve));
const noop = () => {};

function emitter() {
  const listeners = new Map();
  return {
    addEventListener(key, fn) {
      if (!listeners.has(key)) listeners.set(key, new Set());
      listeners.get(key).add(fn);
    },
    removeEventListener(key, fn) { listeners.get(key)?.delete(fn); },
    count(key) { return listeners.get(key)?.size || 0; },
    emit(key) { for (const fn of [...(listeners.get(key) || [])]) fn({type:key,preventDefault:noop,stopPropagation:noop}); }
  };
}

async function boot(options = {}) {
  const audio = [], timers = new Set(), intervals = new Set(), menu = [], notices = [];
  const cache = options.cache || {};
  let muted = !!options.muted;
  const win = { ...emitter(), dispatchEvent(event) { this.emit(event.type); } };
  const player = {
    ...emitter(), playing: true,
    data: {item: {uri: 'spotify:track:' + (options.id || A), name: 'Test', artists: []}},
    getMute: () => muted, setMute(value) { muted = value; },
    getVolume: () => 0.5, setVolume: noop, getProgress: () => 3500,
    isPlaying() { return this.playing; }
  };
  function element(tag) {
    const el = {
      ...emitter(), style: {setProperty: noop}, dataset: {},
      classList: {add: noop, remove: noop, toggle: noop, contains: () => false},
      setAttribute(key, value) { this[key] = value; },
      removeAttribute(key) { delete this[key]; },
      appendChild(child) { child.isConnected = true; },
      remove() { this.isConnected = false; },
      querySelector: () => null, querySelectorAll: () => [],
      replaceChildren(source) { this.source = source; },
      readyState: options.readyState ?? 4, currentTime: 0, paused: true,
      pause() { this.paused = true; }, load: noop,
      play() {
        if (options.play) return options.play.call(this);
        this.paused = false;
        this.emit('playing');
        return Promise.resolve();
      }
    };
    if (tag === 'audio') audio.push(el);
    return el;
  }
  const buttons = new Map();
  const shuffle = {parentElement:{insertBefore(el) {
    buttons.set(el.id,el);
    el.isConnected=true;
  }}};
  const document = {
    ...emitter(), readyState: 'loading', body: element(), head: element(), documentElement: element(),
    createElement: element, getElementById: key => buttons.get(key) || null,
    querySelector: s=>s==='[data-testid="control-button-shuffle"]' ? shuffle : null,
    querySelectorAll: selector => selector === 'audio[data-ac-replacement]'
      ? audio.filter(el => el.isConnected && el['data-ac-replacement']) : []
  };
  const context = {
    window: win, document, navigator: {language: 'ru'}, Event, URL, AbortSignal,
    console: {warn: noop, error: noop}, MutationObserver: class { observe() {} },
    localStorage: {
      getItem: key => cache[key] ?? null,
      setItem(key, value) { cache[key] = String(value); },
      removeItem(key) { delete cache[key]; }
    },
    setTimeout(fn, delay) { const task = {fn, delay}; timers.add(task); return task; },
    clearTimeout: task => timers.delete(task),
    setInterval(fn) { intervals.add(fn); return fn; }, clearInterval: fn => intervals.delete(fn),
    Spicetify: {
      Player: player, Platform: {}, showNotification: message => notices.push(message),
      ContextMenu: {Item: class { constructor(...args) { menu.push(args); } register() {} }}
    },
    fetch: options.fetch || (async () => ({
      ok: true, json: async () => ({tracks: options.db ?? {[A]: url + 'a', [B]: url + 'b'}})
    }))
  };
  bundle.runInNewContext(context);
  await flush();
  function tick(delay = 300) {
    if (delay === 300) tick(0);
    for (const task of [...timers]) if (task.delay === delay && timers.delete(task)) task.fn();
  }
  return {win, audio, player, tick, timers, intervals, menu, notices, cache, buttons};
}

function stopped(app, muted = false) {
  assert.equal(app.win.__AC_M().ses, false);
  assert.equal(app.player.getMute(), muted);
  assert.equal(app.audio.some(el => !el.paused), false);
  assert.equal(app.player.count('onplaypause'), 0);
  assert.ok(![...app.timers].some(task => task.delay === 12000));
}

test('release, installer bytes and exact embedded catalogs', async () => {
  const {win} = await boot();
  assert.equal(win.__AC_VERSION, '1.3.3');
  const hash = createHash('sha256').update(bytes('tools/install.ps1')).digest('hex').toUpperCase();
  assert.ok(read('install.bat').includes('EXPECTED_SHA256=' + hash));
  assert.ok(read('install.bat').includes('/v' + win.__AC_VERSION + '/tools/install.ps1'));
  assert.ok(read('tools/install.ps1').includes("$releaseTag = 'v" + win.__AC_VERSION + "'"));
  const rows = JSON.parse(read('data/merged.json')).map(({url, ...row}) => ({...row, u: url}));
  assert.equal(rows.length, JSON.parse(read('data/index.json')).n);
  assert.deepEqual(JSON.parse(JSON.stringify(win.__AC_INDEX)), rows);
  assert.deepEqual(JSON.parse(JSON.stringify(win.__AC_SPOTIFY_MATCHES)), JSON.parse(read('data/spotify-matches.json')));
  for (const file of ['tools/playback.js', 'tools/panel.js', 'extensions/AntiCensorBadges.js', 'extensions/AntiCensorIntegration.js']) {
    assert.ok(read('extensions/AntiCensor.js').includes(read(file).trim()), file);
  }
});

for (const [name, fetch] of Object.entries({
  offline: async () => { throw Error('offline'); },
  hanging: () => new Promise(noop),
  invalid: async () => ({ok:true, json:async () => ({})})
})) test('embedded playback without legacy DB: ' + name, async () => {
  const app = await boot({fetch, cache: {anticensor_db_cache:'broken'}});
  const track = app.win.__AC_INDEX[0];
  Object.assign(app.player.data.item, {name:track.t, artists:track.a.map(name => ({name}))});
  app.tick();
  assert.equal(app.player.count('songchange'), 1);
  assert.equal(app.audio[0].src, track.u);
  assert.equal(app.audio[0].paused, false);
});

test('manual rule wins over stale legacy record, explicit negative blocks playback', async () => {
  const id = '67HNa65y6RRMffGxf53ew9';
  const app = await boot({id, db:{[id]:url+'145749448'}});
  app.tick();
  assert.match(app.audio[0].src, /\/45551598$/);
  const negative = app.win.__AC_SPOTIFY_MATCHES.find(x => x.status === 'Не совпадает').spotify_id;
  const blocked = await boot({id:negative, db:{[negative]:url+'other'}});
  blocked.tick();
  assert.equal(blocked.audio.length, 0);
});

for (const code of [2,3,4]) test('media error ' + code + ' restores original', async () => {
  const app = await boot();
  app.tick();
  assert.equal(app.player.getMute(), true);
  const el = app.audio[0];
  el.error = {code};
  el.emit('error');
  if (code === 4) {
    assert.equal(el.source.type, 'audio/mp4');
    el.source.emit('error');
  }
  stopped(app);
});

test('play rejection and load timeout restore original', async () => {
  const rejected = await boot({play: () => Promise.reject(Error('cannot play'))});
  rejected.tick();
  await flush();
  stopped(rejected);
  for (const readyState of [0, 4]) {
    const app = await boot({readyState, play: () => new Promise(noop)});
    app.tick();
    app.tick(12000);
    assert.equal(app.player.getMute(),false);
    assert.equal(app.win.__AC_M().loading,true);
    app.tick(30000);
    stopped(app);
  }
});

test('user mute survives failure', async () => {
  const app = await boot({muted:true});
  app.tick();
  app.audio[0].emit('error');
  stopped(app, true);
});

test('paused loading does not time out, resume resyncs, buffering has a deadline', async () => {
  const app = await boot({readyState:0});
  app.tick();
  app.player.playing = false;
  app.player.emit('onplaypause');
  app.tick(12000);
  const el = app.audio[0];
  el.readyState = 4;
  el.emit('canplay');
  assert.equal(el.paused, true);
  app.player.playing = true;
  app.player.emit('onplaypause');
  assert.equal(el.currentTime, 3.5);
  assert.equal(el.paused, false);
  el.emit('waiting');
  assert.equal(app.player.getMute(),false);
  assert.equal(el.muted,true);
  app.tick(12000);
  app.tick(30000);
  stopped(app);
});

test('preloaded audio becomes active and is parked on the next switch', async () => {
  const app = await boot();
  app.player.data.nextItems = [{uri:'spotify:track:' + B}];
  app.tick();
  const next = app.audio[1];
  assert.equal(next['data-ac-preload'], '1');
  app.player.data.item = app.player.data.nextItems.pop();
  app.player.emit('songchange');
  app.tick(0);
  assert.equal(app.audio.length, 2);
  assert.equal(next['data-ac-replacement'], '1');
  assert.equal(next.paused, false);
  app.player.emit('songchange');
  assert.equal(next.isConnected, true);
  assert.equal(next['data-ac-preload'], '1');
  stopped(app);
});

test('late error from previous generation cannot release the current track', async () => {
  let reject;
  const app = await boot({play() {
    if (!reject) return new Promise((_, fail) => { reject = fail; });
    this.paused=false;
    this.emit('playing');
    return Promise.resolve();
  }});
  app.tick();
  const old = reject;
  app.player.data.item.uri = 'spotify:track:' + B;
  app.player.emit('songchange');
  app.tick();
  old(Error('stale'));
  await flush();
  assert.equal(app.win.__AC_M().ses, true);
  assert.equal(app.player.getMute(), true);
  assert.equal(app.player.count('onplaypause'), 1);
});

test('ended and menu removal clean up listeners and intervals', async () => {
  const app = await boot();
  const initial = app.intervals.size;
  for (let i = 0; i < 5; i++) {
    app.tick();
    app.audio.at(-1).emit('ended');
    stopped(app);
    assert.equal(app.intervals.size, initial);
    app.player.emit('songchange');
  }
  app.tick();
  app.menu.at(-1)[1]([app.player.data.item.uri]);
  stopped(app);
});

test('old pending snapshot and duplicate IDs cannot replace the current database', async () => {
  const app = await boot({cache:{ac_pending_source_update:'{"data":[],"matches":[]}'}});
  assert.equal(app.cache.ac_pending_source_update, undefined);
  const before = app.win.__AC_INDEX;
  assert.throws(() => app.win.__AC_INDEX_UPDATER.importSnapshot({tracks:Array(100).fill(before[0]),matches:[]}));
  assert.equal(app.win.__AC_INDEX, before);
});

test('badge updates process the complete batch once and discard prior DOM references', () => {
  let observe, scans = 0;
  const tasks = [];
  const document = {
    readyState: 'complete', body: {}, querySelectorAll: () => [], querySelector: () => null,
    getElementById: key => key === 'ac-badge-style' ? {} : null
  };
  vm.runInNewContext(read('extensions/AntiCensorBadges.js'), {
    window: {addEventListener: noop}, document,
    MutationObserver: class {constructor(fn) { observe = fn; } observe() {}},
    setTimeout(fn, delay) { if (delay === 200) tasks.push(fn); return tasks.length; },
    setInterval: noop
  });
  for (let i = 0; i < 50; i++) {
    for (let j = 0; j < 2; j++) {
      const target = {nodeType:1, isConnected:true, matches:()=>false,
        querySelectorAll() { scans++; return []; }};
      observe([{type:'attributes', target}]);
    }
    assert.equal(tasks.length, 1);
    tasks.shift()();
  }
  assert.equal(scans, 200);
});

test('MP4 retry can play and late errors do not survive removal', async () => {
  const app = await boot({readyState:0});
  app.tick();
  const el = app.audio[0];
  el.error = {code:4};
  el.emit('error');
  const source=el.source;
  el.readyState = 4;
  el.emit('canplay');
  app.tick(12000);
  assert.equal(el.paused, false);
  assert.equal(el.currentTime, 3.5);
  app.player.emit('songchange');
  assert.equal(source.count('error'), 0);
  stopped(app);
});

test('EXPLT waits for playing, follows seeks and reuses the same element across switches',async()=>{
  const app=await boot({readyState:0});
  app.tick();
  const btn=app.buttons.get('ac-swap'), el=app.audio[0];
  assert.equal(btn.dataset.loading,'1');
  assert.equal(app.player.getMute(),false);
  app.tick(12000);
  app.player.getProgress=()=>26400;
  el.readyState=4;
  el.emit('canplay');
  assert.equal(el.currentTime,26.4);
  assert.equal(btn.dataset.loading,'0');
  assert.equal(app.player.getMute(),true);
  for(let i=0;i<6;i++) {
    btn.emit('click');
    assert.equal(app.player.getMute(),false);
    assert.equal(el.paused,true);
    app.player.getProgress=()=>40000+i*1000;
    btn.emit('click');
    assert.equal(app.audio.length,1);
    assert.equal(el.currentTime,40+i);
    assert.equal(el.muted,false);
    assert.equal(app.player.getMute(),true);
    assert.equal(app.player.count('onplaypause'),1);
  }
});
test('silent wait is opt-in and ends at 12 seconds even on slow success',async()=>{
  const app=await boot({readyState:0,cache:{ac_ui_settings:JSON.stringify({originalWhileLoading:false})}});
  app.tick();
  assert.equal(app.player.getMute(),true);
  app.tick(12000);
  assert.equal(app.player.getMute(),false);
  app.player.getProgress=()=>16000;
  const el=app.audio[0];
  el.readyState=4;
  el.emit('canplay');
  assert.equal(el.currentTime,16);
  assert.equal(app.player.getMute(),true);
  assert.equal(el.muted,false);
});
test('error retries continue automatically and EXPLT cancels backoff',async()=>{
  const app=await boot({readyState:0});
  app.tick();
  const btn=app.buttons.get('ac-swap');
  app.audio[0].emit('error');
  assert.equal(btn.dataset.loading,'1');
  app.tick(1500);
  assert.equal(app.audio.length,2);
  app.audio[1].emit('error');
  app.tick(3000);
  assert.equal(app.audio.length,3);
  app.audio[2].readyState=4;
  app.audio[2].emit('canplay');
  assert.equal(app.win.__AC_M().ses,true);
  app.audio[2].emit('error');
  btn.emit('click');
  app.tick(1500);
  assert.equal(btn.dataset.loading,'0');
  assert.equal(app.audio.length,3);
  stopped(app);
});
test('cancel during loading or change track before retry prevents a late switch',async()=>{
  const app=await boot({readyState:0});
  app.tick();
  const btn=app.buttons.get('ac-swap');
  btn.emit('click');
  const el=app.audio[0];
  el.readyState=4;
  el.emit('canplay');
  stopped(app);
  btn.emit('click');
  assert.equal(el.paused,false);
  el.emit('error');
  app.player.data.item.uri='spotify:track:'+B;
  app.player.emit('songchange');
  app.tick(1500);
  assert.equal(app.audio.length,1);
  app.tick();
  assert.equal(app.audio[1].src,url+'b');
});
test('retain two previous items and warm two upcoming, evict on skip and queue change',async()=>{
  const ids='ABCDEFG'.split('').map(c=>c.repeat(22));
  const item=id=>({uri:'spotify:track:'+id});
  const app=await boot({db:Object.fromEntries(ids.map(id=>[id,url+id]))});
  for(let i=0;i<5;i++){
    app.player.data.item=item(ids[i]);
    app.player.data.nextItems=ids.slice(i+1).map(item);
    if(i)app.player.emit('songchange');
    app.tick();
    assert.equal(app.audio.filter(a=>a.isConnected).length,Math.min(i,2)+3);
    assert.equal(app.audio.filter(a=>!a.paused).length,1);
    assert.equal(app.audio.length,i+3);
  }
  assert.equal(app.audio[0].isConnected,false);
  app.player.data.nextItems=[];
  for(const fn of [...app.intervals])fn();
  assert.equal(app.audio.filter(a=>a.isConnected).length,3);
  app.player.data.item=item(ids[3]);
  app.player.emit('songchange');
  app.tick();
  assert.equal(app.audio[3].paused,false);
  assert.equal(app.audio.length,7);
});
test('user mute and pause survive retry and delayed ready',async()=>{
  const app=await boot({readyState:0,muted:true});
  app.tick();
  app.audio[0].emit('error');
  app.player.playing=false;
  app.tick(1500);
  const el=app.audio[1];
  el.readyState=4;
  el.emit('canplay');
  assert.equal(el.paused,true);
  app.player.playing=true;
  app.player.emit('onplaypause');
  assert.equal(el.muted,true);
  app.buttons.get('ac-swap').emit('click');
  stopped(app,true);
});

test('seek completion alone never mutes original before play has succeeded',async()=>{
  const app=await boot({play(){this.paused=false;return new Promise(noop)}});
  app.tick();
  const el=app.audio[0];
  el.emit('seeked');
  assert.equal(app.player.getMute(),false);
  assert.equal(el.muted,true);
  app.player.getProgress=()=>31500;
  el.emit('playing');
  assert.equal(el.currentTime,31.5);
  assert.equal(app.player.getMute(),false);
  el.emit('seeked');
  assert.equal(app.player.getMute(),true);
  assert.equal(el.muted,false);
  el.readyState=2;
  el.emit('waiting');
  assert.equal(app.player.getMute(),false);
  assert.equal(el.muted,true);
  el.readyState=4;
  el.emit('playing');
  assert.equal(app.player.getMute(),true);
  assert.equal(el.muted,false);
});
test('a stalled request is retried, while ongoing progress extends its deadline',async()=>{
  const app=await boot({readyState:0});
  app.tick();
  app.tick(12000);
  const deadline=[...app.timers].find(t=>t.delay===30000);
  assert.ok(deadline);
  app.audio[0].emit('progress');
  assert.equal(app.timers.has(deadline),false);
  app.tick(30000);
  app.tick(1500);
  assert.equal(app.audio.length,2);
  assert.equal(app.player.getMute(),false);
  assert.equal(app.audio[0].isConnected,false);
});
