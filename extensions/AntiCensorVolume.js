// AntiCensor Volume — второй ползунок под основным, пока играет заменённый трек.
// Основной звук глушится через mute (громкость не теряется), ползунок задаёт громкость замены.
// Кнопка слева возвращает звук оригинала, не выключая аддон.
(function () {
  "use strict";

  // сигнал AntiCensor: громкостью управляет этот аддон, обнулять её не нужно
  // один экземпляр: Marketplace и ручная установка могут загрузить файл дважды
  if (window.__AC_VOL) return;
  window.__AC_VOL = 1;

  const SEL = "audio[src*=\"raw.githubusercontent\"]";
  let box = null;
  let range = null;
  let btn = null;
  let current = null;
  let stale = null;
  let restoreTimers = [];
  let lastDrag = 0;
  let base = parseFloat(localStorage.getItem("ac_vol_base") || "");
  if (!(base > 0)) base = 0;
  let level = null;
  let mutedByUs = false;
  let wasMuted = false;
  let userUnmute = false;
  let lastHideAt = 0;

  // ядро владеет шкалой и mute — полностью отпускаем управление
  function standDown() {
    restoreTimers.forEach(clearTimeout);
    restoreTimers = [];
    current = null;
    stale = null;
    level = null;
    userUnmute = false;
    mutedByUs = false;
    if (box) { box.remove(); box = null; }
  }

  const bar = () => document.querySelector("[data-testid=\"volume-bar\"]");
  const P = () => Spicetify.Player;
  const isMuted = () => { try { return !!P().getMute(); } catch (e) { return false; } };

  function remember(v) {
    if (!(v > 0) || Math.abs(v - base) < 0.01) return;
    base = v;
    localStorage.setItem("ac_vol_base", String(v));
  }

  function paint(el, v) {
    el.style.background = `linear-gradient(to right,#fff 0%,#fff ${v * 100}%,rgba(255,255,255,.3) ${v * 100}%,rgba(255,255,255,.3) 100%)`;
  }

  function setLevel(v) {
    level = v;
    if (range) { range.value = String(v); paint(range, v); }
    if (current && current.isConnected) current.volume = v;
  }

  function icon() {
    const m = isMuted();
    if (btn) {
      btn.title = m ? "\u0412\u0435\u0440\u043d\u0443\u0442\u044c \u0437\u0432\u0443\u043a \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b\u0430" : "\u0417\u0430\u0433\u043b\u0443\u0448\u0438\u0442\u044c \u043e\u0440\u0438\u0433\u0438\u043d\u0430\u043b";
      btn.style.opacity = m ? "0.55" : "1";
      btn.dataset.muted = m ? "1" : "0";
    }
    if (box) box.dataset.muted = m ? "1" : "0";
  }

  // обычную громкость запоминаем; держим mute, пока пользователь сам не вернул звук
  setInterval(() => {
    if (window.__AC_UI) { if (current || box) standDown(); return; }
    if (!current) {
      const v = P().getVolume();
      if (v > 0.001) remember(v);
      return;
    }
    if (!userUnmute && Date.now() - muteAppliedAt > 300 && !isMuted()) setMute(true);
    icon();
  }, 700);
  let muteAppliedAt = 0;

  function setMute(v) {
    if (isMuted() === v) return;
    // Spicetify.Player.setMute в этом клиенте не срабатывает — жмём штатную кнопку
    const b = document.querySelector('[data-testid="volume-bar-toggle-mute-button"]');
    if (!b) return;
    b.click();
    muteAppliedAt = Date.now();
    icon();
  }

  document.addEventListener("input", (e) => {
    const t = e.target;
    if (!t || !t.matches) return;
    if (t.matches('[data-testid="volume-bar"] input[type="range"]')) {
      remember(parseFloat(t.value));
      if (current) {
        lastDrag = Date.now();
        userUnmute = true; // тронул основной ползунок — верни звук оригинала
        icon();
      }
    }
  }, true);

  document.addEventListener("click", (e) => {
    const b = e.target && e.target.closest && e.target.closest('[data-testid="volume-bar-toggle-mute-button"]');
    if (!b || !current) return;
    userUnmute = isMuted(); // сейчас замьючено — значит клик вернёт звук
    muteAppliedAt = Date.now();
    icon();
    setTimeout(() => { userUnmute = !isMuted(); icon(); }, 250);
  }, true);

  function ensure() {
    if (box && box.isConnected && bar() && bar().contains(box)) return true;
    const host = bar();
    if (!host) return false;

    if (!document.getElementById("ac-vol-style")) {
      const st = document.createElement("style");
      st.id = "ac-vol-style";
      st.textContent = `
#ac-vol{position:absolute;left:32px;right:0;bottom:-12px;display:none;align-items:center;gap:4px;height:9px}
#ac-vol button{-webkit-appearance:none;appearance:none;border:0;background:none;padding:0;margin:0;width:9px;height:9px;cursor:pointer;opacity:.55;flex:none;color:#fff}
#ac-vol button svg{display:block;width:9px;height:9px;fill:currentColor}
#ac-vol input[type=range]{-webkit-appearance:none;appearance:none;flex:1;height:4px;border-radius:2px;outline:none;cursor:pointer;margin:0}
#ac-vol input[type=range]::-webkit-slider-thumb{-webkit-appearance:none;appearance:none;width:11px;height:11px;border-radius:50%;background:#fff;cursor:pointer;opacity:0;transition:opacity .1s}
#ac-vol:hover input[type=range]::-webkit-slider-thumb{opacity:1}
`;
      document.head.appendChild(st);
    }

    host.style.position = "relative";
    box = document.createElement("div");
    box.id = "ac-vol";
    box.title = "\u0413\u0440\u043e\u043c\u043a\u043e\u0441\u0442\u044c \u0437\u0430\u043c\u0435\u043d\u0451\u043d\u043d\u043e\u0433\u043e \u0442\u0440\u0435\u043a\u0430";
    btn = document.createElement("button");
    btn.type = "button";
    btn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M8.2 2.2 4.7 5H2.5v6h2.2l3.5 2.8V2.2z"/><path d="M10.6 5.2a4 4 0 0 1 0 5.6l-.9-.9a2.8 2.8 0 0 0 0-3.8l.9-.9z"/></svg>';
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      userUnmute = !userUnmute;
      setMute(!userUnmute);
    });
    range = document.createElement("input");
    range.type = "range";
    range.min = "0";
    range.max = "1";
    range.step = "0.01";
    range.value = "1";
    paint(range, 1);
    range.addEventListener("input", () => {
      lastDrag = Date.now();
      setLevel(parseFloat(range.value));
    });
    box.appendChild(btn);
    box.appendChild(range);
    host.appendChild(box);
    icon();
    return true;
  }

  function show(audio) {
    if (window.__AC_UI) { standDown(); return; }
    restoreTimers.forEach(clearTimeout);
    restoreTimers = [];
    if (!ensure()) return;
    current = audio;
    stale = null;
    userUnmute = false;
    // при быстрой смене трека не перечитываем mute (рестор ещё в пути) — держим прежнее состояние
    if (Date.now() - lastHideAt > 1500) wasMuted = isMuted();
    // вышли из прошлой сессии с нулём и без запомненной громкости — поднимаем до слышимой
    if (!(base > 0) && !(P().getVolume() > 0)) {
      P().setVolume(0.5);
      remember(0.5);
    }
    if (level === null) level = audio.volume > 0 ? audio.volume : (base > 0 ? base : 1);
    setLevel(level);
    box.style.display = "flex";
    wasMuted = isMuted();
    mutedByUs = !wasMuted;
    setMute(true);
    icon();
  }

  function hide() {
    const had = !!current;
    current = null;
    level = null;
    if (box) box.style.display = "none";
    if (!had) return;
    const restore = () => {
      if (window.__AC_UI) return;
      if (current) return;
      setMute(wasMuted);
      // при wasMuted громкость не трогаем: getVolume() под mute врёт нулём и setVolume снимает mute
      if (!wasMuted && base > 0 && Math.abs(P().getVolume() - base) > 0.01) P().setVolume(base);
      icon();
    };
    restoreTimers.forEach(clearTimeout);
    restoreTimers = [setTimeout(restore, 120), setTimeout(restore, 700)];
    restore();
  }

  function sync() {
    if (window.__AC_UI) { standDown(); return; }
    const all = [...document.querySelectorAll(SEL)].filter((a) => a.isConnected);
    const audio = all.filter((a) => a !== stale).pop();
    if (audio) {
      if (audio !== current) show(audio);
      else if (!box || !box.isConnected || box.style.display !== "flex") show(audio);
      else if (Date.now() - lastDrag > 400 && audio.volume > 0 && Math.abs(audio.volume - level) > 0.01) {
        setLevel(audio.volume); // AntiCensor выставил замене текущую громкость
      }
    } else if (current || (box && box.style.display === "flex")) {
      hide();
    }
    if (box) icon();
  }

  try {
    P().addEventListener("songchange", () => {
      if (current) stale = current;
      hide();
      setTimeout(sync, 300);
      setTimeout(sync, 1000);
    });
  } catch (e) { /* ignore */ }

  new MutationObserver(sync).observe(document.body, { childList: true, subtree: true });
  setInterval(sync, 1500);
  sync();
})();
