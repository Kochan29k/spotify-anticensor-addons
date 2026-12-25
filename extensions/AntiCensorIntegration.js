/* AntiCensor ↔ Spotify Track Review: обмен очередью и решениями.
 * Канонический контракт: docs/integration-contract.md (approved v1).
 * Этот файл подключается tools/refresh.ps1 в собранный AntiCensor.js.
 */
(function () {
  "use strict";
  if (window.__AC_INTEGRATION) return;
  window.__AC_INTEGRATION = 1;

  var QUEUE_SCHEMA = "spotify-track-review-queue";
  var DECISIONS_SCHEMA = "spotify-track-review-decisions";
  var SCHEMA_VERSION = 1;
  var LOCAL_STATE_KEY = "ac_track_review_decisions_v1";
  var SNAPSHOT_KEY = LOCAL_STATE_KEY + "_before_scanner_133";
  function preserveExisting() {
    if (typeof localStorage === "undefined") return;
    var raw = localStorage.getItem(LOCAL_STATE_KEY);
    if (raw && !localStorage.getItem(SNAPSHOT_KEY)) {
      localStorage.setItem(SNAPSHOT_KEY, raw);
      if (localStorage.getItem(SNAPSHOT_KEY) !== raw) throw Error("Копия не сохранена");
    }
  }
  try { preserveExisting(); } catch (_) { console.warn("[AntiCensor] Не удалось создать резервную копию решений"); }
  var localState = loadLocalState();

  function loadLocalState() {
    try {
      if (typeof localStorage === "undefined") return { version: 1, matches: [], noSpotify: [], decisions: [] };
      var saved = JSON.parse(localStorage.getItem(LOCAL_STATE_KEY) || "null");
      if (saved && saved.version === 1 && Array.isArray(saved.matches) && Array.isArray(saved.noSpotify)) {
        if (!Array.isArray(saved.decisions)) saved.decisions = [];
        return saved;
      }
    } catch (error) { console.warn("[AntiCensor] Could not load local Track Review decisions:", error); }
    return { version: 1, matches: [], noSpotify: [], decisions: [] };
  }

  function saveLocalState(next) {
    try {
      if (typeof localStorage === "undefined") throw new Error("localStorage unavailable");
      preserveExisting();
      localStorage.setItem(LOCAL_STATE_KEY, JSON.stringify(next));
      localState = next;
      window.__AC_LOCAL_REVIEW_STATE = localState;
      if (typeof window.dispatchEvent === "function" && typeof Event === "function") {
        window.dispatchEvent(new Event("anticensor:decisions-changed"));
      }
      return true;
    } catch (error) {
      notify("Не удалось сохранить локальные решения Track Review");
      return false;
    }
  }

  window.__AC_LOCAL_REVIEW_STATE = localState;

  function text(value) {
    return value === null || value === undefined ? "" : String(value);
  }

  function isSpotifyId(value) {
    return /^[A-Za-z0-9]{22}$/.test(text(value));
  }

  function isSourceId(value) {
    return /^\d+$/.test(text(value));
  }

  function isHttps(value) {
    try {
      var url = new URL(text(value));
      return url.protocol === "https:";
    } catch (error) {
      return false;
    }
  }

  function stringList(value) {
    if (!Array.isArray(value)) return [];
    return value.map(text).filter(Boolean);
  }

  function notify(message) {
    try { Spicetify.showNotification(message); } catch (error) { console.warn("[AntiCensor] " + message); }
  }

  function candidateAvailability(status) {
    return text(status).indexOf("region_unavailable") >= 0 ? "region_unavailable" : "unknown";
  }

  function buildCandidateMap(matchRows) {
    var bySource = new Map();
    (Array.isArray(matchRows) ? matchRows : []).forEach(function (match) {
      if (!match || text(match.status) === "Не совпадает") return;
      if (!isSourceId(match.yandex_id) || !isSpotifyId(match.spotify_id)) return;
      var sourceId = text(match.yandex_id);
      var candidate = {
        spotify_id: text(match.spotify_id),
        spotify_url: "https://open.spotify.com/track/" + text(match.spotify_id),
        title: text(match.spotify_title),
        artists: stringList(match.artists),
        availability: candidateAvailability(match.status)
      };
      var list = bySource.get(sourceId);
      if (!list) {
        list = [];
        bySource.set(sourceId, list);
      }
      if (!list.some(function (item) { return item.spotify_id === candidate.spotify_id; })) {
        list.push(candidate);
      }
    });
    return bySource;
  }

  /* Возвращает массив объектов очереди по контракту v1.
   * Нормализованный индекс хранит только id/t/a/u, поэтому source_title и
   * source_artists берутся из него как есть. */
  function buildQueue(index, matchRows, now) {
    var generatedAt = text(now) || new Date().toISOString();
    var candidatesBySource = buildCandidateMap(matchRows);
    var seen = new Set();
    var records = [];
    var localCandidatesBySource = new Map();
    localState.matches.forEach(function (match) {
      if (!match || match.recheck_required || !isSourceId(match.source_id) || !isSpotifyId(match.spotify_id)) return;
      if (localState.decisions.some(function (decision) {
        return decision.source_id === match.source_id && decision.spotify_id === match.spotify_id && decision.status !== "confirmed" && !decision.superseded_by;
      })) return;
      var sourceTrack = (Array.isArray(index) ? index : []).find(function (track) { return text(track.id) === text(match.source_id); });
      if (!sourceTrack || !urlMatches(sourceTrack, match.replacement_url)) return;
      var candidate = {
        spotify_id: text(match.spotify_id),
        spotify_url: "https://open.spotify.com/track/" + text(match.spotify_id),
        availability: text(match.availability) || "unknown",
        match_signals: ["local_confirmed"]
      };
      var entries = localCandidatesBySource.get(text(match.source_id)) || [];
      entries.push(candidate);
      localCandidatesBySource.set(text(match.source_id), entries);
    });
    (Array.isArray(index) ? index : []).forEach(function (track) {
      if (!track) return;
      var sourceId = text(track.id);
      if (!isSourceId(sourceId) || seen.has(sourceId)) return;
      var replacementUrl = text(track.u || track.url);
      if (!isHttps(replacementUrl)) return;
      var title = text(track.t);
      if (!title) return;
      seen.add(sourceId);
      records.push({
        schema: QUEUE_SCHEMA,
        schema_version: SCHEMA_VERSION,
        record_type: "queue_item",
        queue_id: "ac-" + sourceId,
        generated_at: generatedAt,
        source_id: sourceId,
        source_title: title,
        source_artists: stringList(track.a),
        replacement_url: replacementUrl,
        candidates: (candidatesBySource.get(sourceId) || []).concat((localCandidatesBySource.get(sourceId) || []).filter(function (candidate) {
          return !(candidatesBySource.get(sourceId) || []).some(function (existing) { return existing.spotify_id === candidate.spotify_id; });
        }))
      });
    });
    records.sort(function (left, right) {
      return Number(left.source_id) - Number(right.source_id);
    });
    return records;
  }

  function toJsonl(records) {
    return (Array.isArray(records) ? records : []).map(function (record) {
      return JSON.stringify(record);
    }).join("\n") + (records && records.length ? "\n" : "");
  }

  function downloadText(fileName, content, mime) {
    var blob = new Blob([content], { type: mime || "application/x-ndjson;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function fileStamp() {
    return new Date().toISOString().replace(/[:.]/g, "-");
  }

  function exportQueue() {
    var records = buildQueue(window.__AC_INDEX, window.__AC_SPOTIFY_MATCHES, new Date().toISOString());
    if (!records.length) {
      notify("В базе нет записей для экспорта очереди");
      return;
    }
    var candidateCount = records.reduce(function (sum, record) { return sum + record.candidates.length; }, 0);
    downloadText("anticensor-track-review-queue-" + fileStamp() + ".jsonl", toJsonl(records));
    notify("Очередь Track Review: " + records.length + " карточек, " + candidateCount + " кандидатов");
  }

  /* ---------- Диагностический список: экспорт в Track Review ---------- */

  var DIAGNOSTICS_KEY = "ac_track_review_queue";
  var DIAGNOSTICS_LIMIT = 100;

  function shortHash(value) {
    var hash = 5381;
    var textValue = text(value);
    for (var index = 0; index < textValue.length; index++) {
      hash = ((hash << 5) + hash + textValue.charCodeAt(index)) >>> 0;
    }
    return hash.toString(36);
  }

  function readDiagnosticsEntries() {
    try {
      var value = JSON.parse(localStorage.getItem(DIAGNOSTICS_KEY) || "[]");
      return Array.isArray(value) ? value : [];
    } catch (error) { return []; }
  }

  function diagnosticsCandidates(entry) {
    var candidates = [];
    var push = function (candidate, fallback) {
      if (!candidate) return;
      var sourceId = text(candidate.yandexTrackId || candidate.sourceId);
      var url = text(candidate.replacementUrl || candidate.url);
      var title = text(candidate.title);
      if (!isSourceId(sourceId) || !isHttps(url) || !title) return;
      if (candidates.some(function (item) { return item.source_id === sourceId && item.replacement_url === url; })) return;
      candidates.push({
        source_id: sourceId,
        title: title,
        artists: stringList(candidate.artists),
        replacement_url: url,
        fallback: !!fallback
      });
    };
    if (entry && entry.lookup && Array.isArray(entry.lookup.candidates)) {
      entry.lookup.candidates.forEach(function (candidate) { push(candidate, false); });
    }
    if (!candidates.length && entry) {
      push(entry.replacement && entry.replacement.expectedReplacement, true);
      push(entry.lookup && entry.lookup.selectedReplacement, true);
    }
    return candidates;
  }

  function diagnosticsCandidateState(candidate, spotifyId) {
    var published = Array.isArray(window.__AC_SPOTIFY_MATCHES) ? window.__AC_SPOTIFY_MATCHES : [];
    var decision = localState.decisions.find(function (saved) {
      return saved.source_id === candidate.source_id && saved.spotify_id === spotifyId && !saved.superseded_by;
    });
    var match = localState.matches.find(function (saved) {
      return saved.source_id === candidate.source_id && saved.spotify_id === spotifyId;
    });
    var noMatch = localState.noSpotify.find(function (saved) { return saved.source_id === candidate.source_id; });
    var recheck = !!((decision && decision.recheck_required) || (match && match.recheck_required) || (noMatch && noMatch.recheck_required));
    var publishedHere = published.some(function (row) {
      return row && text(row.spotify_id) === spotifyId && text(row.yandex_id) === candidate.source_id && text(row.status) !== "Не совпадает";
    });
    var resolved = !!(
      (decision && !decision.recheck_required && decision.replacement_url === candidate.replacement_url) ||
      (match && !match.recheck_required && match.replacement_url === candidate.replacement_url) ||
      (noMatch && !noMatch.recheck_required && noMatch.replacement_url === candidate.replacement_url) ||
      publishedHere
    );
    return { resolved: resolved, recheck: recheck };
  }

  /* Возвращает состояние диагностической записи: pending / resolved / recheck_required / skipped. */
  function diagnosticsEntryStatus(entry) {
    var spotifyId = text(entry && entry.spotifyTrackId);
    if (!isSpotifyId(spotifyId)) return { state: "skipped", reason: "invalid-spotify-id" };
    var candidates = diagnosticsCandidates(entry);
    if (!candidates.length) return { state: "skipped", reason: "no-candidates" };
    var pending = 0;
    var resolved = 0;
    var recheck = false;
    candidates.forEach(function (candidate) {
      var candidateState = diagnosticsCandidateState(candidate, spotifyId);
      if (candidateState.recheck) recheck = true;
      if (candidateState.resolved) resolved += 1;
      else pending += 1;
    });
    if (recheck) return { state: "recheck_required", pending: pending, resolved: resolved, total: candidates.length };
    if (pending === 0) return { state: "resolved", pending: 0, resolved: resolved, total: candidates.length };
    return { state: "pending", pending: pending, resolved: resolved, total: candidates.length };
  }

  function buildDiagnosticsQueue(entries, now, options) {
    var settings = options || {};
    var includeReviewed = !!settings.includeReviewed;
    var generatedAt = text(now) || new Date().toISOString();
    var cards = new Map();
    var skippedEntries = 0;
    var reviewedSkipped = 0;
    (Array.isArray(entries) ? entries : []).forEach(function (entry) {
      var status = diagnosticsEntryStatus(entry);
      if (status.state === "skipped") { skippedEntries += 1; return; }
      if (status.state === "resolved" && !includeReviewed) { reviewedSkipped += 1; return; }
      var spotifyId = text(entry.spotifyTrackId);
      diagnosticsCandidates(entry).forEach(function (candidate) {
        var candidateState = diagnosticsCandidateState(candidate, spotifyId);
        if (candidateState.resolved && !includeReviewed) return;
        var key = candidate.source_id + "|" + candidate.replacement_url;
        var card = cards.get(key);
        if (!card) {
          card = {
            schema: QUEUE_SCHEMA,
            schema_version: SCHEMA_VERSION,
            record_type: "queue_item",
            queue_id: "ac-diag-" + candidate.source_id + "-" + shortHash(candidate.replacement_url),
            generated_at: generatedAt,
            source_id: candidate.source_id,
            source_title: candidate.title,
            source_artists: candidate.artists,
            replacement_url: candidate.replacement_url,
            candidates: []
          };
          cards.set(key, card);
        }
        if (card.candidates.some(function (item) { return item.spotify_id === spotifyId; })) return;
        var signals = [candidate.fallback ? "diagnostics_fallback" : "diagnostics"];
        if (status.state === "recheck_required" || candidateState.recheck) signals.push("recheck_required");
        card.candidates.push({
          spotify_id: spotifyId,
          spotify_url: "https://open.spotify.com/track/" + spotifyId,
          title: text(entry.title),
          artists: stringList(entry.artists),
          availability: "unknown",
          match_signals: signals
        });
      });
    });
    var records = Array.from(cards.values()).sort(function (left, right) {
      var bySource = Number(left.source_id) - Number(right.source_id);
      return bySource || left.source_id.localeCompare(right.source_id) || left.replacement_url.localeCompare(right.replacement_url);
    });
    return { records: records, skippedEntries: skippedEntries, reviewedSkipped: reviewedSkipped };
  }

  function exportDiagnosticsQueue() {
    var entries = readDiagnosticsEntries();
    if (!entries.length) { notify("Диагностический список пуст"); return; }
    var result = buildDiagnosticsQueue(entries, new Date().toISOString());
    if (!result.records.length) {
      notify("Нечего экспортировать: записей " + entries.length + ", пропущено " + result.skippedEntries + ", уже проверено " + result.reviewedSkipped);
      return;
    }
    var spotifyCount = result.records.reduce(function (sum, record) { return sum + record.candidates.length; }, 0);
    downloadText("anticensor-track-review-diagnostics-" + fileStamp() + ".jsonl", toJsonl(result.records));
    notify("В Track Review: карточек " + result.records.length + ", Spotify-треков " + spotifyCount + ", уже проверено " + result.reviewedSkipped + ", пропущено " + result.skippedEntries);
  }

  function exportDiagnosticsEntry(spotifyTrackId) {
    var entry = readDiagnosticsEntries().find(function (item) { return text(item.spotifyTrackId) === text(spotifyTrackId); });
    if (!entry) { notify("Трек не найден в диагностическом списке"); return; }
    var status = diagnosticsEntryStatus(entry);
    if (status.state === "skipped") { notify("Нельзя экспортировать: нет валидных кандидатов замены"); return; }
    if (status.state === "resolved") { notify("Этот трек уже проверен; для повторной проверки измените ссылку замены"); return; }
    var result = buildDiagnosticsQueue([entry], new Date().toISOString());
    if (!result.records.length) { notify("Не удалось построить карточку для Track Review"); return; }
    downloadText("anticensor-track-review-diagnostics-" + fileStamp() + ".jsonl", toJsonl(result.records));
    notify("Карточка для Track Review: " + result.records.length);
  }

  function importDiagnostics(data) {
    if (data && data.format && data.format !== "anticensor-track-review-queue") {
      throw new Error("Файл не является диагностическим списком AntiCensor");
    }
    var entries = Array.isArray(data) ? data : (data && Array.isArray(data.entries) ? data.entries : null);
    if (!entries) throw new Error("В файле нет списка диагностики");
    var valid = entries.filter(function (entry) {
      return entry && isSpotifyId(entry.spotifyTrackId) && typeof entry.title === "string";
    });
    if (!valid.length) throw new Error("В файле нет валидных записей диагностики");
    var merged = new Map();
    readDiagnosticsEntries().forEach(function (entry) {
      if (entry && isSpotifyId(entry.spotifyTrackId)) merged.set(text(entry.spotifyTrackId), entry);
    });
    valid.forEach(function (entry) { merged.set(text(entry.spotifyTrackId), entry); });
    var next = Array.from(merged.values()).slice(0, DIAGNOSTICS_LIMIT);
    localStorage.setItem(DIAGNOSTICS_KEY, JSON.stringify(next));
    if (typeof acRenderTrackReviewManager === "function") {
      try { acRenderTrackReviewManager(); } catch (error) { console.warn("[AntiCensor] Diagnostics redraw failed:", error); }
    }
    notify("Импортировано диагностических записей: " + valid.length + "; всего " + next.length);
    return next.length;
  }

  /* ---------- Импорт решений Track Review: только предварительная сверка ---------- */

  var STATUS_ALIASES = {
    confirmed: { status: "confirmed", scope: "candidate" },
    manual_match: { status: "confirmed", scope: "candidate" },
    region_unavailable: { status: "confirmed", scope: "candidate", availability: "region_unavailable" },
    mismatch: { status: "rejected", scope: "candidate" },
    version: { status: "ambiguous", scope: "candidate", reason: "different_version" },
    uncertain: { status: "ambiguous", scope: "candidate" },
    skipped: null,
    no_spotify_match: { status: "no_spotify_match", scope: "source" },
    rejected: { status: "rejected", scope: "candidate" },
    ambiguous: { status: "ambiguous", scope: "candidate" }
  };

  function spotifyIdFromUrl(value) {
    var match = text(value).match(/\/track\/([A-Za-z0-9]{22})/);
    return match ? match[1] : "";
  }

  function parseImportText(content) {
    var raw = text(content).trim();
    if (!raw) throw new Error("Файл пуст");
    try {
      return JSON.parse(raw);
    } catch (error) {
      return raw.split(/\r?\n/).filter(Boolean).map(function (line, index) {
        try { return JSON.parse(line); } catch (lineError) {
          throw new Error("JSONL, строка " + (index + 1) + ": " + lineError.message);
        }
      });
    }
  }

  function extractDecisionRecords(data) {
    if (data && data.schema === DECISIONS_SCHEMA && data.record_type === "decision")
      return {records:[data],format:DECISIONS_SCHEMA,conflicts:[]};
    if (Array.isArray(data)) return { records: data, format: "json-array", conflicts: [] };
    if (!data || typeof data !== "object") throw new Error("Не найден список решений");
    if (text(data.format) === "spotify-track-extension-v1" || Array.isArray(data.records)) {
      return { records: data.records || [], format: "spotify-track-extension-v1", conflicts: stringList(data.conflicting_spotify_ids) };
    }
    if (Array.isArray(data.decisions)) {
      return { records: data.decisions, format: "spotify-track-review-decisions", conflicts: stringList(data.conflicting_spotify_ids) };
    }
    if (Array.isArray(data.items)) return { records: data.items, format: "items", conflicts: [] };
    throw new Error("Не найден список решений (decisions/records)");
  }

  function normalizeDecisionRecord(record) {
    if (!record || typeof record !== "object" || Array.isArray(record)) return null;
    if (text(record.record_type) === "queue_item") return null;
    var sourceId = text(record.source_id || record.yandex_id || record.id);
    if (!isSourceId(sourceId)) return null;
    var rawStatus = text(record.status || record.verification_status).toLowerCase();
    if (!rawStatus) return null;
    if (rawStatus === "mismatch" && !record.scope) return { skipped: true, unresolved_legacy_status: true };
    var mapped = STATUS_ALIASES[rawStatus];
    if (mapped === null) return { skipped: true };
    if (!mapped) mapped = { status: rawStatus, scope: null, unknown: true };

    var ids = [];
    var pushId = function (value) {
      var id = text(value);
      if (isSpotifyId(id) && ids.indexOf(id) < 0) ids.push(id);
    };
    (Array.isArray(record.spotify_ids) ? record.spotify_ids : []).forEach(pushId);
    pushId(record.spotify_id);
    (Array.isArray(record.alternative_spotify_urls) ? record.alternative_spotify_urls : []).forEach(function (url) {
      pushId(spotifyIdFromUrl(url));
    });
    (Array.isArray(record.spotify_tracks) ? record.spotify_tracks : []).forEach(function (track) {
      pushId(track && track.id);
    });

    var scope = text(record.scope) || mapped.scope || (ids.length === 1 ? "candidate" : "source");
    var availability = text(record.availability) || mapped.availability || "unknown";
    if (availability === "unknown" && Array.isArray(record.spotify_tracks)) {
      var withAvailability = record.spotify_tracks.filter(function (track) {
        return track && text(track.availability) === "region_unavailable";
      });
      if (withAvailability.length) availability = "region_unavailable";
    }
    return {
      source_id: sourceId,
      status: mapped.status,
      scope: scope,
      spotify_ids: ids,
      replacement_url: text(record.replacement_url),
      availability: availability,
      reason: text(record.reason) || mapped.reason || "",
      notes: text(record.reviewer_note || record.notes),
      decision_id: text(record.decision_id),
      queue_id: text(record.queue_id),
      reviewed_at: text(record.reviewed_at),
      supersedes_decision_id: text(record.supersedes_decision_id),
      checked_markets: stringList(record.checked_markets),
      raw_status: rawStatus,
      unknown_status: !!mapped.unknown
    };
  }

  function normalizeDecisionRecords(records) {
    var decisions = [];
    var skipped = 0;
    var unresolvedLegacy = 0;
    (Array.isArray(records) ? records : []).forEach(function (record) {
      var normalized = normalizeDecisionRecord(record);
      if (!normalized) return;
      if (normalized.unresolved_legacy_status) { unresolvedLegacy += 1; skipped += 1; return; }
      if (normalized.skipped) { skipped += 1; return; }
      if ((normalized.status === "confirmed" || normalized.status === "rejected") &&
          normalized.scope === "candidate" && normalized.spotify_ids.length > 1) {
        normalized.spotify_ids.forEach(function (spotifyId) {
          var copy = Object.assign({}, normalized);
          copy.spotify_ids = [spotifyId];
          decisions.push(copy);
        });
        return;
      }
      if (normalized.scope === "candidate" && normalized.spotify_ids.length !== 1) {
        normalized.scope = "source";
      }
      decisions.push(normalized);
    });
    return { decisions: decisions, skipped: skipped, unresolvedLegacy: unresolvedLegacy };
  }

  function urlMatches(track, replacementUrl) {
    return !!(track && replacementUrl && text(track.u || track.url) === text(replacementUrl));
  }

  /* Сверяет решения с текущим индексом и опубликованными связями.
   * Ничего не применяет и не сохраняет. */
  function buildPreview(records, index, matchRows, exportConflicts) {
    var tracks = new Map();
    (Array.isArray(index) ? index : []).forEach(function (track) {
      if (track && isSourceId(track.id)) tracks.set(text(track.id), track);
    });
    var published = new Map();
    var publishedIdsBySource = new Map();
    (Array.isArray(matchRows) ? matchRows : []).forEach(function (match) {
      if (!match || !isSpotifyId(match.spotify_id)) return;
      published.set(text(match.spotify_id), {
        source_id: text(match.yandex_id),
        status: text(match.status)
      });
      var publishedSource = text(match.yandex_id);
      var idsForSource = publishedIdsBySource.get(publishedSource);
      if (!idsForSource) { idsForSource = []; publishedIdsBySource.set(publishedSource, idsForSource); }
      if (text(match.status) !== "Не совпадает") idsForSource.push(text(match.spotify_id));
    });
    var localMatches = new Map();
    localState.matches.forEach(function (match) {
      if (match && isSpotifyId(match.spotify_id)) localMatches.set(text(match.spotify_id), match);
    });
    var localNoSpotify = new Map();
    localState.noSpotify.forEach(function (entry) {
      if (entry && isSourceId(entry.source_id)) localNoSpotify.set(text(entry.source_id), entry);
    });

    var summary = {
      decisions: 0, confirmed: 0, rejected: 0, ambiguous: 0, noSpotifyMatch: 0,
      unknownStatus: 0, skipped: 0, pairs: 0, newPairs: 0, publishedPairs: 0,
      duplicatePairs: 0, changedUrl: 0, missingSource: 0, conflicts: 0,
      alreadyLocal: 0, localUrlChanged: 0, noSpotifyHasNewCandidate: 0
    };
    var decisions = [];
    var conflicts = [];
    var conflictKeys = new Set();
    var pairSeen = new Set();
    var spotifySources = new Map();

    function addConflict(conflict) {
      var key = [conflict.type, conflict.spotify_id, conflict.source_id, conflict.other_source_id].join("|");
      if (conflictKeys.has(key)) return;
      conflictKeys.add(key);
      conflicts.push(conflict);
    }

    (Array.isArray(records) ? records : []).forEach(function (decision) {
      summary.decisions += 1;
      if (decision.status === "confirmed") summary.confirmed += 1;
      else if (decision.status === "rejected") summary.rejected += 1;
      else if (decision.status === "ambiguous") summary.ambiguous += 1;
      else if (decision.status === "no_spotify_match") summary.noSpotifyMatch += 1;
      if (decision.unknown_status) summary.unknownStatus += 1;

      var track = tracks.get(decision.source_id);
      var localNoMatch = localNoSpotify.get(decision.source_id);
      var publishedForSource = publishedIdsBySource.get(decision.source_id) || [];
      if (decision.status === "no_spotify_match" && localNoMatch && urlMatches(track, decision.replacement_url) &&
          !decision.spotify_ids.some(function (id) { return isSpotifyId(id); })) {
        summary.alreadyLocal += 1;
      }
      if (decision.status !== "no_spotify_match" && decision.spotify_ids.length && localNoMatch &&
          decision.supersedes_decision_id !== localNoMatch.decision_id) {
        summary.noSpotifyHasNewCandidate += 1;
      }
      if (decision.status === "no_spotify_match" && publishedForSource.length) {
        summary.noSpotifyHasNewCandidate += 1;
        publishedForSource.forEach(function (spotifyId) {
          addConflict({ type: "published-after-no-spotify", spotify_id: text(spotifyId), source_id: decision.source_id, other_source_id: decision.source_id });
        });
      }
      var sourceAlreadyConfirmed = decision.status === "no_spotify_match" && (
        localState.matches.some(function (match) { return match.source_id === decision.source_id; }) || publishedForSource.length > 0
      );
      if (sourceAlreadyConfirmed) addConflict({ type: "source-already-has-match", spotify_id: "", source_id: decision.source_id, other_source_id: decision.source_id });
      var urlState = "unknown";
      if (!track) {
        summary.missingSource += 1;
        urlState = "missing";
      } else if (!decision.replacement_url) {
        urlState = "unknown";
      } else if (text(track.u || track.url) === decision.replacement_url) {
        urlState = "same";
      } else {
        urlState = "changed";
        summary.changedUrl += 1;
      }

      decision.spotify_ids.forEach(function (spotifyId) {
        summary.pairs += 1;
        var pairKey = decision.source_id + "|" + spotifyId;
        if (pairSeen.has(pairKey)) summary.duplicatePairs += 1;
        else pairSeen.add(pairKey);

        var sources = spotifySources.get(spotifyId);
        if (!sources) {
          sources = new Set();
          spotifySources.set(spotifyId, sources);
        }
        sources.add(decision.source_id);
        if (sources.size > 1) {
          var others = Array.from(sources).filter(function (id) { return id !== decision.source_id; });
          addConflict({ type: "multiple-sources", spotify_id: spotifyId, source_id: decision.source_id, other_source_id: others.join(",") });
        }

        var pub = published.get(spotifyId);
        if (pub) {
          if (pub.status === "Не совпадает") {
            addConflict({ type: "published-negative", spotify_id: spotifyId, source_id: decision.source_id, other_source_id: pub.source_id });
          } else if (pub.source_id && pub.source_id !== decision.source_id) {
            addConflict({ type: "published-other-source", spotify_id: spotifyId, source_id: decision.source_id, other_source_id: pub.source_id });
          } else {
            summary.publishedPairs += 1;
          }
        } else {
          summary.newPairs += 1;
        }
      });

      var localMatch = decision.spotify_ids.length === 1 ? localMatches.get(decision.spotify_ids[0]) : null;
      var priorLocalDecision = decision.spotify_ids.length === 1 ? localState.decisions.find(function (saved) {
        return saved.source_id === decision.source_id && saved.spotify_id === decision.spotify_ids[0];
      }) : null;
      var localStateLabel = priorLocalDecision && priorLocalDecision.recheck_required ? "local-decision-needs-review" : "new";
      if (localMatch && localStateLabel !== "local-decision-needs-review") {
        localStateLabel = urlMatches(track, localMatch.replacement_url) ? "already-local" : "local-url-changed";
      }
      if (decision.status === "no_spotify_match" && localNoMatch && urlMatches(track, localNoMatch.replacement_url)) {
        localStateLabel = decision.supersedes_decision_id === localNoMatch.decision_id ? "supersedes-local" : "already-local";
      }
      if (priorLocalDecision && decision.decision_id === priorLocalDecision.decision_id && priorLocalDecision.status === decision.status && urlMatches(track, priorLocalDecision.replacement_url)) {
        localStateLabel = "already-local";
      }
      if (decision.status === "confirmed" && localNoMatch && decision.supersedes_decision_id === localNoMatch.decision_id) {
        localStateLabel = "supersedes-local";
      }
      if (localStateLabel === "already-local") summary.alreadyLocal += 1;
      else if (localStateLabel === "local-url-changed" || localStateLabel === "local-decision-needs-review") summary.localUrlChanged += 1;
      if (decision.status === "no_spotify_match" && localNoMatch && !urlMatches(track, localNoMatch.replacement_url)) {
        summary.localUrlChanged += 1;
      }
      decisions.push({
        source_id: decision.source_id,
        status: decision.status,
        scope: decision.scope,
        spotify_ids: decision.spotify_ids,
        replacement_url: decision.replacement_url,
        url_state: urlState,
        local_state: localStateLabel,
        already_local: localStateLabel === "already-local",
        local_recheck_required: !!(localMatch && localMatch.recheck_required) || !!(localNoMatch && localNoMatch.recheck_required) || !!(priorLocalDecision && priorLocalDecision.recheck_required),
        requires_recheck: urlState === "changed" || urlState === "missing" || localStateLabel === "local-url-changed" || localStateLabel === "local-decision-needs-review" ||
          !!(localNoMatch && decision.status !== "no_spotify_match" && decision.spotify_ids.length && decision.supersedes_decision_id !== localNoMatch.decision_id),
        availability: decision.availability,
        reason: decision.reason,
        decision_id: decision.decision_id,
        queue_id: decision.queue_id,
        reviewed_at: decision.reviewed_at,
        supersedes_decision_id: decision.supersedes_decision_id,
        checked_markets: decision.checked_markets,
        unknown_status: decision.unknown_status
      });
    });

    (Array.isArray(exportConflicts) ? exportConflicts : []).forEach(function (spotifyId) {
      if (isSpotifyId(spotifyId)) addConflict({ type: "export-conflict", spotify_id: text(spotifyId), source_id: "", other_source_id: "" });
    });

    summary.conflicts = conflicts.length;
    return { summary: summary, decisions: decisions, conflicts: conflicts };
  }

  var URL_STATE_LABELS = {
    same: "замена совпадает",
    changed: "URL замены изменился",
    missing: "нет исходной записи",
    unknown: "URL не указан"
  };

  var CONFLICT_LABELS = {
    "multiple-sources": "один Spotify ID у разных исходных записей",
    "source-already-has-match": "у исходной записи уже есть подтверждённая связь",
    "published-other-source": "опубликован для другой исходной записи",
    "published-negative": "в базе помечен как «Не совпадает»",
    "published-after-no-spotify": "после no_spotify_match уже есть подтверждённый кандидат",
    "export-conflict": "конфликт в экспорте Track Review"
  };

  function showPreviewReport(preview, fileName) {
    var old = document.getElementById("ac-tr-report");
    if (old) old.remove();
    var overlay = document.createElement("div");
    overlay.id = "ac-tr-report";
    overlay.style.cssText = "position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);padding:16px;box-sizing:border-box";

    var panel = document.createElement("div");
    panel.style.cssText = "width:min(760px,100%);max-height:86vh;display:flex;flex-direction:column;background:#282828;color:#fff;border:1px solid #555;border-radius:8px;box-shadow:0 8px 28px #000b;font:12px SpotifyCircular,Arial,sans-serif;box-sizing:border-box";

    var head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px 10px;border-bottom:1px solid #444";
    var titleBox = document.createElement("div");
    var title = document.createElement("div");
    title.textContent = "Сверка решений Track Review";
    title.style.cssText = "font-size:14px;font-weight:700";
    var fileLine = document.createElement("div");
    fileLine.textContent = fileName || "";
    fileLine.style.cssText = "color:#b3b3b3;margin-top:4px;overflow-wrap:anywhere";
    titleBox.appendChild(title);
    titleBox.appendChild(fileLine);
    var closeTop = document.createElement("button");
    closeTop.type = "button";
    closeTop.textContent = "×";
    closeTop.setAttribute("aria-label", "Закрыть");
    closeTop.style.cssText = "border:0;background:transparent;color:#b3b3b3;font-size:22px;cursor:pointer;line-height:1";
    closeTop.addEventListener("click", function () { overlay.remove(); });
    head.appendChild(titleBox);
    head.appendChild(closeTop);
    panel.appendChild(head);

    var body = document.createElement("div");
    body.style.cssText = "padding:12px 16px;overflow:auto;flex:1 1 auto";

    var summary = preview.summary;
    var summaryLines = [
      "Решений в файле: " + summary.decisions,
      "Статусы: подтверждено " + summary.confirmed + ", отклонено " + summary.rejected + ", спорно " + summary.ambiguous + ", без Spotify " + summary.noSpotifyMatch,
      "Пар source + Spotify: " + summary.pairs + " · новых: " + summary.newPairs + " · уже опубликовано: " + summary.publishedPairs + " · повторов: " + summary.duplicatePairs,
      "Изменился URL замены: " + summary.changedUrl + " · нет исходной записи: " + summary.missingSource,
      "Уже сохранено локально: " + summary.alreadyLocal + " · новый кандидат после no_spotify_match: " + summary.noSpotifyHasNewCandidate,
      "Конфликтов: " + summary.conflicts
    ];
    if (summary.unknownStatus) summaryLines.push("Неизвестных статусов: " + summary.unknownStatus);
    if (summary.skipped) summaryLines.push("Пропущено без решения: " + summary.skipped);
    if (summary.unresolvedLegacy) summaryLines.push("Старых mismatch без выбора кандидата пропущено: " + summary.unresolvedLegacy);
    var summaryBox = document.createElement("div");
    summaryBox.style.cssText = "display:grid;gap:4px;color:#ddd;line-height:17px";
    summaryLines.forEach(function (line) {
      var row = document.createElement("div");
      row.textContent = line;
      summaryBox.appendChild(row);
    });
    body.appendChild(summaryBox);

    function heading(value) {
      var el = document.createElement("div");
      el.textContent = value;
      el.style.cssText = "font-size:13px;font-weight:700;margin:14px 0 6px";
      return el;
    }

    var foot = document.createElement("div");
    foot.style.cssText = "display:flex;align-items:center;gap:8px;padding:10px 16px;border-top:1px solid #444";

    var eligible = preview.decisions.filter(function (decision) {
      return !decision.unknown_status && !decision.requires_recheck &&
        ((decision.status === "no_spotify_match" && decision.scope === "source" && decision.spotify_ids.length === 0) ||
         ((decision.status === "confirmed" || decision.status === "rejected" || decision.status === "ambiguous") && decision.scope === "candidate" && decision.spotify_ids.length === 1));
    });
    var existingIds = new Map();
    var currentSources = new Set(preview.decisions.filter(function (decision) { return decision.status === "confirmed"; }).map(function (decision) { return decision.source_id; }));
    var latestImported = new Map();
    localState.matches.forEach(function (match) { existingIds.set(match.spotify_id + "|" + match.source_id, true); });
    preview.import_decisions.forEach(function (decision) {
      if (!decision || !decision.decision_id) return;
      latestImported.set(decision.decision_id, decision);
    });
    var supersededIds = new Set();
    latestImported.forEach(function (decision) {
      if (decision.supersedes_decision_id) supersededIds.add(decision.supersedes_decision_id);
    });
    var importable = eligible.filter(function (decision) {
      if (decision.status === "confirmed" && decision.scope === "candidate" && decision.spotify_ids.some(function (id) {
        var rejectedHere = preview.decisions.some(function (other) {
          return other.source_id === decision.source_id && other.status === "rejected" && other.spotify_ids.indexOf(id) >= 0;
        });
        return rejectedHere;
      })) return false;
      if (decision.decision_id && supersededIds.has(decision.decision_id)) return false;
      if (decision.status === "confirmed" && preview.conflicts.some(function (conflict) { return conflict.spotify_id === decision.spotify_ids[0]; })) return false;
      if (decision.status === "confirmed" && preview.decisions.some(function (other) {
        return other.status === "rejected" && other.source_id === decision.source_id && other.spotify_ids.indexOf(decision.spotify_ids[0]) >= 0;
      })) return false;
      if (decision.supersedes_decision_id) {
        var old = localState.decisions.find(function (saved) { return saved.decision_id === decision.supersedes_decision_id; });
        if (!old) return false;
        if (decision.status === "confirmed" && !(old.source_id === decision.source_id &&
            (old.status === "no_spotify_match" || old.status === "rejected" && old.spotify_id === decision.spotify_ids[0]))) return false;
      } else if (localState.decisions.some(function (saved) {
        return saved.source_id === decision.source_id &&
          (decision.status === "no_spotify_match" ? saved.status === "no_spotify_match" : saved.spotify_id === decision.spotify_ids[0] && saved.status !== decision.status);
      })) return false;
      if (decision.status === "no_spotify_match" && currentSources.has(decision.source_id) && !decision.supersedes_decision_id) return false;
      if (localState.decisions.some(function (saved) { return saved.decision_id === decision.decision_id; }) && !decision.supersedes_decision_id) return false;
      if (decision.status !== "confirmed" && decision.status !== "no_spotify_match" && !decision.decision_id) return false;
      if (decision.status === "confirmed") {
        var pub = publishedMatch(decision.spotify_ids[0]);
        if (pub && (pub.status === "Не совпадает" || (pub.source_id && pub.source_id !== decision.source_id))) return false;
        if (existingIds.has(decision.spotify_ids[0] + "|" + decision.source_id) && !decision.supersedes_decision_id) return false;
        if (localState.noSpotify.some(function (entry) {
          return entry.source_id === decision.source_id && entry.decision_id !== decision.supersedes_decision_id;
        })) return false;
      }
      return true;
    });
    var hasBlockers = preview.conflicts.some(function (conflict) { return conflict.type !== "export-conflict"; }) || preview.summary.missingSource > 0 || preview.summary.changedUrl > 0 ||
      preview.decisions.some(function (decision) {
        var explicitNoMatchSupersede = decision.status === "no_spotify_match" && decision.supersedes_decision_id && localState.noSpotify.some(function (entry) { return entry.source_id === decision.source_id && entry.decision_id === decision.supersedes_decision_id; });
        var explicitCandidateSupersede = decision.status === "confirmed" && decision.supersedes_decision_id && localState.decisions.some(function (saved) { return saved.source_id === decision.source_id && saved.status === "no_spotify_match" && saved.decision_id === decision.supersedes_decision_id; });
        return decision.unknown_status || decision.requires_recheck && !explicitNoMatchSupersede && !explicitCandidateSupersede;
      }) ||
      preview.decisions.some(function (decision) {
        return decision.status === "confirmed" && decision.scope === "candidate" && decision.spotify_ids.some(function (id) {
          var pub = publishedMatch(id);
          return !!(pub && (pub.status === "Не совпадает" || (pub.source_id && pub.source_id !== decision.source_id)));
        });
      });
    var selectedDecisions = new Set(importable);
    function updateApplyLabel() {
      var button = document.getElementById("ac-tr-apply");
      if (button) button.textContent = "Применить локально (" + selectedDecisions.size + ")";
    }
    if (importable.length) {
      var applyButton = document.createElement("button");
      applyButton.id = "ac-tr-apply";
      applyButton.type = "button";
      applyButton.textContent = "Применить локально (" + importable.length + ")";
      applyButton.style.cssText = "border:0;border-radius:16px;padding:8px 14px;background:#1ed760;color:#000;font:inherit;font-weight:700;cursor:pointer";
      applyButton.disabled = hasBlockers;
      if (hasBlockers) {
        applyButton.title = "Сначала требуется решить конфликты и проверить устаревшие записи";
        applyButton.style.opacity = "0.5";
        applyButton.style.cursor = "not-allowed";
      }
      applyButton.addEventListener("click", function () {
        if (hasBlockers) return;
        var chosen = importable.filter(function (decision) { return selectedDecisions.has(decision); });
        if (!chosen.length) { notify("Не выбрано ни одного решения"); return; }
        if (!window.confirm("Сохранить выбранные решения только в локальном хранилище AntiCensor? Рабочие файлы и данные Git не будут изменены.")) return;
        var result = applyReviewedDecisions(chosen, window.__AC_INDEX);
        if (result.saved) {
          notify("Локально применено: " + result.applied + "; отказано/спорно: " + result.decisionOnly + ". Публичные данные и файлы проекта не изменялись.");
          overlay.remove();
        }
      });
      foot.appendChild(applyButton);
    }

    if (preview.conflicts.length) {
      body.appendChild(heading("Конфликты (" + preview.conflicts.length + ")"));
      var list = document.createElement("div");
      list.style.cssText = "display:grid;gap:4px;color:#f0b3b3";
      preview.conflicts.slice(0, 100).forEach(function (conflict) {
        var row = document.createElement("div");
        var label = CONFLICT_LABELS[conflict.type] || conflict.type;
        row.textContent = label + ": " + conflict.spotify_id + (conflict.source_id ? " · запись " + conflict.source_id : "") + (conflict.other_source_id ? " · другая " + conflict.other_source_id : "");
        list.appendChild(row);
      });
      if (preview.conflicts.length > 100) {
        var more = document.createElement("div");
        more.textContent = "… ещё " + (preview.conflicts.length - 100);
        list.appendChild(more);
      }
      body.appendChild(list);
    }

    body.appendChild(heading("Решения"));
    var decisions = document.createElement("div");
    decisions.style.cssText = "display:grid;gap:4px;color:#ddd";
    preview.decisions.slice(0, 150).forEach(function (decision) {
      var row = document.createElement("div");
      row.style.cssText = "display:flex;align-items:flex-start;gap:7px;padding:5px 0;border-bottom:1px solid #3a3a3a;overflow-wrap:anywhere";
      if (importable.indexOf(decision) >= 0) {
        var checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        checkbox.style.marginTop = "2px";
        checkbox.addEventListener("change", function () {
          if (checkbox.checked) selectedDecisions.add(decision);
          else selectedDecisions.delete(decision);
          updateApplyLabel();
        });
        row.appendChild(checkbox);
      }
      var label = document.createElement("span");
      var ids = decision.spotify_ids.length ? decision.spotify_ids.join(", ") : "без Spotify ID";
      label.textContent = "Запись " + decision.source_id + " · " + decision.status + "/" + decision.scope +
        " · " + ids + " · " + (URL_STATE_LABELS[decision.url_state] || decision.url_state) +
        (decision.local_recheck_required ? " · локальная связь требует проверки" : "") +
        (decision.requires_recheck ? " · новое решение требует проверки" : "") +
        (decision.reason ? " · причина: " + decision.reason : "");
      row.appendChild(label);
      decisions.appendChild(row);
    });
    if (preview.decisions.length > 150) {
      var moreDecisions = document.createElement("div");
      moreDecisions.textContent = "… ещё " + (preview.decisions.length - 150);
      decisions.appendChild(moreDecisions);
    }
    body.appendChild(decisions);
    panel.appendChild(body);

    var foot = document.createElement("div");
    foot.style.cssText = "display:flex;align-items:center;gap:8px;padding:10px 16px;border-top:1px solid #444";
    var note = document.createElement("div");
    note.textContent = "Решения сохраняются только локально. Изменение URL и новые кандидаты после no_spotify_match требуют повторной проверки.";
    note.style.cssText = "color:#b3b3b3;flex:1 1 auto;line-height:15px";
    var copy = document.createElement("button");
    copy.type = "button";
    copy.textContent = "Скопировать отчёт";
    copy.style.cssText = "border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
    copy.addEventListener("click", function () {
      var payload = JSON.stringify(preview, null, 2);
      var done = function () { copy.textContent = "Скопировано"; };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(payload).then(done).catch(function () { copy.textContent = "Не удалось"; });
      } else { copy.textContent = "Не удалось"; }
    });
    var close = document.createElement("button");
    close.type = "button";
    close.textContent = "Закрыть";
    close.style.cssText = "border:0;border-radius:16px;padding:8px 14px;background:#1ed760;color:#000;font:inherit;font-weight:700;cursor:pointer";
    close.addEventListener("click", function () { overlay.remove(); });
    foot.appendChild(note);
    foot.appendChild(copy);
    foot.appendChild(close);
    panel.appendChild(foot);

    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) { if (event.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function reviewDecisionsFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = parseImportText(reader.result);
        if (data && data.format === "anticensor-local-decisions") {
          if (window.confirm("Восстановить локальные решения из резервной копии?")) importLocalDecisions(data);
          return;
        }
        var extracted = extractDecisionRecords(data);
        if (extracted.records.some(function (record) { return record && text(record.record_type) === "queue_item"; })) {
          throw new Error("Это очередь кандидатов, а не файл решений");
        }
        auditLocalState(window.__AC_INDEX, window.__AC_SPOTIFY_MATCHES);
        var normalized = normalizeDecisionRecords(extracted.records);
        var preview = buildPreview(normalized.decisions, window.__AC_INDEX, window.__AC_SPOTIFY_MATCHES, extracted.conflicts);
        var unsupported = normalized.decisions.filter(function (decision) {
          if (decision.unknown_status) return true;
          if (decision.status === "no_spotify_match") return decision.scope !== "source" || decision.spotify_ids.length !== 0 || (decision.supersedes_decision_id && localState.noSpotify.every(function (entry) { return entry.decision_id !== decision.supersedes_decision_id; }));
          if (decision.status === "confirmed" || decision.status === "rejected" || decision.status === "ambiguous") {
            return decision.scope !== "candidate" || decision.spotify_ids.length !== 1 || (decision.supersedes_decision_id && localState.decisions.every(function (saved) { return saved.decision_id !== decision.supersedes_decision_id; }));
          }
          return true;
        });
        if (unsupported.length) throw new Error("Есть неизвестные или нарушающие контракт решения (" + unsupported.length + "); импорт остановлен без изменений");
        preview.summary.skipped = normalized.skipped;
        preview.summary.unresolvedLegacy = normalized.unresolvedLegacy;
        preview.summary.decisions += normalized.skipped;
        preview.import_decisions = normalized.decisions;
        preview.format = extracted.format;
        preview.file_name = file.name;
        showPreviewReport(preview, file.name);
      } catch (error) {
        notify("Сверка решений: " + (error && error.message || error));
      }
    };
    reader.onerror = function () { notify("Не удалось прочитать файл решений"); };
    reader.readAsText(file);
  }

  function importDecisions() {
    var input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json,.jsonl,application/x-ndjson";
    input.addEventListener("change", function () {
      reviewDecisionsFile(input.files && input.files[0]);
    });
    input.click();
  }

  /* ---------- Локальные решения: резервная копия и управление ---------- */

  function copyLocalState() {
    return {
      version: 1,
      matches: localState.matches.map(function (entry) { return Object.assign({}, entry); }),
      noSpotify: localState.noSpotify.map(function (entry) { return Object.assign({}, entry); }),
      decisions: (Array.isArray(localState.decisions) ? localState.decisions : []).map(function (entry) { return Object.assign({}, entry); })
    };
  }

  function proposals(index, rules) {
    var published = new Set((rules || []).map(function (r) {return r.spotify_id;}));
    return buildQueue(index, []).filter(function(row) {
      row.candidates = row.candidates.filter(function(c) {
        return !published.has(c.spotify_id) && c.match_signals.includes("local_confirmed");
      }).map(function(c) {
        return {spotify_id:c.spotify_id,spotify_url:c.spotify_url,match_signals:["local_confirmed"],availability:"unknown"};
      });
      row.queue_id = "submission-" + row.source_id + "-" + row.candidates.map(function(c){return c.spotify_id;}).sort().join("-");
      return row.candidates.length > 0;
    });
  }
  function exportProposals() {
    var rows = proposals(window.__AC_INDEX, window.__AC_SPOTIFY_MATCHES);
    var count = rows.reduce(function(n,r){return n+r.candidates.length;},0);
    if (!count) {notify("Нет новых подтверждённых пар для проверки");return;}
    if (!window.confirm("Сохранить " + count + " пар для Track Review? Файл содержит ID треков, названия, исполнителей и ссылки на замены. Отправить его автору нужно самостоятельно.")) return;
    downloadText("anticensor-proposals-"+fileStamp()+".jsonl",toJsonl(rows),"application/x-ndjson;charset=utf-8");
  }
  function exportLocalDecisions() {
    var state = copyLocalState();
    var count = state.matches.length + state.noSpotify.length + state.decisions.length;
    if (!count) { notify("Локальных решений пока нет"); return; }
    downloadText("anticensor-local-decisions-" + fileStamp() + ".json", JSON.stringify({
      format: "anticensor-local-decisions",
      version: 1,
      exportedAt: new Date().toISOString(),
      state: state
    }, null, 2), "application/json;charset=utf-8");
    notify("Локальные решения экспортированы: связей " + state.matches.length + ", решений " + state.decisions.length + ", no_spotify_match " + state.noSpotify.length);
  }

  function importLocalDecisions(data) {
    if (!data || data.format !== "anticensor-local-decisions" || data.version !== 1 || !data.state) {
      throw new Error("Файл не является резервной копией локальных решений");
    }
    var incoming = data.state;
    if (!Array.isArray(incoming.matches) || !Array.isArray(incoming.noSpotify) || !Array.isArray(incoming.decisions)) {
      throw new Error("Повреждённая резервная копия локальных решений");
    }
    var next = copyLocalState();
    var conflicts = [];
    var addedMatches = 0;
    var addedNoSpotify = 0;
    var addedDecisions = 0;
    incoming.matches.forEach(function (match) {
      if (!match || !isSpotifyId(match.spotify_id) || !isSourceId(match.source_id) || !isHttps(match.replacement_url)) return;
      var owner = next.matches.find(function (saved) { return saved.spotify_id === match.spotify_id && saved.source_id !== match.source_id; });
      if (owner) { conflicts.push({ spotify_id: match.spotify_id, source_id: match.source_id, other_source_id: owner.source_id }); return; }
      var existing = next.matches.find(function (saved) { return saved.spotify_id === match.spotify_id && saved.source_id === match.source_id; });
      if (existing) Object.assign(existing, match);
      else next.matches.push(Object.assign({}, match));
      addedMatches += 1;
    });
    incoming.noSpotify.forEach(function (entry) {
      if (!entry || !isSourceId(entry.source_id) || !isHttps(entry.replacement_url)) return;
      if (next.matches.some(function (match) { return match.source_id === entry.source_id; })) {
        conflicts.push({ spotify_id: "", source_id: entry.source_id, other_source_id: entry.source_id, type: "no-spotify-vs-match" });
        return;
      }
      var existing = next.noSpotify.find(function (saved) { return saved.source_id === entry.source_id; });
      if (existing) Object.assign(existing, entry);
      else next.noSpotify.push(Object.assign({}, entry));
      addedNoSpotify += 1;
    });
    incoming.decisions.forEach(function (decision) {
      if (!decision || !isSourceId(decision.source_id) || !text(decision.decision_id)) return;
      var existing = next.decisions.find(function (saved) { return saved.decision_id === decision.decision_id; });
      if (existing) Object.assign(existing, decision);
      else next.decisions.push(Object.assign({}, decision));
      addedDecisions += 1;
    });
    if (!saveLocalState(next)) return null;
    notify("Локальные решения импортированы: связей " + addedMatches + ", no_spotify_match " + addedNoSpotify + ", решений " + addedDecisions + "; конфликтов " + conflicts.length);
    return { matches: addedMatches, noSpotify: addedNoSpotify, decisions: addedDecisions, conflicts: conflicts };
  }

  function showLocalDecisionList() {
    var old = document.getElementById("ac-local-decisions");
    if (old) old.remove();
    var overlay = document.createElement("div");
    overlay.id = "ac-local-decisions";
    overlay.style.cssText = "position:fixed;inset:0;z-index:10002;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.55);padding:16px;box-sizing:border-box";
    var panel = document.createElement("div");
    panel.style.cssText = "width:min(760px,100%);max-height:86vh;display:flex;flex-direction:column;background:#282828;color:#fff;border:1px solid #555;border-radius:8px;box-shadow:0 8px 28px #000b;font:12px SpotifyCircular,Arial,sans-serif";
    var head = document.createElement("div");
    head.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:14px 16px 10px;border-bottom:1px solid #444";
    var title = document.createElement("strong");
    title.textContent = "Локальные решения";
    title.style.fontSize = "14px";
    var close = document.createElement("button");
    close.type = "button"; close.textContent = "×"; close.setAttribute("aria-label", "Закрыть");
    close.style.cssText = "border:0;background:transparent;color:#b3b3b3;font-size:22px;cursor:pointer";
    close.addEventListener("click", function () { overlay.remove(); });
    head.appendChild(title); head.appendChild(close); panel.appendChild(head);
    var body = document.createElement("div");
    body.style.cssText = "padding:12px 16px;overflow:auto;flex:1 1 auto;display:grid;gap:6px";
    var state = copyLocalState();
    var rows = [];
    state.matches.forEach(function (match) {
      rows.push({ kind: "match", label: "Связь", source_id: match.source_id, spotify_id: match.spotify_id, status: "confirmed", recheck: !!match.recheck_required });
    });
    state.decisions.forEach(function (decision) {
      if (decision.superseded_by || decision.status === "confirmed" || decision.status === "no_spotify_match") return;
      rows.push({ kind: "decision", label: "Решение", source_id: decision.source_id, spotify_id: decision.spotify_id || "", status: decision.status, recheck: !!decision.recheck_required, decision_id: decision.decision_id });
    });
    state.noSpotify.forEach(function (entry) {
      rows.push({ kind: "noSpotify", label: "Нет в Spotify", source_id: entry.source_id, spotify_id: "", status: "no_spotify_match", recheck: !!entry.recheck_required, decision_id: entry.decision_id });
    });
    if (!rows.length) {
      var empty = document.createElement("div");
      empty.textContent = "Локальных решений нет.";
      empty.style.color = "#b3b3b3";
      body.appendChild(empty);
    }
    var lookup = new Map((window.__AC_INDEX || []).map(function(t){return [text(t.id),t];}));
    var search = document.createElement("input");
    search.placeholder = "Поиск по названию, артисту, ID или статусу";
    search.style.cssText = "width:100%;padding:10px;background:#181818;color:white;border:1px solid #555";
    panel.appendChild(search);
    title.textContent = "Мои решения · " + rows.length;
    search.oninput = function() {
      Array.from(body.children).forEach(function(line){line.style.display=line.textContent.toLowerCase().includes(search.value.trim().toLowerCase())?"flex":"none";});
    };
    rows.forEach(function (row) {
      var line = document.createElement("div");
      line.style.cssText = "display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid #3a3a3a;overflow-wrap:anywhere";
      var info = document.createElement("div");
      info.style.flex = "1 1 auto";
      var track = lookup.get(row.source_id);
      var label = {confirmed:"Подтверждено вами",rejected:"Отклонено",ambiguous:"Спорно",no_spotify_match:"Нет в Spotify"}[row.status] || row.status;
      if (row.kind==="match" && (window.__AC_SPOTIFY_MATCHES||[]).some(function(m){return m.spotify_id===row.spotify_id && m.yandex_id===row.source_id && m.status!=="Не совпадает";})) label="Подтверждено в базе";
      info.textContent = (track ? track.t+" · "+track.a.join(", ") : row.label) + " · ID " + row.source_id + (row.spotify_id ? " · " + row.spotify_id : "") + " · " + label + (row.recheck ? " · требует проверки" : "");
      var remove = document.createElement("button");
      remove.type = "button"; remove.textContent = "Удалить";
      remove.style.cssText = "border:1px solid #777;border-radius:12px;padding:4px 8px;background:transparent;color:#fff;cursor:pointer";
      remove.addEventListener("click", function () {
        if (!window.confirm("Отменить это локальное решение?")) return;
        var next = copyLocalState();
        if (row.kind === "match") {
          next.matches = next.matches.filter(function (m) { return !(m.spotify_id === row.spotify_id && m.source_id === row.source_id); });
          next.decisions = next.decisions.filter(function(d){return !(d.spotify_id===row.spotify_id && d.source_id===row.source_id && d.status==="confirmed" && !d.superseded_by);});
        }
        if (row.kind === "decision") next.decisions = next.decisions.filter(function (d) { return d.decision_id !== row.decision_id; });
        if (row.kind === "noSpotify") {
          next.noSpotify = next.noSpotify.filter(function (n) { return n.source_id !== row.source_id; });
          next.decisions = next.decisions.filter(function(d){return !(d.source_id===row.source_id && d.status==="no_spotify_match" && !d.superseded_by);});
        }
        if (!saveLocalState(next)) return;
        overlay.remove();
        showLocalDecisionList();
      });
      line.appendChild(info); line.appendChild(remove); body.appendChild(line);
    });
    panel.appendChild(body);
    var foot = document.createElement("div");
    foot.style.cssText = "display:flex;justify-content:flex-end;gap:8px;padding:10px 16px;border-top:1px solid #444";
    var done = document.createElement("button");
    done.type = "button"; done.textContent = "Закрыть";
    done.style.cssText = "border:0;border-radius:16px;padding:8px 14px;background:#1ed760;color:#000;font:inherit;font-weight:700;cursor:pointer";
    done.addEventListener("click", function () { overlay.remove(); });
    foot.appendChild(done); panel.appendChild(foot);
    overlay.appendChild(panel);
    overlay.addEventListener("click", function (event) { if (event.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  function makeButton(label, handler) {
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.style.cssText = "border:1px solid #777;border-radius:16px;padding:7px 10px;background:transparent;color:#fff;font:inherit;cursor:pointer";
    button.addEventListener("click", handler);
    return button;
  }

  function normalizedTrackMatches(item, sourceId) {
    if (!item || !item.name) return false;
    var track = (window.__AC_INDEX || []).find(function (candidate) { return text(candidate.id) === text(sourceId); });
    if (!track) return false;
    var title = typeof NR === "function" ? NR(item.name) : text(item.name).toLowerCase().trim();
    var sourceTitle = typeof NR === "function" ? NR(track.t) : text(track.t).toLowerCase().trim();
    if (!title || title !== sourceTitle) return false;
    var artists = (item.artists || []).map(function (artist) {
      var name = text(artist && artist.name || artist);
      return typeof NR === "function" ? NR(name) : name.toLowerCase().trim();
    }).filter(Boolean);
    return artists.length > 0 && (track.a || []).some(function (artist) {
      var normalized = typeof NR === "function" ? NR(artist) : text(artist).toLowerCase().trim();
      return artists.indexOf(normalized) >= 0;
    });
  }

  function localDecisionForTrack(item, spotifyId) {
    return localState.decisions.find(function (decision) {
      return decision.spotify_id === text(spotifyId) && !decision.recheck_required &&
        decision.status === "ambiguous" && !decision.superseded_by &&
        normalizedTrackMatches(item, decision.source_id);
    }) || null;
  }

  window.__AC_REJECTED_PAIR = function (spotifyId, url) {
    return !!url && localState.decisions.some(function (d) {
      return d.spotify_id === text(spotifyId) && d.status === "rejected" &&
        !d.recheck_required && !d.superseded_by && d.replacement_url === url &&
        (window.__AC_INDEX || []).some(function(t){return text(t.id)===d.source_id && urlMatches(t,url);});
    });
  };

  function auditLocalState(index, matchRows) {
    if (!Array.isArray(index) || !index.length) return false;
    var tracks = new Map();
    (Array.isArray(index) ? index : []).forEach(function (track) { if (track && isSourceId(track.id)) tracks.set(text(track.id), track); });
    var changed = false;
    localState.matches.forEach(function (match) {
      var track = tracks.get(match.source_id);
      var stale = !track || !urlMatches(track, match.replacement_url);
      if (stale && !match.recheck_required) { match.recheck_required = true; changed = true; }
      if (!stale && match.recheck_required && !match.new_candidate) { match.recheck_required = false; changed = true; }
    });
    localState.noSpotify.forEach(function (entry) {
      var track = tracks.get(entry.source_id);
      var stale = !track || !urlMatches(track, entry.replacement_url);
      var candidate = (Array.isArray(matchRows) ? matchRows : []).find(function (match) {
        return match && text(match.yandex_id) === entry.source_id && text(match.status) !== "Не совпадает" && isSpotifyId(match.spotify_id);
      });
      var newCandidate = !!candidate;
      if ((stale || newCandidate) && !entry.recheck_required) { entry.recheck_required = true; changed = true; }
      if (candidate && entry.new_candidate !== text(candidate.spotify_id)) {
        entry.new_candidate = text(candidate.spotify_id);
        changed = true;
      }
    });
    localState.decisions.forEach(function (decision) {
      var track = tracks.get(decision.source_id);
      var stale = !track || !urlMatches(track, decision.replacement_url);
      if (stale && !decision.recheck_required) { decision.recheck_required = true; changed = true; }
      if (!stale && decision.recheck_required && !decision.superseded_by) { decision.recheck_required = false; changed = true; }
    });
    if (changed) saveLocalState(localState);
    return changed;
  }

  function localNoSpotifyForTrack(item) {
    if (!item || !item.name) return null;
    var title = typeof NR === "function" ? NR(item.name) : text(item.name).toLowerCase().trim();
    var artists = (item.artists || []).map(function (artist) {
      var name = text(artist && artist.name || artist);
      return typeof NR === "function" ? NR(name) : name.toLowerCase().trim();
    }).filter(Boolean);
    if (!title || !artists.length) return null;
    return localState.noSpotify.find(function (entry) {
      var track = (window.__AC_INDEX || []).find(function (candidate) { return text(candidate.id) === entry.source_id; });
      if (!track) return false;
      if (entry.recheck_required && !entry.new_candidate) return false;
      var candidateTitle = typeof NR === "function" ? NR(track.t) : text(track.t).toLowerCase().trim();
      if (candidateTitle !== title) return false;
      return (track.a || []).some(function (artist) {
        var normalized = typeof NR === "function" ? NR(artist) : text(artist).toLowerCase().trim();
        return artists.indexOf(normalized) >= 0;
      });
    }) || null;
  }

  window.__AC_LOCAL_DECISION_LOOKUP = function (item, spotifyId) {
    var id = text(spotifyId);
    var localMatch = localState.matches.find(function (match) {
      return match.spotify_id === id && !match.recheck_required;
    });
    var published = publishedMatch(id);
    if (localMatch && published && text(published.status) === "Не совпадает") return null;
    if (localMatch && published && text(published.yandex_id) && text(published.yandex_id) !== localMatch.source_id) return null;
    if (localMatch && localState.decisions.some(function (decision) { return decision.source_id === localMatch.source_id && decision.spotify_id === id && decision.status !== "confirmed" && !decision.recheck_required && !decision.superseded_by; })) return null;
    if (localMatch) {
      var sourceTrack = (window.__AC_INDEX || []).find(function (track) { return text(track.id) === localMatch.source_id; });
      if (sourceTrack && urlMatches(sourceTrack, localMatch.replacement_url) && sourceTrack.u) return sourceTrack.u;
    }
    var localDecision = localDecisionForTrack(item, id);
    if (localDecision) return null;
    if (localNoSpotifyForTrack(item)) return null;
    return undefined;
  };

  function publishedMatch(spotifyId) {
    var rows = Array.isArray(window.__AC_SPOTIFY_MATCHES) ? window.__AC_SPOTIFY_MATCHES : [];
    return rows.find(function (match) { return match && text(match.spotify_id) === text(spotifyId); }) || null;
  }

  function decisionKey(decision) {
    if (decision.status === "no_spotify_match") return "source|" + decision.source_id;
    return decision.source_id + "|" + (decision.spotify_ids[0] || "") + "|" + decision.status + "|" + decision.scope;
  }

  function applyReviewedDecisions(decisions, index) {
    var tracks = new Map();
    (Array.isArray(index) ? index : []).forEach(function (track) {
      if (track && isSourceId(track.id)) tracks.set(text(track.id), track);
    });
    var next = {
      version: 1,
      matches: localState.matches.map(function (entry) { return Object.assign({}, entry); }),
      noSpotify: localState.noSpotify.map(function (entry) { return Object.assign({}, entry); }),
      decisions: (Array.isArray(localState.decisions) ? localState.decisions : []).map(function (entry) { return Object.assign({}, entry); })
    };
    var applied = 0;
    var reviewRequired = 0;
    var decisionOnly = 0;
    var blocked = 0;
    var newCandidatesAfterNoSpotify = 0;
    var conflicts = [];

    (Array.isArray(decisions) ? decisions : []).forEach(function (decision) {
      if (!decision || decision.unknown_status) { blocked += 1; return; }
      var track = tracks.get(decision.source_id);
      if (!track) { blocked += 1; return; }
      var currentUrl = text(track.u || track.url);
      if (!decision.replacement_url || decision.replacement_url !== currentUrl) {
        reviewRequired += 1;
        return;
      }
      if (decision.status === "no_spotify_match") {
        var priorNoMatch = next.noSpotify.find(function (entry) { return entry.source_id === decision.source_id; });
        if (priorNoMatch && decision.supersedes_decision_id && priorNoMatch.decision_id !== decision.supersedes_decision_id) { blocked += 1; return; }
        if (priorNoMatch && !decision.supersedes_decision_id) {
          decisionOnly += 1;
          applied += 1;
          return;
        }
        if (next.matches.some(function (match) { return match.source_id === decision.source_id; })) {
          conflicts.push({ spotify_id: "", source_id: decision.source_id, other_source_id: "", type: "source-already-has-match" });
          blocked += 1;
          return;
        }
        var previousNoSpotify = next.noSpotify.find(function (entry) { return entry.source_id === decision.source_id; });
        var noSpotifyRow = {
          source_id: decision.source_id,
          replacement_url: currentUrl,
          decision_id: text(decision.decision_id),
          reviewed_at: text(decision.reviewed_at),
          reason: text(decision.reason),
          checked_markets: stringList(decision.checked_markets),
          recheck_required: false
        };
        var noMatchDecision = {
          decision_id: text(decision.decision_id) || "local-no-spotify-" + decision.source_id,
          queue_id: text(decision.queue_id),
          source_id: decision.source_id,
          replacement_url: currentUrl,
          status: "no_spotify_match",
          scope: "source",
          spotify_id: "",
          reviewed_at: text(decision.reviewed_at),
          reason: text(decision.reason),
          checked_markets: stringList(decision.checked_markets),
          supersedes_decision_id: text(decision.supersedes_decision_id),
          recheck_required: false
        };
        var previousDecision = next.decisions.find(function (entry) { return entry.decision_id === decision.supersedes_decision_id; });
        if (decision.supersedes_decision_id && !previousDecision) { blocked += 1; return; }
        if (previousDecision) previousDecision.recheck_required = true;
        if (previousNoSpotify && !decision.supersedes_decision_id) { decisionOnly += 1; applied += 1; return; }
        if (previousNoSpotify) Object.assign(previousNoSpotify, noSpotifyRow);
        else next.noSpotify.push(noSpotifyRow);
        var oldNoMatchDecision = next.decisions.find(function (entry) { return entry.decision_id === noMatchDecision.decision_id; });
        if (!oldNoMatchDecision) next.decisions.push(noMatchDecision);
        else Object.assign(oldNoMatchDecision, noMatchDecision);
        applied += 1;
        return;
      }
      if (decision.status !== "confirmed" && decision.status !== "rejected" && decision.status !== "ambiguous") {
        blocked += 1;
        return;
      }
      if (decision.scope !== "candidate" || decision.spotify_ids.length !== 1 || !isSpotifyId(decision.spotify_ids[0])) { blocked += 1; return; }

      var spotifyId = decision.spotify_ids[0];
      var existingNoSpotify = next.noSpotify.find(function (entry) { return entry.source_id === decision.source_id; });
      if (existingNoSpotify && decision.supersedes_decision_id && existingNoSpotify.decision_id !== decision.supersedes_decision_id) { blocked += 1; return; }
      if (existingNoSpotify && !decision.supersedes_decision_id) {
        existingNoSpotify.recheck_required = true;
        existingNoSpotify.new_candidate = spotifyId;
        var priorNoMatch = next.decisions.find(function (entry) { return entry.decision_id === existingNoSpotify.decision_id; });
        if (priorNoMatch) priorNoMatch.recheck_required = true;
        newCandidatesAfterNoSpotify += 1;
        reviewRequired += 1;
        return;
      }
      if (existingNoSpotify && decision.supersedes_decision_id) {
        var oldNoSpotifyDecision = next.decisions.find(function (entry) { return entry.decision_id === decision.supersedes_decision_id; });
        if (!oldNoSpotifyDecision || oldNoSpotifyDecision.decision_id !== existingNoSpotify.decision_id) { blocked += 1; return; }
      }

      var rejectedById = next.decisions.find(function (entry) { return entry.spotify_id === spotifyId && entry.source_id === decision.source_id && entry.status === "rejected" && !entry.recheck_required && !entry.superseded_by; });
      if (decision.status === "confirmed" && rejectedById && !decision.supersedes_decision_id) { blocked += 1; return; }
      if (decision.status === "confirmed") {
        var idOwners = next.matches.filter(function (match) {
          return match.spotify_id === spotifyId && match.source_id !== decision.source_id;
        });
        if (idOwners.length) {
          conflicts.push({ spotify_id: spotifyId, source_id: decision.source_id, other_source_id: idOwners.map(function (match) { return match.source_id; }).join(",") });
          blocked += 1;
          return;
        }
      }

      if (decision.status === "confirmed") {
        var published = publishedMatch(spotifyId);
        if (published && (text(published.status) === "Не совпадает" || (text(published.yandex_id) && text(published.yandex_id) !== decision.source_id))) {
          blocked += 1;
          return;
        }
      }

      if (decision.status === "confirmed") {
        if (next.noSpotify.some(function (entry) {
          return entry.source_id === decision.source_id && entry.decision_id !== decision.supersedes_decision_id;
        })) {
          blocked += 1;
          return;
        }
        var previousNegative = next.decisions.find(function (entry) {
          return entry.source_id === decision.source_id && entry.spotify_id === spotifyId && entry.status === "rejected" && !entry.recheck_required;
        });
        if (previousNegative && decision.supersedes_decision_id !== previousNegative.decision_id) { blocked += 1; return; }
      }

      var key = decisionKey(decision);
      var superseded = decision.supersedes_decision_id && next.decisions.find(function (entry) {
        return entry.decision_id === decision.supersedes_decision_id;
      });
      if (decision.supersedes_decision_id && !superseded) { blocked += 1; return; }
      if (superseded && (superseded.source_id !== decision.source_id ||
          !(superseded.status === "no_spotify_match" && decision.status === "confirmed" && superseded.spotify_id === "") &&
          superseded.spotify_id !== spotifyId)) { blocked += 1; return; }
      if (superseded) { superseded.recheck_required = true; superseded.superseded_by = text(decision.decision_id); }
      if (decision.status === "confirmed" && superseded && superseded.status === "no_spotify_match") {
        next.noSpotify = next.noSpotify.filter(function (entry) { return entry.source_id !== decision.source_id; });
      }
      var savedDecision = {
        decision_id: text(decision.decision_id) || "local-" + key,
        queue_id: text(decision.queue_id),
        source_id: decision.source_id,
        replacement_url: currentUrl,
        status: decision.status,
        scope: decision.scope,
        spotify_id: spotifyId,
        reviewed_at: text(decision.reviewed_at),
        reason: text(decision.reason),
        availability: text(decision.availability) || "unknown",
        supersedes_decision_id: text(decision.supersedes_decision_id),
        recheck_required: false
      };
      if (superseded && superseded.status === "no_spotify_match") {
        var localNoSpotifyToResolve = next.noSpotify.find(function (entry) { return entry.source_id === decision.source_id && entry.decision_id === superseded.decision_id; });
        if (localNoSpotifyToResolve) next.noSpotify = next.noSpotify.filter(function (entry) { return entry !== localNoSpotifyToResolve; });
      }
      var oldDecision = next.decisions.find(function (entry) { return entry.decision_id === savedDecision.decision_id; });
      if (!oldDecision) next.decisions.push(savedDecision);
      else Object.assign(oldDecision, savedDecision);

      if (decision.status !== "confirmed") decisionOnly += 1;
      if (decision.status === "rejected") {
        next.matches = next.matches.filter(function(m) {
          return m.spotify_id !== spotifyId || m.source_id !== decision.source_id || m.replacement_url !== currentUrl;
        });
      }
      if (decision.status === "confirmed") {
        var existing = next.matches.find(function (match) { return match.spotify_id === spotifyId && match.source_id === decision.source_id; });
        var localMatch = {
          spotify_id: spotifyId,
          source_id: decision.source_id,
          replacement_url: currentUrl,
          decision_id: savedDecision.decision_id,
          reviewed_at: savedDecision.reviewed_at,
          availability: savedDecision.availability,
          recheck_required: false
        };
        if (existing) Object.assign(existing, localMatch);
        else next.matches.push(localMatch);
      }
      applied += 1;
    });

    if (!saveLocalState(next)) return { saved: false, applied: 0, decisionOnly: decisionOnly, reviewRequired: reviewRequired, blocked: blocked, conflicts: conflicts, newCandidatesAfterNoSpotify: newCandidatesAfterNoSpotify };
    return { saved: true, applied: applied, decisionOnly: decisionOnly, reviewRequired: reviewRequired, blocked: blocked, conflicts: conflicts, newCandidatesAfterNoSpotify: newCandidatesAfterNoSpotify };
  }

  function applyPreview(preview) {
    if (!preview || !Array.isArray(preview.import_decisions)) throw new Error("Нет решений для локального применения");
    var result = applyReviewedDecisions(preview.import_decisions, window.__AC_INDEX);
    if (!result.saved) return;
    var message = "Локально применено: " + result.applied + "; отказано/спорно: " + result.decisionOnly + "; повторная проверка: " + result.reviewRequired + "; заблокировано: " + result.blocked;
    if (result.newCandidatesAfterNoSpotify) message += "; новые кандидаты после no_spotify_match: " + result.newCandidatesAfterNoSpotify;
    if (result.conflicts.length) message += "; конфликтов ID: " + result.conflicts.length;
    notify(message);
    var report = document.getElementById("ac-tr-report");
    if (report) report.remove();
  }

  /* Добавляет раздел в уже созданное окно настроек, не меняя сборку UI. */
  function injectSettingsSection(popup) {
    if (!popup || popup.querySelector("[data-ac-tr-section]")) return;
    var scroll = popup.lastElementChild;
    if (!scroll || scroll === popup || scroll.querySelector("[data-ac-tr-section]")) return;

    var section = document.createElement("details");
    section.setAttribute("data-ac-tr-section", "1");

    var heading = document.createElement("summary");
    heading.textContent = "Мои решения";
    heading.style.cssText = "font-size:15px;font-weight:700;margin:14px 0 8px";
    section.appendChild(heading);

    var actions = document.createElement("div");
    actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    actions.appendChild(makeButton("Посмотреть решения", showLocalDecisionList));
    actions.appendChild(makeButton("Сохранить для автора", exportProposals));
    actions.appendChild(makeButton("Загрузить решения или копию", importDecisions));
    actions.appendChild(makeButton("Резервная копия", exportLocalDecisions));
    section.appendChild(actions);

    var note = document.createElement("div");
    note.textContent = "Для автора сохраняются только новые подтверждённые пары. Личная копия включает также отклонения и историю. Ничего не отправляется автоматически.";
    note.style.cssText = "margin-top:8px;color:#b3b3b3;font-size:11px;line-height:15px";
    section.appendChild(note);

    var extra = document.createElement("details");
    var summary = document.createElement("summary");
    summary.textContent = "Дополнительно";
    extra.appendChild(summary);
    extra.appendChild(makeButton("Весь каталог для Track Review", exportQueue));
    extra.appendChild(makeButton("Скачать исходную копию", function(){
      var raw = localStorage.getItem(SNAPSHOT_KEY);
      if (!raw) { notify("Исходной копии пока нет"); return; }
      downloadText("anticensor-original-"+fileStamp()+".json", JSON.stringify({format:"anticensor-local-decisions",version:1,state:JSON.parse(raw)}),"application/json");
    }));
    section.appendChild(extra);
    (scroll.querySelector("#ac-decisions-slot") || scroll).appendChild(section);
  }

  function watchSettings() {
    if (typeof document === "undefined") return;
    var attach = function () {
      var popup = document.getElementById("ac-settings-popup");
      if (popup) injectSettingsSection(popup);
    };
    if (!document.body) {
      document.addEventListener("DOMContentLoaded", function () {
        new MutationObserver(attach).observe(document.body, { childList: true });
        attach();
      }, { once: true });
      return;
    }
    new MutationObserver(attach).observe(document.body, { childList: true });
    attach();
  }

  window.addEventListener("anticensor:index-changed", function () {
    auditLocalState(window.__AC_INDEX, window.__AC_SPOTIFY_MATCHES);
  });

  window.__AC_INTEGRATION_API = {
    schema: QUEUE_SCHEMA,
    decisionsSchema: DECISIONS_SCHEMA,
    schemaVersion: SCHEMA_VERSION,
    buildQueue: buildQueue,
    proposals: proposals,
    toJsonl: toJsonl,
    parseImportText: parseImportText,
    extractDecisionRecords: extractDecisionRecords,
    normalizeDecisionRecords: normalizeDecisionRecords,
    buildPreview: buildPreview,
    applyReviewedDecisions: applyReviewedDecisions,
    auditLocalState: auditLocalState,
    buildDiagnosticsQueue: buildDiagnosticsQueue,
    diagnosticsEntryStatus: diagnosticsEntryStatus,
    exportDiagnosticsQueue: exportDiagnosticsQueue,
    exportDiagnosticsEntry: exportDiagnosticsEntry,
    importDiagnostics: importDiagnostics,
    exportLocalDecisions: exportLocalDecisions,
    importLocalDecisions: importLocalDecisions,
    copyLocalState: copyLocalState
  };

  watchSettings();
})();
