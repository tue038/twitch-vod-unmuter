/*
 * Content script: desenha na barra de progresso do player quais trechos mutados
 * foram recuperados, quais continuam mutados e quais ainda estão sendo verificados.
 */
(() => {
  'use strict';
  if (window.__tvuLoaded) return;
  window.__tvuLoaded = true;

  const { toRanges } = globalThis.VodPlaylist;

  let state = null;
  let highlight = true;
  let overlay = null;
  let lastKey = '';
  let lastHref = location.href;

  function pageVodId() {
    const m = location.pathname.match(/\/videos?\/(\d+)/);
    if (m) return m[1];
    const v = new URLSearchParams(location.search).get('video');
    return v ? v.replace(/^v/, '') : null;
  }

  function playerRoot() {
    return document.querySelector('[data-a-target="video-player"]') || document;
  }

  /** Acha o "trilho" da barra de progresso. floating = não achamos o trilho exato. */
  function findTrack() {
    const root = playerRoot();
    const track = root.querySelector('.seekbar-bar') || document.querySelector('.seekbar-bar');
    if (track) return { host: track, floating: false };

    let area = root.querySelector('[data-a-target="player-seekbar"]')
      || document.querySelector('[data-a-target="player-seekbar"]');
    if (!area) return null;
    if (area instanceof HTMLInputElement) area = area.parentElement;
    return area ? { host: area, floating: true } : null;
  }

  function timelineDuration() {
    const total = state.totalDuration;
    const video = playerRoot().querySelector('video') || document.querySelector('video');
    const d = video ? video.duration : NaN;
    if (Number.isFinite(d) && d > 0 && (!total || Math.abs(d - total) / total < 0.1)) return d;
    return total;
  }

  function removeOverlay() {
    if (overlay && overlay.parentNode) overlay.remove();
    lastKey = '';
  }

  function render() {
    const vod = pageVodId();
    const visible = highlight && state && state.segments && state.segments.length && vod
      && (!state.vodId || state.vodId === vod);
    const target = visible ? findTrack() : null;
    if (!target) { removeOverlay(); return; }

    const duration = timelineDuration();
    if (!(duration > 0)) { removeOverlay(); return; }

    if (getComputedStyle(target.host).position === 'static') target.host.style.position = 'relative';
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.className = 'tvu-overlay';
      overlay.setAttribute('aria-hidden', 'true');
    }
    overlay.classList.toggle('tvu-floating', target.floating);
    if (overlay.parentNode !== target.host) {
      target.host.appendChild(overlay);
      lastKey = '';
    }

    const key = `${state.updatedAt}:${duration.toFixed(1)}`;
    if (key === lastKey) return;
    lastKey = key;

    const frag = document.createDocumentFragment();
    for (const r of toRanges(state.segments)) {
      const left = Math.min(100, Math.max(0, (r.start / duration) * 100));
      const width = Math.min(100 - left, Math.max(0.15, ((r.end - r.start) / duration) * 100));
      const el = document.createElement('div');
      el.className = `tvu-seg tvu-${r.status}`;
      el.style.left = `${left}%`;
      el.style.width = `${width}%`;
      frag.appendChild(el);
    }
    overlay.replaceChildren(frag);
  }

  function refresh() {
    browser.runtime.sendMessage({ type: 'tvu:getState' }).then(
      (s) => { state = s; render(); },
      () => {}
    );
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'tvu:state') {
      state = msg.state;
      render();
    }
  });

  browser.storage.local.get({ highlight: true }).then((s) => { highlight = s.highlight; render(); });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.highlight) {
      highlight = changes.highlight.newValue;
      render();
    }
  });

  // O player da Twitch recria a barra com frequência e o site troca de página sem recarregar:
  // uma checagem leve por segundo cobre os dois casos.
  setInterval(() => {
    if (document.hidden) return;
    if (location.href !== lastHref) {
      lastHref = location.href;
      removeOverlay();
      refresh();
      return;
    }
    render();
  }, 1000);

  refresh();
})();
