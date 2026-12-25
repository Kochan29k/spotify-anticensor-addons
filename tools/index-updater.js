// Client-side refresh from the two public FcCensor sources.
(function () {
  "use strict";

  var CACHE_KEY = "ac_index_cache";
  var PENDING_KEY = "ac_pending_source_update";
  var DISMISSED_KEY = "ac_dismissed_source_update";
  var BEHAVIOR_KEY = "ac_update_behavior";
  var BUILD_VERSION = "__BUILD__";
  var CHECK_INTERVAL = 60 * 60 * 1000;
  var MATCHES_URL = "https://raw.githubusercontent.com/Kochan29k/spotify-anticensor-addons/main/data/spotify-matches.json";
  var embeddedTrackCount = MI.length;
  var embeddedMatchCount = SPOTIFY_MATCHES.length;
  var diagnosticErrors = [];
  var sourceDiagnostics = [];
  var lastCheck = { status: "not checked", checkedAt: null, tracks: MI.length };
  var SOURCES = [
    {
      base: "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main",
      format: "html"
    },
    {
      base: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main",
      format: "markdown"
    }
  ];

  function recordError(source, error) {
    diagnosticErrors.push({
      time: new Date().toISOString(),
      source: source,
      message: String(error && error.message || error)
    });
    if (diagnosticErrors.length > 100) diagnosticErrors.shift();
  }

  window.addEventListener("error", function (event) {
    recordError("window.error", event.error || event.message || "Unknown script error");
  });
  window.addEventListener("unhandledrejection", function (event) {
    recordError("unhandledrejection", event.reason);
  });

  function normalize(value) {
    return (value || "").toLowerCase().normalize("NFD")
      .replace(/\p{Mn}/gu, "")
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/\s+-\s+.*$/, " ")
      .replace(/[^\p{L}\p{Nd}]+/gu, " ")
      .replace(/\s+/g, " ").trim();
  }

  function validUrl(value) {
    try {
      var url = new URL(value);
      return url.protocol === "https:" &&
        url.hostname === "raw.githubusercontent.com" &&
        !url.username && !url.password && !url.port;
    } catch (error) {
      return false;
    }
  }

  function validTrack(track) {
    return track && /^\d+$/.test(String(track.id)) &&
      typeof track.t === "string" && !!normalize(track.t) &&
      Array.isArray(track.a) && track.a.some(function (artist) {
        return typeof artist === "string" && !!normalize(artist);
      }) && validUrl(track.u) &&
      (track.duration_ms === undefined || ACDuration({duration_ms:track.duration_ms}) !== null) &&
      (track.v === undefined || (Array.isArray(track.v) && track.v.every(function (marker) { return typeof marker === "string"; })));
  }

  function validCatalog(rows) {
    return Array.isArray(rows) && rows.length >= 100 && rows.every(validTrack) &&
      new Set(rows.map(track => String(track.id))).size === rows.length;
  }

  function readMetadata(readme, format) {
    function decode(text) {
      return text.replace(/\\([\[\]*_()|])/g,'$1').replace(/&amp;|&#38;/g,'&')
        .replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').trim();
    }
    var metadata = new Map();
    if (format === "html") {
      var doc = new DOMParser().parseFromString(readme, "text/html");
      doc.querySelectorAll("tr").forEach(function (row) {
        var cells = row.querySelectorAll("td");
        if (cells.length < 3) return;
        var link = cells[1].querySelector('a[href*="music.yandex.ru/track/"]');
        var match = link && link.getAttribute("href").match(/\/track\/(\d+)/);
        var artists = Array.from(cells[2].querySelectorAll("a"))
          .map(function (a) { return a.textContent.trim(); }).filter(Boolean);
        var title = link && link.textContent.trim();
        if (match && title && artists.length && !metadata.has(match[1])) {
          metadata.set(match[1], { t: title, a: artists });
        }
      });
    } else {
      readme.split(/\r?\n/).forEach(function (line) {
        var track = line.match(/\[((?:\\.|[^\]\\])+)\]\(https:\/\/music\.yandex\.ru\/track\/(\d+)\)/);
        if (!track) return;
        var rest = line.slice(line.indexOf(track[0]) + track[0].length);
        var artists = Array.from(rest.matchAll(/\[((?:\\.|[^\]\\])+)\]\(https:\/\/music\.yandex\.ru\/artist\/\d+\)/g))
          .map(function (match) { return decode(match[1]); });
        if (artists.length && !metadata.has(track[2])) {
          metadata.set(track[2], { t: decode(track[1]), a: artists });
        }
      });
    }
    if (!metadata.size) throw new Error("Unrecognized source README");
    return metadata;
  }

  function readUrls(manifest, details = new Map()) {
    if (!manifest || !Array.isArray(manifest.sources)) throw new Error("Invalid source manifest");
    var urls = new Map();
    var fallback = new Map();
    function readTrack(id, track) {
      if (details.has(id) || typeof track?.title !== "string" ||
          !normalize(track.title) || !Array.isArray(track.artists)) return;
      const artists = track.artists.map(x => typeof x === "string" ? x : x?.name)
        .filter(name => typeof name === "string" && normalize(name));
      if (artists.length) details.set(id, {t:track.title, a:artists});
    }
    manifest.sources.forEach(function (group) {
      Object.entries(group.tracks || {}).forEach(function (pair) {
        readTrack(pair[0], pair[1]);
        var ms = ACDuration({durationMs:pair[1]?.durationMs});
        if (ms) fallback.set(pair[0],ms);
      });
    });
    manifest.sources.forEach(function (group) {
      (group.tracksStorages || []).forEach(function (storage) {
        if (!storage.urlTemplate) return;
        var template = String(storage.urlTemplate);
        if (!/^https:\/\//i.test(template)) template = "https://" + template;
        if ((template.match(/%%/g) || []).length !== 1 ||
            !validUrl(template.replace("%%", "123456"))) {
          throw new Error("Unapproved source URL template");
        }
        function add(id, entry, indirect = false) {
          if (!/^\d+$/.test(id)) return;
          readTrack(id, entry);
          if (!urls.has(id) || (urls.get(id).indirect && !indirect)) {
            urls.set(id, {url:template.replace("%%", indirect ? String(entry) : id), indirect});
          }
          const file = urls.get(id);
          if (!file.indirect && file.url === template.replace("%%", id) && !file.ms) {
            file.ms = ACDuration({durationMs:entry?.durationMs}) || fallback.get(id);
          }
        }
        (storage.trackIds || []).forEach(function (entry) {
          add(String(entry && typeof entry === "object" ? entry.id : entry), entry);
        });
        Object.keys(storage.tracks || {}).forEach(function (id) {
          add(id, storage.tracks[id], /^\d+$/.test(String(storage.tracks[id])));
        });
      });
    });
    if (!urls.size) throw new Error("Empty source URL list");
    return urls;
  }

  async function fetchSource(source) {
    try {
      var options = { cache: "no-store" };
      var responses = await Promise.all([
        fetch(source.base + "/README.md?t=" + Date.now(), options),
        fetch(source.base + "/list_v2.json?t=" + Date.now(), options)
      ]);
      if (responses.some(function (response) { return !response.ok; })) {
        throw new Error("Source HTTP error: " + source.base + " (" +
          responses.map(function (response) { return response.status; }).join(", ") + ")");
      }
      var metadata = readMetadata(await responses[0].text(), source.format);
      var details = new Map();
      var urls = readUrls(await responses[1].json(), details);
      sourceDiagnostics.push({
        checkedAt: new Date().toISOString(),
        source: source.base,
        status: "ok",
        metadataTracks: metadata.size,
        urlTracks: urls.size
      });
      if (sourceDiagnostics.length > 50) sourceDiagnostics.shift();
      return { metadata, urls, details };
    } catch (error) {
      sourceDiagnostics.push({
        checkedAt: new Date().toISOString(),
        source: source.base,
        status: "error",
        message: String(error && error.message || error)
      });
      if (sourceDiagnostics.length > 50) sourceDiagnostics.shift();
      recordError(source.base, error);
      throw error;
    }
  }

  async function collectSnapshot() {
    var sources = await Promise.all(SOURCES.map(fetchSource));
    var metadata = new Map();
    var urls = new Map();
    sources.forEach(source => source.details.forEach((value, id) => {
      if (!metadata.has(id)) metadata.set(id, value);
    }));
    sources.forEach(function (source) {
      source.metadata.forEach(function (value, id) {
        if (!metadata.has(id)) metadata.set(id, value);
      });
      source.urls.forEach(function (value, id) {
        if (!urls.has(id) || (urls.get(id).indirect && !value.indirect)) urls.set(id, value);
      });
    });
    var rows = [];
    metadata.forEach(function (value, id) {
      var file = urls.get(id);
      if (!file) return;
      var row = { id: id, t: normalize(value.t), a: value.a.map(normalize).filter(Boolean), u: file.url, v: VM(value.t) };
      if (file.ms) row.duration_ms=file.ms;
      if (validTrack(row)) rows.push(row);
    });
    rows.sort(function (a, b) { return a.id.localeCompare(b.id); });
    if (rows.length < 100) throw new Error("Combined source snapshot is unexpectedly small");
    return rows;
  }

  function snapshotRow(track) {
    var row={ id: String(track.id), t: track.t, a: track.a, u: track.u || track.url, v: Array.isArray(track.v) ? track.v : [] };
    if (ACDuration(track)) row.duration_ms=ACDuration(track);
    return row;
  }

  function currentSnapshot() {
    return MI.map(snapshotRow).filter(validTrack).sort(function (a, b) { return a.id.localeCompare(b.id); });
  }

  function normalizeMatches(matches) {
    if (!Array.isArray(matches) || matches.length > 100000) throw new Error("Invalid manual matches list");
    var seen = new Set();
    var result = [];
    matches.forEach(function (match) {
      if (!match || !/^[A-Za-z0-9]{22}$/.test(String(match.spotify_id)) ||
          !/^\d+$/.test(String(match.yandex_id))) throw new Error("Invalid manual match entry");
      if (seen.has(match.spotify_id)) throw new Error("Duplicate Spotify ID in manual matches");
      seen.add(match.spotify_id);
      var entry = { spotify_id: String(match.spotify_id), yandex_id: String(match.yandex_id) };
      if (match.status !== undefined && match.status !== null) entry.status = String(match.status);
      if (match.spotify_title !== undefined && match.spotify_title !== null) entry.spotify_title = String(match.spotify_title);
      if (Array.isArray(match.artists)) entry.artists = match.artists.map(String).filter(Boolean);
      result.push(entry);
    });
    return result.sort(function (a, b) { return a.spotify_id.localeCompare(b.spotify_id); });
  }

  function currentMatches() {
    return normalizeMatches(SPOTIFY_MATCHES);
  }

  async function fetchManualMatches() {
    try {
      var response = await fetch(MATCHES_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!response.ok) throw new Error("Manual matches HTTP " + response.status);
      var matches = normalizeMatches(await response.json());
      sourceDiagnostics.push({
        checkedAt: new Date().toISOString(),
        source: MATCHES_URL,
        status: "ok",
        manualMatches: matches.length
      });
      if (sourceDiagnostics.length > 50) sourceDiagnostics.shift();
      return matches;
    } catch (error) {
      sourceDiagnostics.push({
        checkedAt: new Date().toISOString(),
        source: MATCHES_URL,
        status: "error",
        message: String(error && error.message || error)
      });
      if (sourceDiagnostics.length > 50) sourceDiagnostics.shift();
      recordError(MATCHES_URL, error);
      throw error;
    }
  }

  function applySnapshot(rows, matches) {
    MI = rows.map(snapshotRow);
    MT.clear();
    MTT.clear();
    tracksById.clear();
    MI.forEach(function (track) {
      tracksById.set(String(track.id), track);
      var title = NR(track.t);
      if (!MT.has(title)) MT.set(title, []);
      MT.get(title).push(track);
      var translit = TKey(track.t);
      if (!MTT.has(translit)) MTT.set(translit, []);
      MTT.get(translit).push(track);
    });
    SPOTIFY_MATCHES = matches;
    spotifyMatchRows = new Map(matches.map(function (match) {
      return [match.spotify_id, match];
    }));
    spotifyMatches = new Map(matches.filter(function (match) {
      return match.status !== "Не совпадает";
    }).map(function (match) {
      return [match.spotify_id, match.yandex_id];
    }));
    window.__AC_SPOTIFY_MATCHES = matches;
    window.__AC_INDEX = MI;
    window.dispatchEvent(new Event("anticensor:index-changed"));
  }

  function updateBehavior() {
    return localStorage.getItem(BEHAVIOR_KEY) === "auto" ? "auto" : "ask";
  }

  function acceptSnapshot(rows, matches) {
    var previous=MI;
    var previousRules=SPOTIFY_MATCHES;
    localStorage.setItem(CACHE_KEY, JSON.stringify({
      v: "source-" + Date.now(), build: BUILD_VERSION, ts: Date.now(),
      data: rows, matches: matches
    }));
    applySnapshot(rows, matches);
    if (typeof acPanel !== "undefined" && acPanel) acPanel.record(previous, MI, previousRules, matches);
    localStorage.removeItem(PENDING_KEY);
    localStorage.removeItem(DISMISSED_KEY);
  }

  function removeNotice() {
    var notice = document.getElementById("ac-database-update-notice");
    if (notice) notice.remove();
  }

  function missingTracks(rows) {
    const ids = new Set(rows.map(row => String(row.id)));
    return MI.filter(row => !ids.has(String(row.id))).length;
  }
  function replacedRules(matches) {
    const next = new Map(matches.map(rule => [rule.spotify_id,rule]));
    return SPOTIFY_MATCHES.filter(rule => {
      const replacement=next.get(rule.spotify_id);
      return !replacement || String(replacement.yandex_id)!==String(rule.yandex_id) ||
        (replacement.status==="Не совпадает")!==(rule.status==="Не совпадает");
    }).length;
  }

  function showNotice(pending) {
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", function () { showNotice(pending); }, { once: true });
      return;
    }
    removeNotice();
    var notice = document.createElement("section");
    notice.id = "ac-database-update-notice";
    notice.setAttribute("role", "alertdialog");
    notice.setAttribute("aria-label", "Обновление базы треков");
    notice.style.cssText = "position:fixed;z-index:2147483647;right:24px;bottom:88px;width:min(390px,calc(100vw - 32px));padding:16px;background:#282828;color:#fff;border:1px solid #555;border-radius:8px;box-shadow:0 8px 28px #000b;font:14px SpotifyCircular,Arial,sans-serif";
    var title = document.createElement("div");
    title.textContent = "Доступно обновление базы треков";
    const missing = missingTracks(pending.data);
    if (missing) title.textContent += ". Из каталога исчезнут треки: " + missing + ". Применить?";
    const changed = replacedRules(pending.matches);
    if (changed) title.textContent += " Будут удалены или заменены правила Spotify: " + changed + ".";
    title.style.cssText = "font-weight:700;margin-bottom:12px";
    var actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
    function button(label, primary, handler) {
      var el = document.createElement("button");
      el.type = "button";
      el.textContent = label;
      el.style.cssText = "border:0;border-radius:20px;padding:9px 14px;font:inherit;font-weight:700;cursor:pointer;color:" +
        (primary ? "#000;background:#1ed760" : "#fff;background:#535353");
      el.addEventListener("click", handler);
      actions.appendChild(el);
    }
    button("Оставить текущую базу", false, function () {
      try { localStorage.setItem(DISMISSED_KEY, pending.fingerprint); } catch (error) {}
      try { localStorage.removeItem(PENDING_KEY); } catch (error) {}
      removeNotice();
    });
    button(changed || missing ? "Применить с удалениями" : "Обновить", !changed && !missing, function () {
      try {
        acceptSnapshot(pending.data, normalizeMatches(pending.matches));
        removeNotice();
      } catch (error) {
        console.warn("[AntiCensor] Could not apply source update:", error);
        recordError("apply-source-update", error);
        title.textContent = "Не удалось сохранить базу. Попробуйте ещё раз.";
      }
    });
    notice.appendChild(title);
    notice.appendChild(actions);
    document.body.appendChild(notice);
  }

  function restorePending() {
    try {
      var pending = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
      if (!pending) return;
      if (pending.build !== BUILD_VERSION || !validCatalog(pending.data)) {
        localStorage.removeItem(PENDING_KEY);
        return;
      }
      pending.matches = normalizeMatches(pending.matches);
      showNotice(pending);
    } catch (error) {
      recordError("restore-pending-update", error);
      try { localStorage.removeItem(PENDING_KEY); } catch (ignored) {}
    }
  }

  async function checkSources() {
    try {
      var results = await Promise.all([collectSnapshot(), fetchManualMatches()]);
      var rows = results[0];
      var matches = results[1];
      // An older public rules file must not block additive catalog refreshes.
      // Offer its removals separately, after refreshing the tracks.
      if (updateBehavior()==="auto" && !missingTracks(rows) && replacedRules(matches) &&
          JSON.stringify(rows)!==JSON.stringify(currentSnapshot())) {
        acceptSnapshot(rows,currentMatches());
      }
      var nextFingerprint = JSON.stringify({ data: rows, matches: matches });
      var currentFingerprint = JSON.stringify({ data: currentSnapshot(), matches: currentMatches() });
      if (nextFingerprint === currentFingerprint) {
        localStorage.removeItem(PENDING_KEY);
        removeNotice();
        lastCheck = { status: "up to date", checkedAt: new Date().toISOString(), tracks: rows.length, matches: matches.length };
        return lastCheck;
      }
      var dismissed = localStorage.getItem(DISMISSED_KEY);
      if (dismissed === nextFingerprint) {
        lastCheck = { status: "update dismissed", checkedAt: new Date().toISOString(), tracks: rows.length, matches: matches.length };
        return lastCheck;
      }
      var pending = { build: BUILD_VERSION, fingerprint: nextFingerprint, data: rows, matches: matches };
      localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
      if (updateBehavior() === "auto" && !missingTracks(rows) && !replacedRules(matches)) {
        acceptSnapshot(rows, matches);
        lastCheck = { status: "updated automatically", checkedAt: new Date().toISOString(), tracks: rows.length, matches: matches.length };
        return lastCheck;
      }
      showNotice(pending);
      lastCheck = { status: "update available", checkedAt: new Date().toISOString(), tracks: rows.length, matches: matches.length };
      return lastCheck;
    } catch (error) {
      console.warn("[AntiCensor] FcCensor source check failed; keeping current database:", error);
      recordError("source-check", error);
      lastCheck = { status: "error", checkedAt: new Date().toISOString(), message: String(error && error.message || error) };
      return lastCheck;
    }
  }

  try {
    var accepted = JSON.parse(localStorage.getItem(CACHE_KEY) || "null");
    if (accepted && accepted.build === BUILD_VERSION &&
        validCatalog(accepted.data) && Array.isArray(accepted.matches)) {
      applySnapshot(accepted.data, normalizeMatches(accepted.matches));
    }
  } catch (error) {
    console.warn("[AntiCensor] Invalid saved database snapshot:", error);
    recordError("load-saved-database", error);
  }
  restorePending();
  window.__AC_INDEX_UPDATER = {
    check: checkSources,
    exportSnapshot: function () {
      return { tracks: currentSnapshot(), matches: currentMatches() };
    },
    importSnapshot: function (snapshot) {
      if (!snapshot || !validCatalog(snapshot.tracks)) throw new Error("Invalid imported track database");
      var matches = normalizeMatches(snapshot.matches);
      acceptSnapshot(snapshot.tracks, matches);
      lastCheck = { status: "imported locally", checkedAt: new Date().toISOString(), tracks: snapshot.tracks.length, matches: matches.length };
      return this.status();
    },
    getBehavior: updateBehavior,
    diagnostics: function () {
      var cache = null, pending = null;
      try { cache = JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch (error) { recordError("cache-read", error); }
      try { pending = JSON.parse(localStorage.getItem(PENDING_KEY) || "null"); } catch (error) { recordError("pending-read", error); }
      return {
        version: window.__AC_VERSION || "unknown",
        build: BUILD_VERSION,
        sources: SOURCES.map(function (source) { return source.base; }),
        manualMatchesUrl: MATCHES_URL,
        embeddedTracks: embeddedTrackCount,
        embeddedManualMatches: embeddedMatchCount,
        activeTracks: MI.length,
        activeManualMatches: SPOTIFY_MATCHES.length,
        cache: cache ? {
          exists: true, build: cache.build || null, savedAt: cache.ts || null,
          tracks: Array.isArray(cache.data) ? cache.data.length : null,
          manualMatches: Array.isArray(cache.matches) ? cache.matches.length : null
        } : { exists: false },
        pendingUpdate: pending ? {
          exists: true, tracks: Array.isArray(pending.data) ? pending.data.length : null,
          manualMatches: Array.isArray(pending.matches) ? pending.matches.length : null
        } : { exists: false },
        updateBehavior: updateBehavior(),
        lastCheck: lastCheck,
        sourceChecks: sourceDiagnostics.slice(-20),
        errors: diagnosticErrors.slice(-100),
        technicalNote: "Filesystem installation path is not exposed to JavaScript running inside Spotify."
      };
    },
    setBehavior: function (value) {
      if (value !== "ask" && value !== "auto") throw new Error("Invalid update behavior");
      localStorage.setItem(BEHAVIOR_KEY, value);
      if (value === "auto") {
        var pending = JSON.parse(localStorage.getItem(PENDING_KEY) || "null");
        if (pending && pending.build === BUILD_VERSION && validCatalog(pending.data) &&
            !missingTracks(pending.data) && !replacedRules(normalizeMatches(pending.matches))) {
          acceptSnapshot(pending.data, normalizeMatches(pending.matches));
          removeNotice();
        }
      }
      return value;
    },
    status: function () {
      return {
        build: BUILD_VERSION,
        activeTracks: MI.length,
        manualMatches: SPOTIFY_MATCHES.length,
        updateBehavior: updateBehavior(),
        lastCheck: lastCheck
      };
    }
  };
  setTimeout(checkSources, 2500);
  setInterval(checkSources, CHECK_INTERVAL);
})();
