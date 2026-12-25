// AntiCensor Badges — красная метка у треков, для которых есть замена.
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

  let indexedList = null;
  const files = new Set();
  const checks = new Map();
  const pending = new Set();
  let activeChecks = 0;
  let repaint = false;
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
    if (indexedList !== list) {
      indexedList = list;
      files.clear();
      checks.clear();
      pending.clear();
      for (const row of list) {
        const u = row.u;
        if (typeof u === "string" && /^https:\/\/raw\.githubusercontent\.com\/[^/]+\/[^/]+\/[^?#]+\/tracks\/\d+$/.test(u)) files.add(u);
      }
    }
    return true;
  }

  // Limit concurrent probes. Only explicit absence changes the catalogue verdict.
  function pump() {
    while (activeChecks < 3 && pending.size) {
      const url = pending.values().next().value;
      pending.delete(url);
      const entry = checks.get(url);
      activeChecks++;
      probe(url, entry).finally(() => { activeChecks--; pump(); });
    }
  }

  async function probe(url, entry) {
    try {
      const response = await fetch(url, {
        method: "HEAD", credentials: "omit", referrerPolicy: "no-referrer",
        redirect: "error", signal: AbortSignal.timeout(5000)
      });
      if (checks.get(url) !== entry) return;
      const missing = response.status === 404 || response.status === 410;
      if (!missing && response.status !== 200) return;
      if (missing !== entry.missing) {
        entry.missing = missing;
        // Re-resolve current rows instead of modifying a recycled React node.
        if (!repaint) {
          repaint = true;
          setTimeout(() => { repaint = false; scan(document); }, 100);
        }
      }
    } catch (_) {
      // Offline, timeout or denied access cannot establish absence.
    } finally {
      entry.until = Date.now() + (entry.missing ? 5 : 30) * 60000;
    }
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

  function trackId(el, row) {
    const uri = row?.dataset?.uri || el.dataset?.uri;
    if (uri) return /^spotify:track:([A-Za-z0-9]{22})$/.exec(uri)?.[1] || null;
    const link = row?.querySelector('a[href*="/track/"]') || el.closest('a[href*="/track/"]');
    const href = link?.getAttribute?.("href");
    const id = href && /\/track\/([A-Za-z0-9]{22})(?:[/?#]|$)/.exec(href)?.[1];
    if (id) return id;
    for (let e = el, d = 0; e && d < 6; e = e.parentElement, d++) {
      const rk = Object.keys(e).find(k => k.startsWith("__reactProps"));
      const found = rk && dig(e[rk], 0);
      if (found) return found;
      if (e === row) break;
    }
    return null;
  }

  function hasReplacement(id, title, artists) {
    if (!indexReady() || typeof window.__AC_LOOKUP !== "function") return false;
    const url = window.__AC_LOOKUP(id, title, artists);
    if (!files.has(url)) return false;
    let entry = checks.get(url);
    if (!entry || Date.now() >= entry.until) {
      entry = {missing: !!entry?.missing, until: Infinity};
      checks.set(url, entry);
      pending.add(url);
      pump();
    }
    return !entry.missing;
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
  function explicitIcons(icons) {
    return icons.filter((el) => {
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
    if (!titleEl) {
      if (row) {
        row.querySelector("." + FAKE)?.remove();
        for (const icon of row.querySelectorAll(ICON + "." + BADGE)) icon.classList.remove(BADGE);
      }
      return;
    }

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
    const id = trackId(titleEl, row);
    const icons = [...scope.querySelectorAll(ICON)];
    const matched = hasReplacement(id, title, artists);
    const explicit = matched ? explicitIcons(icons) : [];
    const fake = scope.querySelector("." + FAKE);
    for (const icon of icons) {
      const highlight = explicit.includes(icon);
      if (icon.classList.contains(BADGE) !== highlight) {
        if (highlight) icon.classList.add(BADGE);
        else icon.classList.remove(BADGE);
      }
    }
    if (!matched || explicit.length) {
      if (fake) fake.remove();
      return;
    }

    // «E» — в строке исполнителя, в тот же слот, где штатная Explicit
    const sub = scope.querySelector(SUB) || titleEl.closest(SUB);
    if (!sub) return;
    const al = sub.querySelector("a[href*=\"/artist/\"]");
    const host = al ? al.parentElement : sub;
    if (!host) return;
    const placed = fake && fake.parentElement === host && host.firstElementChild === fake;
    if (placed) {
      if (id) fake.dataset.acBid = id;
      else delete fake.dataset.acBid;
    } else {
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

  function schedule(queue) {
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      const list = Array.from(queue);
      queue.clear();
      for (const n of list) {
        if (!n.isConnected) continue;
        if (n.nodeType !== 1) continue;
        if (!n.matches(TITLE) && n.closest && n.closest(ROW)) mark(n);
        scan(n);
      }
    }, 200);
  }

  function start() {
    style();
    scan(document);
    window.addEventListener("anticensor:index-changed", () => scan(document));
    window.addEventListener("anticensor:decisions-changed", () => scan(document));
    const queue = new Set();
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === "characterData") {
          const p = r.target.parentElement;
          if (p?.closest?.(TITLE) || p?.closest?.(SUB)) queue.add(p);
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
      if (queue.size) schedule(queue);
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "aria-label", "data-uri", "href"]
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
