// Spicetify playlist reader. No Web API, playback or playlist mutations.
(function () {
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function id(uri, kind = 'track') {
    return typeof uri === 'string' && uri.startsWith('spotify:' + kind + ':')
      && uri.split(':').length === 3 && /^[A-Za-z0-9]{22}$/.test(uri.split(':')[2]) ? uri.split(':')[2] : null;
  }
  function row(entry, index) {
    const t = entry?.track ?? entry?.item ?? entry ?? {};
    const duration = t.duration?.milliseconds ?? t.duration?.totalMilliseconds ??
      t.durationMs ?? t.duration_ms ?? t.duration;
    const playable = t.isPlayable ?? t.playability?.playable ?? entry?.isPlayable;
    const artists = t.artists?.items ?? t.artists;
    const uri = t.uri ?? t.link ?? entry?.uri;
    const original = t.originalUri ?? t.linkedFrom?.uri ?? t.linked_from?.uri;
    const trackId = id(uri);
    const reason = t.playability?.reason ?? t.unplayableReason;
    return {
      position: index + 1, spotify_id: trackId,
      uri: trackId ? uri : null, original_spotify_id: id(original),
      title: t.name ?? t.title ?? '',
      artists: Array.isArray(artists) ? artists.map(a => typeof a === 'string' ? a :
        a?.name ?? a?.profile?.name).filter(Boolean) : [],
      artist_ids: Array.isArray(artists) ? artists.map(a => id(a?.uri, 'artist')).filter(Boolean) : [],
      album: t.album?.name ?? t.albumOfTrack?.name ?? '',
      album_id: id(t.album?.uri ?? t.albumOfTrack?.uri, 'album'),
      duration_ms: Number.isFinite(duration) && duration > 0 ? duration : null,
      explicit: typeof t.isExplicit === 'boolean' ? t.isExplicit : null,
      playable: typeof playable === 'boolean' ? playable : null,
      reason: typeof reason === 'string' ? reason : null
    };
  }
  async function scan(playlistId, api, expected = 0, options={}) {
    const liked=playlistId===null;
    if (!liked && !/^[A-Za-z0-9]{22}$/.test(playlistId)) throw Error('Invalid playlist ID');
    if (typeof api?.[liked?'getTracks':'getContents']!=='function')
      throw Error('Эта версия Spotify не поддерживает чтение выбранного списка. Загрузите отчёт Scanner.');
    const uri = 'spotify:playlist:' + playlistId;
    const rows = [], pages = [], seen = new Set();
    let total = null, warning = null, sampleKeys = [];
    for (let i = 0; i < 100; i++) {
      if (options.signal?.aborted) throw Error('Сканирование остановлено');
      const pageArgs={offset:rows.length,limit:10000};
      const result=await (liked?api.getTracks(i?pageArgs:{limit:10000}):api.getContents(uri,pageArgs));
      if (options.signal?.aborted) throw Error('Сканирование остановлено');
      const items = Array.isArray(result)?result:result?.items ?? result?.tracks?.items ?? result?.tracks;
      if (!Array.isArray(items)) throw Error('Missing items');
      if (!i) {
        total = [result.totalLength, result.totalCount, result.total, result.tracks?.totalCount].find(n=>Number.isSafeInteger(n)&&n>=0) ?? null;
        sampleKeys = Object.keys(items.find(Boolean) || {});
      }
      if (!items.length) break;
      const page = items.map((item, j) => row(item, rows.length + j));
      const key = JSON.stringify(items.map((item,j) => [item?.uid,page[j].uri,page[j].title]));
      if (seen.has(key)) { warning = 'repeated-page'; break; }
      seen.add(key);
      pages.push(page.length);
      rows.push(...page);
      options.progress?.(rows.length,total);
      if (rows.length >= (total ?? (expected || Infinity))) break;
      if(i===99) warning='page-limit';
    }
    if ((total !== null && rows.length !== total) || (expected && rows.length !== expected)) warning ||= 'count-mismatch';
    return {format:'anticensor-scanner-v1', playlist_id:playlistId, scanned_at:new Date().toISOString(),
      total, expected, pages, warning, sample_keys:sampleKeys, rows};
  }
  if (typeof window === 'undefined') { module.exports = {scan, row}; return; }
  window.AntiCensorScanner = {
    scan: (id, expected, options) => scan(id, window.Spicetify.Platform.PlaylistAPI, expected, options),
    liked: options => scan(null,window.Spicetify.Platform.LibraryAPI,0,options)
  };
  // Only the short-lived launcher supplies a job. Standalone installs do not auto-export.
  const job = null; // LOCAL_JOB
  if (!job) return;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;left:12px;bottom:110px;z-index:2147483647;padding:14px;border-radius:12px;background:#16382a;color:white';
  function status(msg) {
    panel.textContent = 'AntiCensor Scanner · ' + msg;
    if (!panel.isConnected) (document.body || document.documentElement).appendChild(panel);
  }
  status('ожидание Spicetify');
  async function post(payload) {
    const response = await fetch(job.endpoint, {method:'POST', body:JSON.stringify(payload),
      credentials:'omit', redirect:'error', referrerPolicy:'no-referrer'});
    if (!response.ok) throw Error('HTTP ' + response.status);
  }
  (async () => {
    for (let n = 0; n < 120 && !window.Spicetify?.Platform?.PlaylistAPI?.getContents; n++) await wait(500);
    for (let i = 0; i < 3; i++) {
      try {
        status('чтение плейлиста, попытка ' + (i+1));
        const data = await window.AntiCensorScanner.scan(job.id, job.expected);
        if (data.rows.length === 0 && i < 2) { await wait(3000); continue; }
        status('получено ' + data.rows.length);
        try { await post(data); } catch (_) {
          status('нет связи с локальным сборщиком · ' + data.rows.length);
          const link = document.createElement('a');
          link.textContent = ' · Сохранить JSON';
          link.download = 'AntiCensorScanner-export.json';
          link.href = URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}));
          panel.appendChild(link);
          return;
        }
        status('сохранено строк ' + data.rows.length);
        window.Spicetify.showNotification?.('AntiCensor Scanner · строк ' + data.rows.length);
        return;
      } catch (err) {
        if (i < 2) { await wait(3500); continue; }
        status('ошибка ' + err.name + ' ' + (err.status || '') + ' · ' + String(err.message).slice(0,80));
        await post({error:'playlist-read-failed', name:err.name, status:err.status || null});
      }
    }
  })().catch(() => window.Spicetify?.showNotification?.('AntiCensor Scanner · нет связи с локальным сборщиком'));
})();
