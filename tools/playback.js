// Spotify is the clock. Only a replacement that has started owns the volume UI.
var AC_LOAD = null;
const warmAudio = new Map();
let previousIds = [], lastId = null, queueKey = null;

function dropAudio(el) {
  if (!el) return;
  el.pause();
  el.removeAttribute("src");
  el.replaceChildren();
  el.load();
  el.remove();
}

function newAudio(url) {
  const el = document.createElement("audio");
  el.style.display = "none";
  el.muted = true;
  el.preload = "auto";
  el.src = url;
  document.body.appendChild(el);
  return el;
}

function parkAudio(id, url, el) {
  const old = warmAudio.get(id);
  if (old && old.el !== el) dropAudio(old.el);
  el.pause();
  el.muted = true;
  el.playbackRate = 1;
  el.removeAttribute("data-ac-replacement");
  el.setAttribute("data-ac-preload", "1");
  warmAudio.set(id,{url,el});
}

function takeAudio(id,url) {
  const hit = warmAudio.get(id);
  if (hit) {
    warmAudio.delete(id);
    if (hit.url === url && !hit.el.error && hit.el.isConnected) {
      hit.el.removeAttribute("data-ac-preload");
      return hit.el;
    }
    dropAudio(hit.el);
  }
  return newAudio(url);
}

function refreshWindow(force = false) {
  const id = v(), db = window.__AC_DB;
  if (!db || ST || id !== lastId) return;
  const next = (Spicetify.Player.data?.nextItems || []).slice(0,2);
  const key = JSON.stringify([id,...next.map(item=>item?.uri)]);
  if (!force && key === queueKey) return;
  queueKey = key;
  const keep = new Set(previousIds);
  if (id) keep.add(id);
  const ahead = new Map();
  for (const item of next) {
    const tid = f(item?.uri || "");
    if (!tid || tid === id || isNoSwap(tid) || isKnownNoReplace(tid) || w().has(tid)) continue;
    const url = E(tid, db) || FN(item);
    if (url) { keep.add(tid); ahead.set(tid,url); }
  }
  for (const [tid, entry] of warmAudio) {
    if (!keep.has(tid) || entry.el.error || isNoSwap(tid) ||
        (ahead.has(tid) && ahead.get(tid) !== entry.url)) {
      warmAudio.delete(tid);
      dropAudio(entry.el);
    }
  }
  for (const [tid,url] of ahead) {
    if (warmAudio.has(tid)) continue;
    const el = newAudio(url);
    parkAudio(tid,url,el);
    el.load();
  }
}

function changedSources() {
  for (const {el} of warmAudio.values()) dropAudio(el);
  warmAudio.clear();
  const active = SES || AC_LOAD;
  if (active && active.url !== swapUrl()) release();
  refreshWindow(true);
}

// Relinquish the output without interrupting an in-flight media request.
function originalOutput() {
  const active = SES;
  const held = AC_LOAD?.hold;
  if (AC_LOAD) AC_LOAD.hold = false;
  if (r) r.muted = true;
  SES = null;
  d = false;
  if (active) {
    J();
    document.body.classList.remove("anticensor-replaced");
  }
  if (active || held) {
    if (!USER_MUTED) volTo(u,10);
    enforce(GEN,10);
    OBS = isMuted();
  }
}

function x(url, retry = 0) {
  const id = v();
  if (!id || !url) return;
  const player = Spicetify.Player;
  release();
  const generation = GEN;
  const state = {spotifyId:id, url, hold:!retry && !acPrefs().originalWhileLoading};
  AC_LOAD = state;
  let audio, timer, stall, sync, retrySource, attempt = 0, starting = false, started = false;
  const current = () => generation === GEN && id === v() && audio === r;
  function fail(error) {
    if (!current()) return;
    release();
    const token = GEN;
    AC_LOAD = {spotifyId:id, url, hold:false};
    paintSwap();
    const delay = Math.min(30000, 1500 * 2 ** Math.min(retry,5));
    const task = setTimeout(() => {
      if (token !== GEN) return;
      if (id !== v() || swapUrl() !== url) { release(); return; }
      x(url, retry + 1);
    }, delay);
    c = () => { c = null; clearTimeout(task); };
    console.warn("[AntiCensor] Retry in", delay, error?.code || error?.name || "media");
  }
  function stopWaiting() {
    clearTimeout(timer);
    clearTimeout(stall);
    timer = stall = null;
  }
  function waitForAudio() {
    if (!current() || !player.isPlaying()) return;
    started = false;
    if (SES) {
      AC_LOAD = state;
      originalOutput();
      paintSwap();
    }
    if (timer || stall) return;
    timer = setTimeout(() => {
      timer = null;
      if (!current()) return;
      originalOutput();
      paintSwap();
      // Let slow transfers finish. Restart only if the transfer actually stalls.
      stall = setTimeout(() => fail("stalled"), 30000);
    }, 12000);
  }
  function progress() {
    if (!current() || !stall) return;
    clearTimeout(stall);
    stall = setTimeout(() => fail("stalled"), 30000);
  }
  function playing() {
    if (!current() || audio.paused || !player.isPlaying() || audio.readyState < 3) return;
    started = true;
    if (audio.seeking) return;
    if (SES) { stopWaiting(); return; }
    if (swapUrl() !== url) { release(); return; }
    const target = player.getProgress()/1000;
    if (Math.abs(audio.currentTime-target) > 0.25) {
      audio.currentTime = target;
      return;
    }
    stopWaiting();
    retry = 0;
    if (!state.hold) {
      const native = player.getVolume();
      if (native > 0 || (native === 0 && !isMuted())) u = native;
      if (Date.now()-LMUT > 400) USER_MUTED = isMuted();
    }
    VGEN++;
    SES = {userMuted:!!USER_MUTED, manual:false, base:u, lastVol:u, url, spotifyId:id, heard:true};
    AC_LOAD = null;
    state.hold = false;
    d = true;
    setRepAudioVolume(u);
    if (!isMuted() && !setNative(true)) { fail("mute"); return; }
    r.muted = !!USER_MUTED;
    enforce(GEN,8);
    _r(8);
    document.body.classList.add("anticensor-replaced");
    repPaint(USER_MUTED ? 0 : u);
    paintSwap();
  }
  function playOrPause() {
    if (!current()) return;
    try {
      if (!player.isPlaying()) {
        ++attempt;
        starting = started = false;
        stopWaiting();
        audio.pause();
        return;
      }
      if (!SES && audio.paused) waitForAudio();
      if (audio.readyState < 3 || starting || !audio.paused) return;
      const request = ++attempt;
      starting = true;
      const target = player.getProgress()/1000;
      if (Math.abs(audio.currentTime-target) > 0.035) audio.currentTime = target;
      audio.play().then(() => {
        if (request !== attempt || !current()) return;
        starting = false;
        if (!SES && !audio.seeking) playing();
      }, error => {
        if (request === attempt && current() && player.isPlaying()) fail(error);
      });
    } catch (error) { fail(error); }
  }
  function mediaError() {
    if (!current()) return;
    if (retrySource || audio.error?.code !== 4 || !/^https:\/\/raw\.githubusercontent\.com\//i.test(url)) {
      fail(audio.error);
      return;
    }
    ++attempt;
    starting = false;
    waitForAudio();
    retrySource = document.createElement("source");
    retrySource.type = "audio/mp4";
    retrySource.src = url;
    retrySource.addEventListener("error", fail);
    audio.removeAttribute("src");
    audio.replaceChildren(retrySource);
    audio.load();
  }
  function ended() { if (current()) release(); }
  function seeked() { if (started && !SES) playing(); }
  const events = {ended, playing, waiting:waitForAudio, error:mediaError, canplay:playOrPause, progress, seeked};
  try {
    audio = r = takeAudio(id,url);
    audio.setAttribute("data-ac-replacement","1");
    c = keep => {
      c = null;
      ++attempt;
      stopWaiting();
      clearInterval(sync);
      player.removeEventListener("onplaypause",playOrPause);
      for (const [name,fn] of Object.entries(events)) audio.removeEventListener(name,fn);
      if (retrySource) retrySource.removeEventListener("error",fail);
      if (keep && !audio.error && !audio.ended) parkAudio(id,url,audio);
      else dropAudio(audio);
    };
    player.addEventListener("onplaypause",playOrPause);
    for (const [name,fn] of Object.entries(events)) audio.addEventListener(name,fn);
    if (state.hold && !isMuted()) setNative(true);
    paintSwap();
    sync = setInterval(() => {
      if (!current() || !SES || !player.isPlaying() || audio.readyState < 3) return;
      const target = player.getProgress()/1000;
      const drift = audio.currentTime-target;
      if (Math.abs(drift) > 0.35 && !audio.seeking) audio.currentTime = target;
      audio.playbackRate = Math.abs(drift) > 0.08 && Math.abs(drift) <= 0.35
        ? (drift > 0 ? 0.96 : 1.04) : 1;
    }, 250);
    if (audio.readyState >= 1 && audio.readyState < 3) audio.currentTime = player.getProgress()/1000;
    playOrPause();
    if (current() && audio.readyState < 3 && !audio.networkState) audio.load();
  } catch (error) { fail(error); }
}

function V() {
  return function songChanged() {
    release(true);
    const generation = GEN;
    const hot = warmAudio.get(v())?.el.readyState >= 3;
    ST = setTimeout(() => {
      ST = 0;
      if (generation !== GEN) return;
      const id = v();
      if (lastId && id !== lastId) previousIds = [lastId,...previousIds.filter(x=>x !== lastId && x !== id)].slice(0,2);
      lastId = id;
      const url = id && !isNoSwap(id) && swapUrl();
      if (url) x(url);
      refreshWindow(true);
    }, hot ? 0 : 300);
  };
}

function validLegacyDb(db) {
  return db && db.tracks && typeof db.tracks === "object" && !Array.isArray(db.tracks);
}

async function K() {
  await U();
  const db = {tracks: {}};
  let fresh = false;
  try {
    const cache = JSON.parse(localStorage.getItem(k) || "null");
    if (validLegacyDb(cache?.data)) {
      db.tracks = cache.data.tracks;
      fresh = Date.now() - cache.ts < D;
    }
  } catch (error) { console.warn("[AntiCensor] Ignoring invalid legacy cache", error); }
  window.__AC_DB = db;
  document.getElementById("ac-vol")?.remove();
  const changed = V();
  Spicetify.Player.addEventListener("songchange", changed);
  window.addEventListener("anticensor:index-changed", changedSources);
  window.addEventListener("anticensor:decisions-changed", changedSources);
  changed();
  B(db);
  if (fresh) return;

  // The archived database is optional. Never interrupt a session or a user's toggle.
  const generation = GEN;
  const id = v();
  try {
    const response = await fetch(A, {signal: AbortSignal.timeout(10000)});
    if (!response.ok) throw Error("HTTP " + response.status);
    const next = await response.json();
    if (!validLegacyDb(next)) throw Error("Invalid legacy database");
    db.tracks = next.tracks;
    if (id && id === v() && generation === GEN && !ST && !SES && !AC_LOAD && E(id, db)) changed();
    localStorage.setItem(k, JSON.stringify({ts: Date.now(), data: next}));
  } catch (error) { console.warn("[AntiCensor] Optional database unavailable", error); }
}
