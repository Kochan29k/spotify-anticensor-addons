// AntiCensor Badges — красная метка у треков, для которых есть замена.
// Работает отдельно от AntiCensor: берёт индекс из window.__AC_INDEX, базу — из кэша AntiCensor.
// Если у трека есть замена: штатная иконка Explicit обводится красным,
// а если её нет — в начало подзаголовка ставится маленькая прозрачная «E» с красной рамкой.
(function () {
  "use strict";

  // один экземпляр: Marketplace и ручная установка могут загрузить файл дважды
  if (window.__AC_BADGES) return;
  window.__AC_BADGES = 1;

  const BADGE = "ac-cens-badge";
  const FAKE = "ac-cens-fake";
  const TITLE = ".main-trackList-rowMainContentTitle, [class*=\"legacy-list-row-title\"]";
  const SUB = ".main-trackList-rowMainContentSubTitle, [class*=\"legacy-list-row-details\"]";
  const ARTIST = ".main-trackList-rowMainContentSubTitle a[href*=\"/artist/\"], [class*=\"legacy-list-row-details\"] a[href*=\"/artist/\"]";
  const ROW = ".main-trackList-trackListRow, [role=\"row\"]";
  const ICON = "span[data-encore-id=\"tagIcon\"]";

  let byName = null;
  let indexedList = null;
  let dbIds = null;
  let dbTs = 0;
  const idCache = new WeakMap();
  let timer = null;

  function norm(s) {
    return (s || "").toLowerCase().normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
      .replace(/\s+-\s+.*$/, " ")
      .replace(/[^\p{L}\p{Nd}]+/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function indexReady() {
    const list = window.__AC_INDEX;
    if (!Array.isArray(list) || !list.length) return false;
    if (byName && indexedList === list) return true;
    indexedList = list;
    byName = new Map();
    for (const r of list) {
      const title = norm(r.t);
      if (!byName.has(title)) byName.set(title, []);
      byName.get(title).push(r);
    }
    return true;
  }

  function dbReady() {
    if (dbIds && Date.now() - dbTs < 3000) return dbIds;
    dbTs = Date.now();
    dbIds = new Set();
    try {
      const raw = localStorage.getItem("anticensor_db_cache");
      const parsed = raw && JSON.parse(raw);
      const tracks = parsed && parsed.data && !Array.isArray(parsed.data) && parsed.data.tracks;
      if (tracks) for (const k of Object.keys(tracks)) for (const s of k.split(",")) dbIds.add(s.trim());
    } catch (e) { /* кэш может отсутствовать */ }
    return dbIds;
  }

  // id трека из React-пропсов или data-uri: на элементе, его предках или в строке
  function dig(o, depth) {
    if (!o || depth > 5 || typeof o !== "object") return null;
    for (const k of Object.keys(o)) {
      const v = o[k];
      if (typeof v === "string" && v.startsWith("spotify:track:")) return v.split(":")[2];
      if (v && typeof v === "object") {
        const r = dig(v, depth + 1);
        if (r) return r;
      }
    }
    return null;
  }

  // key защищает кэш от переиспользования одного и того же элемента строки React-ом
  function trackId(el, key) {
    const cached = idCache.get(el);
    if (cached && cached.k === key) return cached.id;
    let id = null;
    for (let e = el, d = 0; e && d < 6; e = e.parentElement, d++) {
      if (e.dataset && e.dataset.uri) {
        const m = /spotify:track:([A-Za-z0-9]{22})/.exec(e.dataset.uri);
        if (m) { id = m[1]; break; }
      }
      const rk = Object.keys(e).find((k) => k.startsWith("__reactProps"));
      if (rk) {
        const r = dig(e[rk], 0);
        if (r) { id = r; break; }
      }
    }
    idCache.set(el, { k: key, id });
    return id;
  }

  function hasReplacement(id, title, artists) {
    const manualRow = id && Array.isArray(window.__AC_SPOTIFY_MATCHES)
      ? window.__AC_SPOTIFY_MATCHES.find((match) => match.spotify_id === String(id)) : null;
    if (manualRow && manualRow.status === "Не совпадает") return false;
    if (id && dbReady().has(id)) return true;
    if (typeof window.__AC_LOOKUP === "function") return !!window.__AC_LOOKUP(id, title, artists);
    if (!indexReady()) return false;
    const t = norm(title);
    if (!t) return false;
    const hits = byName.get(t);
    if (!hits) return false;
    if (!artists.length) return true;
    return hits.some((r) => r.a.some((a) => artists.some((x) => x === norm(a))));
  }

  function style() {
    if (document.getElementById("ac-badge-style")) return;
    const s = document.createElement("style");
    s.id = "ac-badge-style";
    s.textContent = `
 body[data-ac-show-badge-outline="1"] ${ICON}.${BADGE}{outline:2px solid var(--ac-badge-outline-color,var(--ac-replacement-color,#e91429)) !important;outline-offset:1px;border-radius:2px}
 body[data-ac-show-fake-e="1"] .${FAKE}{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;min-width:14px;height:14px;padding:0 2px;border:1.5px solid var(--ac-fake-e-color,var(--ac-replacement-color,#e91429));border-radius:2px;background:transparent !important;color:var(--ac-fake-e-color,var(--ac-replacement-color,#e91429)) !important;box-shadow:none !important;font-size:9px;font-weight:700;line-height:1;margin-inline-start:0;margin-inline-end:4px;vertical-align:middle;flex:none;cursor:default;user-select:none}
 .ac-cens-np{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;height:14px;padding:0 3px;border:1.5px solid var(--ac-fake-e-color,var(--ac-replacement-color,#e91429));border-radius:2px;background:transparent !important;color:var(--ac-fake-e-color,var(--ac-replacement-color,#e91429)) !important;box-shadow:none !important;font-size:8px;font-weight:700;line-height:1;margin-inline-start:6px;vertical-align:middle;flex:none;cursor:default;user-select:none}
`;
    document.head.appendChild(s);
  }

  // штатные иконки Explicit в контейнере
  function explicitIcons(scope) {
    return [...scope.querySelectorAll(ICON)].filter((el) => {
      const label = (el.getAttribute("aria-label") || "").toLowerCase();
      if (label.includes("explicit")) return true;
      if (label) return false;
      return (el.textContent || "").trim().toUpperCase() === "E";
    });
  }

  function makeFake(id) {
    const badge = document.createElement("span");
    badge.className = BADGE + " " + FAKE;
    badge.textContent = "E";
    badge.title = "\u0415\u0441\u0442\u044c \u0432\u0435\u0440\u0441\u0438\u044f \u0431\u0435\u0437 \u0446\u0435\u043d\u0437\u0443\u0440\u044b";
    if (id) badge.dataset.acBid = id;
    return badge;
  }

  function mark(el) {
    if (!el || !el.isConnected) return;
    const row = el.closest(ROW) || el.closest("[role=\"row\"]");
    let titleEl = row ? row.querySelector(TITLE) : null;
    if (!titleEl) {
      titleEl = el.closest(TITLE) || (el.matches && el.matches(TITLE) ? el : null);
    }
    if (!titleEl) return;

    const scope = row || titleEl.closest(SUB) || titleEl.parentElement;
    if (!scope) return;

    const title = (titleEl.textContent || "").trim();
    const artists = [...scope.querySelectorAll(ARTIST)].map((a) => norm(a.textContent)).filter(Boolean);
    // Encore-строки (очередь, недавно прослушано): исполнитель часто текстом в details
    if (!artists.length) {
      const subEl = scope.querySelector(SUB);
      const clean = subEl && subEl.cloneNode(true);
      if (clean) clean.querySelectorAll("." + FAKE).forEach((badge) => badge.remove());
      const subText = ((clean && clean.textContent) || "").trim();
      const tail = subText.includes("\u2022") ? subText.split("\u2022").pop() : subText;
      for (const part of tail.split(",")) {
        const v = norm(part);
        if (v) artists.push(v);
      }
    }
    const link = row && row.querySelector("a[href*=\"/track/\"]");
    const key = (row && row.dataset.uri) || (link && link.getAttribute("href")) || title;
    const id = trackId(titleEl, key);
    const icons = [...scope.querySelectorAll(ICON)];
    const explicit = icons.filter((icon) => {
      const label = (icon.getAttribute("aria-label") || "").toLowerCase();
      if (label.includes("explicit")) return true;
      if (label) return false;
      return (icon.textContent || "").trim().toUpperCase() === "E";
    });
    const fake = scope.querySelector("." + FAKE);

    if (!hasReplacement(id, title, artists)) {
      for (const icon of icons) icon.classList.remove(BADGE);
      if (fake) fake.remove();
      return;
    }

    if (explicit.length) {
      for (const icon of explicit) icon.classList.add(BADGE);
      for (const icon of icons) if (!explicit.includes(icon)) icon.classList.remove(BADGE);
      if (fake) fake.remove();
      return;
    }

    for (const icon of icons) icon.classList.remove(BADGE);
    // «E» — в строке исполнителя, в тот же слот, где штатная Explicit
    const sub = scope.querySelector(SUB) || titleEl.closest(SUB);
    if (!sub) return;
    const al = sub.querySelector("a[href*=\"/artist/\"]");
    const host = al ? al.parentElement : sub;
    if (!host) return;
    const placed = fake && fake.parentElement === host && host.firstElementChild === fake;
    if (!placed) {
      if (fake) fake.remove();
      host.insertBefore(makeFake(id), host.firstChild);
    }
  }

  // «EXPLT» на странице играющего трека — только пока звучит замена
  function markNowPlaying() {
    const old = document.getElementById("ac-np-badge");
    const active = window.__AC_M && window.__AC_M().ses;
    const item = window.Spicetify && Spicetify.Player && Spicetify.Player.data && Spicetify.Player.data.item;
    const root = document.querySelector(".main-nowPlayingView-container") || document.querySelector(".main-nowPlayingView");
    const scope = root && root.querySelector(".main-trackInfo-name");
    if (!active || !item || !scope) { if (old) old.remove(); return; }
    const title = (item.name || "").trim();
    if (!title) { if (old) old.remove(); return; }
    const id = (item.uri || "").split(":")[2] || null;
    const artists = (item.artists || []).map((a) => norm(a && a.name)).filter(Boolean);
    if (!hasReplacement(id, title, artists)) { if (old) old.remove(); return; }

    let titleEl = null;
    for (const e of scope.querySelectorAll("span, h1, a, p, div[data-encore-id=\"text\"]")) {
      if (e.children.length === 0 && (e.textContent || "").trim() === title) { titleEl = e; break; }
    }
    if (!titleEl) { if (old) old.remove(); return; }
    if (old && old.parentElement === titleEl.parentElement && old.previousElementSibling === titleEl) return;
    if (old) old.remove();
    const badge = document.createElement("span");
    badge.id = "ac-np-badge";
    badge.className = "ac-cens-np";
    badge.textContent = "EXPLT";
    badge.title = "\u0415\u0441\u0442\u044c \u0432\u0435\u0440\u0441\u0438\u044f \u0431\u0435\u0437 \u0446\u0435\u043d\u0437\u0443\u0440\u044b";
    titleEl.insertAdjacentElement("afterend", badge);
  }

  function scan(root) {
    style();
    const scope = root && root.querySelectorAll ? root : document;
    if (root && root.matches && root.matches(TITLE)) mark(root);
    for (const t of scope.querySelectorAll(TITLE)) mark(t);
    for (const a of scope.querySelectorAll("a[href*=\"/track/\"]")) {
      const box = a.closest(ROW) || a.closest("[role=\"row\"]");
      if (!box || !box.querySelector(TITLE)) mark(a);
    }
    markNowPlaying();
  }

  function schedule(nodes) {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      if (!nodes.length) return scan(document);
      const list = nodes.splice(0, nodes.length);
      for (const n of list) {
        if (!n.isConnected) continue;
        if (n.nodeType !== 1) continue;
        if (n.matches && n.matches(TITLE)) mark(n);
        else if (n.closest && n.closest(ROW)) mark(n);
        scan(n);
      }
    }, 200);
  }

  function start() {
    style();
    scan(document);
    window.addEventListener("anticensor:index-changed", () => scan(document));
      const queue = new Set();
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") {
          const p = r.target.parentElement;
          if (p && p.closest && p.closest(TITLE)) queue.add(p);
          continue;
        }
        if (r.type === "attributes") {
          if (r.target && r.target.nodeType === 1) queue.add(r.target);
          continue;
        }
        for (const n of r.addedNodes) if (n.nodeType === 1) queue.add(n);
        // React мог убрать наш значок при перерисовке — возвращаем его сразу, без мигания
        let lostFake = false;
        for (const n of r.removedNodes) {
          if (n.nodeType !== 1) continue;
          if ((n.classList && n.classList.contains(FAKE)) || (n.querySelector && n.querySelector("." + FAKE))) {
            lostFake = true;
            break;
          }
        }
        if (lostFake && r.target && r.target.nodeType === 1) mark(r.target);
        // React мог убрать/пересоздать иконку — перепроверяем строку
        else if (r.removedNodes.length && r.target && r.target.nodeType === 1) queue.add(r.target);
      }
      if (queue.size) schedule([...queue]);
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "aria-label"]
    });

    setTimeout(() => scan(document), 1000);
    setTimeout(() => scan(document), 4000);
    setInterval(markNowPlaying, 1500);
    // индекс и база подгружаются позже — пересканируем, когда появятся
    let tries = 0;
    const poll = setInterval(() => {
      tries++;
      if (indexReady() || tries > 100) { clearInterval(poll); scan(document); }
    }, 200);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
