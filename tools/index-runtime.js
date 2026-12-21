var MT = new Map();
var spotifyMatchRows = new Map(SPOTIFY_MATCHES.map(match => [match.spotify_id, match]));
window.__AC_SPOTIFY_MATCHES = SPOTIFY_MATCHES;
var spotifyMatches = new Map(SPOTIFY_MATCHES.filter(match => match.status !== "Не совпадает").map(match => [match.spotify_id, match.yandex_id]));
var tracksById = new Map();
function NR(value) {
  return (value || "").toLowerCase().normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\s+-\s+.*$/, " ")
    .replace(/&amp;|&/g, " ")
    .replace(/[^\p{L}\p{Nd}]+/gu, " ")
    .replace(/\s+/g, " ").trim();
}
function TL(value) {
  var map = {
    "а":"a","б":"b","в":"v","г":"g","д":"d","е":"e","ё":"e","ж":"zh","з":"z","и":"i","й":"y",
    "к":"k","л":"l","м":"m","н":"n","о":"o","п":"p","р":"r","с":"s","т":"t","у":"u","ф":"f",
    "х":"kh","ц":"ts","ч":"ch","ш":"sh","щ":"shch","ъ":"","ы":"y","ь":"","э":"e","ю":"yu","я":"ya",
    "і":"i","ї":"i","є":"e","ґ":"g"
  };
  return String(value || "").replace(/[\u0400-\u04FF]/g, function (ch) {
    return map[ch] !== undefined ? map[ch] : ch;
  });
}
function TS(value) {
  return TL(value)
    .replace(/shch/g, "sh").replace(/kh/g, "h").replace(/ts/g, "c").replace(/zh/g, "z")
    .replace(/ch/g, "c").replace(/yu/g, "u").replace(/ya/g, "a").replace(/yo/g, "e")
    .replace(/ph/g, "f").replace(/[jqw]/g, function (ch) { return ch === "j" ? "i" : ch === "q" ? "k" : "v"; })
    .replace(/y/g, "i").replace(/[^a-z0-9]+/g, "").replace(/(.)\1+/g, "$1");
}
function TKey(value) { return TS(NR(value)); }
function VM(value) {
  var s = (value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  var out = [];
  function add(key, re) { if (re.test(s) && out.indexOf(key) < 0) out.push(key); }
  add("remix", /\bremix\b|\brmx\b/);
  add("live", /\blive\b/);
  add("acoustic", /\bacoustic\b|\bunplugged\b/);
  add("instrumental", /\binstrumental\b/);
  add("karaoke", /\bkaraoke\b/);
  add("cover", /\bcover\b/);
  add("radio edit", /\bradio edit\b/);
  add("remaster", /\bremaster(ed)?\b/);
  add("sped up", /\bsped up\b|\bspeed up\b/);
  add("slowed", /\bslowed\b/);
  add("extended", /\bextended\b/);
  add("demo", /\bdemo\b/);
  add("edit", /\bedit\b/);
  return out;
}
function VC(left, right) {
  var a = Array.isArray(left) ? left.filter(Boolean) : [];
  var b = Array.isArray(right) ? right.filter(Boolean) : [];
  if (!a.length && !b.length) return true;
  if (!a.length || !b.length || a.length !== b.length) return false;
  return a.every(function (item) { return b.indexOf(item) >= 0; });
}
var MTT = new Map();
function indexTracks() {
  MT.clear();
  MTT.clear();
  tracksById.clear();
  for (const track of MI) {
    if (track.id) tracksById.set(String(track.id), track);
    const title = NR(track.t);
    if (!MT.has(title)) MT.set(title, []);
    MT.get(title).push(track);
    const translit = TKey(track.t);
    if (!MTT.has(translit)) MTT.set(translit, []);
    MTT.get(translit).push(track);
  }
}
indexTracks();
function LA(item, spotifyId) {
  if (!item || !item.name) return null;
  if (spotifyMatchRows.get(String(spotifyId || ""))?.status === "Не совпадает") return null;
  if (typeof window.__AC_LOCAL_DECISION_LOOKUP === "function") {
    const localResult = window.__AC_LOCAL_DECISION_LOOKUP(item, String(spotifyId || ""));
    if (localResult !== undefined) return localResult;
  }
  const mappedId = spotifyMatches.get(spotifyId);
  const mappedTrack = mappedId && tracksById.get(mappedId);
  if (mappedTrack && mappedTrack.u) return mappedTrack.u;
  const artists = (item.artists || []).map(artist => NR(artist && artist.name)).filter(Boolean);
  if (!artists.length) return null;
  const title = NR(item.name);
  const markers = VM(item.name);
  const primaryArtist = artists[0];
  const artistKey = value => TKey(value);
  const artistMatches = (left, right) => left === right || artistKey(left) === artistKey(right);
  const matchesArtist = track => Array.isArray(track.a) && track.a.some(artist => {
    const candidate = NR(artist);
    return artists.some(itemArtist => artistMatches(candidate, itemArtist));
  });
  const matchesVersion = track => VC(markers, track.v);
  const preferPrimary = list => {
    if (!primaryArtist) return list;
    const primary = list.filter(track => Array.isArray(track.a) && NR(track.a[0]) === primaryArtist);
    return primary.length ? primary : list;
  };
  let candidates = (MT.get(title) || []).filter(function (track) {
    return matchesArtist(track) && matchesVersion(track);
  });
  if (candidates.length) candidates = preferPrimary(candidates);
  if (!candidates.length) {
    candidates = (MTT.get(TKey(item.name)) || []).filter(function (track) {
      return matchesArtist(track) && matchesVersion(track);
    });
    if (candidates.length) candidates = preferPrimary(candidates);
  }
  if (!candidates.length && /\*+/.test(item.name)) {
    const parts = item.name.split(/\*+/).map(NR);
    if (parts.some(Boolean)) {
      candidates = MI.filter(track => {
        if (!matchesArtist(track) || !matchesVersion(track)) return false;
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
      if (candidates.length) candidates = preferPrimary(candidates);
    }
  }
  const urls = [...new Set(candidates.map(track => track.u).filter(Boolean))];
  return urls.length === 1 ? urls[0] : null;
}
function FI(){return LA(Spicetify.Player.data&&Spicetify.Player.data.item, v())}
function FN(it){return LA(it, it && (it.uri || '').split(':').pop())}
window.__AC_LOOKUP = function (id, title, artists) {
  if (spotifyMatchRows.get(String(id || ""))?.status === "Не совпадает") return null;
  return LA({name: title, artists: artists.map(name => ({name}))}, id);
};
window.__AC_LOOKUP_DIAG = function (id, title, artists) {
  const spotifyId = String(id || "");
  const itemArtists = (artists || []).map((name) => NR(name && name.name ? name.name : name)).filter(Boolean);
  const noReplaceRule = spotifyMatchRows.get(spotifyId);
  if (noReplaceRule && noReplaceRule.status !== "Не совпадает") { /* positive/manual match */ }
  if (noReplaceRule && noReplaceRule.status === "Не совпадает") {
    return {
      spotifyTrackId: spotifyId,
      title: String(title || ""),
      artists: itemArtists,
      resolved: false,
      reason: "manual-match-tag-not-a-match",
      manualMatch: noReplaceRule
    };
  }
  const mappedId = spotifyMatches.get(spotifyId) || null;
  const mappedTrack = mappedId && tracksById.get(String(mappedId));
  const titleKey = NR(title);
  const titleHits = MT.get(titleKey) || [];
  const artistHits = titleHits.filter((track) =>
    Array.isArray(track.a) && track.a.some((artist) => itemArtists.includes(NR(artist)))
  );
  const urls = [...new Set(artistHits.map((track) => track.u).filter(Boolean))];
  const url = LA({name: title, artists: itemArtists.map((name) => ({name}))}, spotifyId);
  const selectedTrack = mappedTrack && mappedTrack.u
    ? mappedTrack
    : urls.length === 1 ? artistHits.find((track) => track.u === urls[0]) : null;
  let reason = "no-match";
  if (mappedTrack && mappedTrack.u) reason = "manual-match";
  else if (urls.length === 1) reason = "unique-title-and-artist-match";
  else if (urls.length > 1) reason = "ambiguous-multiple-replacements";
  else if (!titleHits.length) reason = "title-not-in-index";
  else if (!itemArtists.length) reason = "artist-metadata-missing";
  else reason = "artist-does-not-match";
  return {
    spotifyTrackId: spotifyId || null,
    title: String(title || ""),
    normalizedTitle: titleKey,
    artists: itemArtists,
    mappedYandexId: mappedId,
    mappedTrackFound: !!(mappedTrack && mappedTrack.u),
    titleCandidates: titleHits.length,
    titleAndArtistCandidates: artistHits.length,
    uniqueReplacementUrls: urls.length,
    candidates: artistHits.slice(0, 20).map((track) => ({
      yandexTrackId: String(track.id),
      title: track.t,
      artists: track.a,
      replacementUrl: track.u
    })),
    selectedReplacement: selectedTrack ? {
      yandexTrackId: String(selectedTrack.id),
      title: selectedTrack.t,
      artists: selectedTrack.a,
      replacementUrl: selectedTrack.u,
      selection: mappedTrack && mappedTrack.u ? "manual-spotify-match" : "unique-title-and-artist"
    } : null,
    replacementUrl: url || null,
    resolved: !!url,
    reason: reason
  };
};
