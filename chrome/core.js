/*
 * Núcleo da versão Chrome: troca os trechos mutados da playlist do VOD.
 *
 * No Chrome (Manifest V3) não existe webRequest.filterResponseData, então em vez de
 * interceptar a resposta na rede, este código substitui o `fetch` do lugar onde o player
 * da Twitch baixa a playlist (o Web Worker do player e a própria página). Não usa
 * nenhuma API de extensão: roda no worker, na página e nos testes em Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../src/playlist.js'));
  else root.TvuCore = factory(root.VodPlaylist);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (VodPlaylist) {
  'use strict';

  const { parsePlaylist, unmutedCandidates } = VodPlaylist;

  const DEFAULTS = {
    maxParallel: 12,            // verificações simultâneas no CDN
    probeTimeoutMs: 10_000,     // tempo máximo de cada verificação
    releaseDeadlineMs: 15_000,  // 1ª carga: tempo máximo segurando a playlist
    refreshDeadlineMs: 2_000,   // recargas da mesma playlist: responde rápido
    cacheHitMs: 10 * 60_000,
    cacheMissMs: 2 * 60_000,
    publishThrottleMs: 400,
  };

  const CDN_HOST = /(^|\.)(cloudfront\.net|twitch\.tv|ttvnw\.net)$/i;
  const LOST_STATUS = [403, 404, 410];

  function requestUrl(input) {
    if (typeof input === 'string') return input;
    if (input && typeof input.href === 'string') return input.href; // URL
    if (input && typeof input.url === 'string') return input.url;   // Request
    return String(input);
  }

  function requestMethod(input, init) {
    const m = (init && init.method) || (input && typeof input === 'object' && input.method) || 'GET';
    return String(m).toUpperCase();
  }

  function stripQuery(url) {
    const i = url.indexOf('?');
    return i < 0 ? url : url.slice(0, i);
  }

  /** 'usher' (playlist mestre), 'playlist' (playlist de VOD), 'segment' ou null. */
  function classify(url) {
    let u;
    try { u = new URL(url); } catch { return null; }
    if (!/^https?:$/.test(u.protocol) || !CDN_HOST.test(u.hostname)) return null;
    const path = u.pathname;
    if (u.hostname === 'usher.ttvnw.net') return path.endsWith('.m3u8') ? 'usher' : null;
    if (path.endsWith('.m3u8')) return /^video-(weaver|edge)/.test(u.hostname) ? null : 'playlist';
    if (/\.(ts|mp4)$/.test(path)) return 'segment';
    return null;
  }

  function isAbort(err, input, init) {
    if (err && err.name === 'AbortError') return true;
    const signal = (init && init.signal) || (input && typeof input === 'object' && input.signal);
    return Boolean(signal && signal.aborted);
  }

  /**
   * @param {object} options
   * @param {Function} options.fetch   fetch original (sem o gancho).
   * @param {Function} [options.report] recebe o resumo do estado a cada mudança.
   * @param {boolean} [options.enabled]
   */
  function createUnmuter(options) {
    const opt = { ...DEFAULTS, ...options };
    const realFetch = opt.fetch;
    const report = typeof opt.report === 'function' ? opt.report : () => {};
    const log = opt.log || (() => {});
    const enabled = opt.enabled !== false;

    let vodId = null;
    let current = null;                  // estado da última playlist analisada
    let publishTimer = null;
    const playlistResults = new Map();   // playlist (sem query) -> Map(uri mutada -> nome achado | null)
    const replaced = new Map();          // URL recuperada (sem query) -> como voltar para o mutado
    const lostUrls = new Set();          // recuperados que a Twitch apagou depois
    const probeCache = new Map();        // url -> { ok, at } | { pending }

    /* ------------------------------------------------------------ fetch */

    function hookedFetch(input, init) {
      const url = requestUrl(input);
      const kind = enabled && requestMethod(input, init) === 'GET' ? classify(url) : null;
      if (kind === 'usher') {
        const m = new URL(url).pathname.match(/\/vod\/(?:v\d+\/)?(\d+)\.m3u8$/);
        if (m) vodId = m[1];
        else if (url.includes('/api/channel/hls/')) vodId = null;
        return realFetch(input, init);
      }
      if (kind === 'playlist') return handlePlaylist(input, init, url);
      if (kind === 'segment' && replaced.has(stripQuery(url))) return handleSegment(input, init, url);
      return realFetch(input, init);
    }

    /** Refaz o pedido para outra URL mantendo as opções (sinal de cancelamento, cabeçalhos). */
    function refetch(input, init, url) {
      if (input && typeof input === 'object' && typeof input.url === 'string') {
        return realFetch(new Request(url, input), init);
      }
      return realFetch(url, init);
    }

    async function handlePlaylist(input, init, url) {
      const resp = await realFetch(input, init);
      let out = null;
      try {
        if (!resp.ok) return resp;
        const text = await resp.clone().text();
        out = await processPlaylist(url, text);
      } catch (err) {
        log('falha ao processar playlist', err);
        return resp;
      }
      if (out == null) return resp;

      const headers = new Headers(resp.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      const rewritten = new Response(out, { status: resp.status, statusText: resp.statusText, headers });
      try { Object.defineProperty(rewritten, 'url', { value: resp.url || url }); } catch { /* ok */ }
      return rewritten;
    }

    // Se um trecho recuperado deixar de existir durante a reprodução (a Twitch apaga a qualquer
    // momento), o player recebe a versão mutada em vez de um erro e não trava com o "Erro #2000".
    async function handleSegment(input, init, url) {
      const key = stripQuery(url);
      const info = replaced.get(key);
      if (lostUrls.has(key)) return refetch(input, init, info.mutedUrl);

      let resp;
      try {
        resp = await realFetch(input, init);
      } catch (err) {
        if (isAbort(err, input, init)) throw err; // player cancelou (ex.: ao pular o vídeo)
        info.errors++;
        if (info.errors >= 2) markLost(info, key);
        return refetch(input, init, info.mutedUrl);
      }
      if (resp.status < 400) return resp;
      if (LOST_STATUS.includes(resp.status)) markLost(info, key);
      return refetch(input, init, info.mutedUrl);
    }

    function markLost(info, key) {
      if (lostUrls.has(key)) return;
      lostUrls.add(key);
      for (const url of probeCache.keys()) if (stripQuery(url) === key) probeCache.delete(url);
      const known = playlistResults.get(info.playlistKey);
      if (known) known.set(info.uri, null);
      const entry = info.state.segments[info.index];
      if (entry) entry.status = 'muted';
      log('trecho removido pela Twitch, voltando para a versão mutada:', key);
      publish(info.state, false);
    }

    /* --------------------------------------------------------- playlist */

    async function processPlaylist(url, text) {
      if (!text.trimStart().startsWith('#EXTM3U')) return null;
      const parsed = parsePlaylist(text);
      if (!parsed.isMediaPlaylist) return null;

      const muted = parsed.segments.filter((s) => s.muted);
      const state = {
        vodId,
        totalDuration: parsed.totalDuration,
        segmentCount: parsed.segments.length,
        segments: muted.map((s) => ({ start: s.start, duration: s.duration, status: 'checking' })),
        released: false,
        done: muted.length === 0,
        updatedAt: Date.now(),
      };
      current = state;
      publish(state, true);
      if (!muted.length) return null;

      // O player recarrega a playlist de VODs recentes de tempos em tempos: ela precisa
      // voltar rápido e sempre igual.
      const key = stripQuery(url);
      let known = playlistResults.get(key);
      const firstLoad = !known;
      if (!known) {
        known = new Map();
        playlistResults.set(key, known);
        while (playlistResults.size > 30) playlistResults.delete(playlistResults.keys().next().value);
      }

      const replacements = new Map();
      let released = false;

      const apply = (seg, i, found) => {
        const entry = state.segments[i];
        let absolute = found ? new URL(found, url).href : null;
        if (absolute && lostUrls.has(stripQuery(absolute))) absolute = null; // sumiu durante a reprodução
        if (absolute && !released) {
          replacements.set(seg.lineIndex, absolute);
          entry.status = 'unmuted';
          replaced.set(stripQuery(absolute), {
            mutedUrl: new URL(seg.uri, url).href,
            playlistKey: key, uri: seg.uri, state, index: i, errors: 0,
          });
        } else if (absolute) {
          entry.status = 'available'; // achado depois que a playlist já foi entregue
        } else {
          entry.status = 'muted';
        }
      };

      const jobs = muted.map((seg, i) => {
        if (known.has(seg.uri)) {
          apply(seg, i, known.get(seg.uri));
          return Promise.resolve();
        }
        return findUnmuted(url, seg.uri).then((found) => {
          known.set(seg.uri, found);
          apply(seg, i, found);
          publish(state, false);
        });
      });

      const all = Promise.allSettled(jobs).then(() => {
        state.done = true;
        publish(state, true);
      });

      let timer;
      const deadline = new Promise((resolve) => {
        timer = setTimeout(resolve, firstLoad ? opt.releaseDeadlineMs : opt.refreshDeadlineMs);
      });
      await Promise.race([all, deadline]);
      clearTimeout(timer);
      released = true;
      state.released = true;
      publish(state, true);

      if (!replacements.size) return null;
      return rewriteAbsolute(parsed, url, replacements);
    }

    /**
     * Uma Response criada pela extensão pode não ter URL de base para o player resolver
     * caminhos relativos, então todos os endereços da playlist saem absolutos.
     */
    function rewriteAbsolute(parsed, base, replacements) {
      const out = parsed.lines.slice();
      for (const s of parsed.segments) {
        out[s.lineIndex] = replacements.get(s.lineIndex) || new URL(s.uri, base).href;
      }
      for (let i = 0; i < out.length; i++) {
        const line = out[i];
        if (line.startsWith('#') && line.includes('URI="')) {
          out[i] = line.replace(/URI="([^"]*)"/g, (m, uri) => {
            try { return `URI="${new URL(uri, base).href}"`; } catch { return m; }
          });
        }
      }
      return out.join('\n');
    }

    /** Devolve o nome relativo da versão sem mute que existe no servidor, ou null. */
    async function findUnmuted(playlistUrl, uri) {
      for (const candidate of unmutedCandidates(uri)) {
        let absolute;
        try { absolute = new URL(candidate, playlistUrl).href; } catch { continue; }
        if (await probe(absolute)) return candidate;
      }
      return null;
    }

    /* ---------------------------------------------------------- probing */

    function probe(url) {
      const cached = probeCache.get(url);
      if (cached) {
        if (cached.pending) return cached.pending;
        if (Date.now() - cached.at < (cached.ok ? opt.cacheHitMs : opt.cacheMissMs)) return Promise.resolve(cached.ok);
      }
      const pending = limit(() => probeOnce(url)).then(
        (ok) => { probeCache.set(url, { ok, at: Date.now() }); return ok; },
        () => { probeCache.delete(url); return false; } // erro de rede: não guarda no cache
      );
      probeCache.set(url, { pending });
      return pending;
    }

    async function probeOnce(url) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), opt.probeTimeoutMs);
      const base = { cache: 'no-store', credentials: 'omit', signal: ctrl.signal };
      try {
        let res = null;
        try {
          res = await realFetch(url, { ...base, method: 'HEAD' });
        } catch (err) {
          if (ctrl.signal.aborted) throw err;
        }
        if (!res || res.status === 405 || res.status === 501) {
          res = await realFetch(url, { ...base, method: 'GET', headers: { Range: 'bytes=0-0' } });
          if (res.body) res.body.cancel().catch(() => {});
        }
        return res.ok;
      } finally {
        clearTimeout(timer);
      }
    }

    let active = 0;
    const queue = [];

    function limit(task) {
      return new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        pump();
      });
    }

    function pump() {
      while (active < opt.maxParallel && queue.length) {
        const { task, resolve, reject } = queue.shift();
        active++;
        Promise.resolve()
          .then(task)
          .then(resolve, reject)
          .finally(() => { active--; pump(); });
      }
    }

    /* -------------------------------------------------------- reporting */

    function snapshot(state) {
      const counts = { total: state.segments.length, unmuted: 0, available: 0, muted: 0, checking: 0 };
      const secs = { unmuted: 0, available: 0, muted: 0, checking: 0 };
      for (const s of state.segments) {
        counts[s.status]++;
        secs[s.status] += s.duration;
      }
      return {
        vodId: state.vodId,
        totalDuration: state.totalDuration,
        segmentCount: state.segmentCount,
        segments: state.segments.map((s) => ({ ...s })),
        released: state.released,
        done: state.done,
        updatedAt: state.updatedAt,
        counts,
        secs,
      };
    }

    function publish(state, immediate) {
      if (state !== current) return;
      state.updatedAt = Date.now();
      if (!immediate) {
        if (publishTimer) return;
        publishTimer = setTimeout(() => {
          publishTimer = null;
          publish(state, true);
        }, opt.publishThrottleMs);
        return;
      }
      clearTimeout(publishTimer);
      publishTimer = null;
      try { report(snapshot(state)); } catch (err) { log('falha ao reportar estado', err); }
    }

    return {
      fetch: hookedFetch,
      getState: () => (current ? snapshot(current) : null),
    };
  }

  return { createUnmuter, classify };
});
