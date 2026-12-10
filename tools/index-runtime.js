var MT = new Map();
var spotifyMatches = new Map(SPOTIFY_MATCHES.map(match => [match.spotify_id, match.yandex_id]));
var tracksById = new Map();
function NR(value) {
  return (value || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&amp;|&/g, " ")
    .replace(/[^\p{L}\p{Nd}]+/gu, " ")
    .replace(/\s+/g, " ").trim();
}
function indexTracks() {
  MT.clear();
  tracksById.clear();
  for (const track of MI) {
    if (track.id) tracksById.set(String(track.id), track);
    const title = NR(track.t);
    if (!MT.has(title)) MT.set(title, []);
    MT.get(title).push(track);
  }
}
indexTracks();
function LA(item, spotifyId) {
  if (!item || !item.name) return null;
  const mappedId = spotifyMatches.get(spotifyId);
  const mappedTrack = mappedId && tracksById.get(mappedId);
  if (mappedTrack && mappedTrack.u) return mappedTrack.u;
  const artists = (item.artists || []).map(artist => NR(artist && artist.name)).filter(Boolean);
  if (!artists.length) return null;
  const title = NR(item.name);
  const matchesArtist = track => Array.isArray(track.a) && track.a.some(artist => artists.includes(NR(artist)));
  let candidates = (MT.get(title) || []).filter(matchesArtist);
  if (!candidates.length && /\*+/.test(item.name)) {
    const parts = item.name.split(/\*+/).map(NR);
    if (parts.some(Boolean)) {
      candidates = MI.filter(track => {
        if (!matchesArtist(track)) return false;
        const candidate = NR(track.t);
        let position = 0;
        for (const part of parts) {
          if (!part) continue;
          const found = candidate.indexOf(part, position);
          if (found < 0 || (position === 0 && parts[0] && found !== 0)) return false;
          position = found + part.length;
        }
        return !parts[parts.length - 1] || candidate.endsWith(parts[parts.length - 1]);
      });
    }
  }
  const urls = [...new Set(candidates.map(track => track.u).filter(Boolean))];
  return urls.length === 1 ? urls[0] : null;
}
function FI(){return LA(Spicetify.Player.data&&Spicetify.Player.data.item, v())}
function FN(it){return LA(it, it && (it.uri || '').split(':').pop())}
window.__AC_LOOKUP = function (id, title, artists) {
  return LA({name: title, artists: artists.map(name => ({name}))}, id);
};

// Rebuild the community index in the background without replacing a working index on errors.
(function () {
  const sources = [
    { base: "https://raw.githubusercontent.com/Hazzz895/FckCensorData/refs/heads/main", html: true },
    { base: "https://raw.githubusercontent.com/fcensor-data/FkCensorData/refs/heads/main", html: false }
  ];
  let running = false;
  function validTrack(track) {
    return track && /^\d+$/.test(String(track.id)) && typeof track.t === "string" && track.t.trim() &&
      Array.isArray(track.a) && track.a.some(artist => typeof artist === "string" && artist.trim()) &&
      typeof track.u === "string" && /^https:\/\//i.test(track.u);
  }
  function applyTracks(tracks) {
    MI = tracks;
    indexTracks();
    window.__AC_INDEX = MI;
    window.dispatchEvent(new Event("anticensor:index-changed"));
  }
  async function updateSources() {
    if (running) return;
    running = true;
    try {
      const metadata = new Map();
      const urls = new Map();
      let previousCounts = {};
      try { previousCounts = JSON.parse(localStorage.getItem("ac_community_source_counts") || "{}"); } catch (error) { previousCounts = {}; }
      const sourceCounts = {};
      for (const source of sources) {
        const sourceMetadata = new Set();
        const sourceUrls = new Set();
        const responses = await Promise.all([
          fetch(source.base + "/README.md", {cache: "no-cache"}),
          fetch(source.base + "/list_v2.json", {cache: "no-cache"})
        ]);
        if (responses.some(response => !response.ok)) throw new Error("Source unavailable");
        const [readme, manifest] = await Promise.all([responses[0].text(), responses[1].json()]);
        if (!Array.isArray(manifest.sources)) throw new Error("Invalid manifest");
        if (source.html) {
          const doc = new DOMParser().parseFromString(readme, "text/html");
          for (const row of doc.querySelectorAll("tr")) {
            const cells = row.querySelectorAll("td");
            if (cells.length < 3) continue;
            const link = cells[1].querySelector('a[href*="music.yandex.ru/track/"]');
            const match = link && link.getAttribute("href").match(/\/track\/(\d+)/);
             const artists = [...cells[2].querySelectorAll("a")].map(a => a.textContent.trim()).filter(Boolean);
             if (match && link.textContent.trim() && artists.length) sourceMetadata.add(match[1]);
            if (match && link.textContent.trim() && artists.length && !metadata.has(match[1])) {
              metadata.set(match[1], {t: link.textContent.trim(), a: artists});
            }
          }
        } else {
          for (const line of readme.split("\n")) {
            const track = line.match(/\[([^\]]+)\]\(https:\/\/music\.yandex\.ru\/track\/(\d+)\)/);
            if (!track) continue;
             const artists = [...line.slice(track.index + track[0].length).matchAll(/\[([^\]]+)\]\(https:\/\/music\.yandex\.ru\/artist\/\d+\)/g)].map(m => m[1]);
             if (artists.length) sourceMetadata.add(track[2]);
            if (artists.length && !metadata.has(track[2])) metadata.set(track[2], {t: track[1], a: artists});
          }
        }
        for (const group of manifest.sources) {
          for (const store of group.tracksStorages || []) {
            if (!store.urlTemplate) continue;
            const template = store.urlTemplate.startsWith("https://") ? store.urlTemplate : "https://" + store.urlTemplate;
            for (const entry of store.trackIds || []) {
               const id = String(entry && typeof entry === "object" ? entry.id : entry);
               if (/^\d+$/.test(id)) sourceUrls.add(id);
              if (/^\d+$/.test(id) && !urls.has(id)) urls.set(id, template.replace("%%", id));
            }
            for (const id of Object.keys(store.tracks || {})) {
              if (/^\d+$/.test(id)) sourceUrls.add(id);
              if (/^\d+$/.test(id) && !urls.has(id)) urls.set(id, template.replace("%%", id));
            }
          }
        }
        if (!sourceMetadata.size || !sourceUrls.size) throw new Error("Empty or unrecognized community source: " + source.base);
        const previous = previousCounts[source.base];
        if (previous && (sourceMetadata.size < previous.metadata * 0.8 || sourceUrls.size < previous.urls * 0.8)) {
          throw new Error("Incomplete community source: " + source.base);
        }
        sourceCounts[source.base] = {metadata: sourceMetadata.size, urls: sourceUrls.size};
      }
      const next = [];
      for (const [id, meta] of metadata) {
        if (urls.has(id)) next.push({id, t: meta.t, a: meta.a, u: urls.get(id)});
      }
      if (next.length < Math.max(100, MI.length * 0.8)) throw new Error("Incomplete community index");
      const merged = new Map(MI.filter(validTrack).map(track => [String(track.id), track]));
      for (const track of next) if (validTrack(track)) merged.set(String(track.id), track);
      const updated = [...merged.values()];
      try { localStorage.setItem("ac_community_index", JSON.stringify(updated)); } catch (error) { console.warn("[AntiCensor] Index cache:", error); }
      try { localStorage.setItem("ac_community_source_counts", JSON.stringify(sourceCounts)); } catch (error) { console.warn("[AntiCensor] Source counts cache:", error); }
      applyTracks(updated);
    } catch (error) {
      console.warn("[AntiCensor] Community index update failed:", error);
    } finally {
      running = false;
    }
  }
  try {
    const cached = JSON.parse(localStorage.getItem("ac_community_index") || "null");
    if (Array.isArray(cached) && cached.length && cached.every(validTrack)) {
      const combined = new Map(MI.filter(validTrack).map(track => [String(track.id), track]));
      for (const track of cached) combined.set(String(track.id), track);
      applyTracks([...combined.values()]);
    }
  } catch (error) { console.warn("[AntiCensor] Invalid index cache:", error); }
  setTimeout(updateSources, 5000);
  setInterval(updateSources, 3600000);
})();
