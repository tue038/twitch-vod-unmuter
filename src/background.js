/*
 * Página de fundo: intercepta as playlists dos VODs, procura versões sem mute dos
 * segmentos "-muted" e reescreve a playlist antes de ela chegar ao player da Twitch.
 */
'use strict';

const { parsePlaylist, unmutedCandidates, rewritePlaylist } = globalThis.VodPlaylist;

// Playlists de VOD saem do CDN da Twitch (CloudFront / vod-*.twitch.tv) e o mestre sai do usher.
const PLAYLIST_URLS = [
  '*://*.cloudfront.net/*.m3u8*',
  '*://*.twitch.tv/*.m3u8*',
  '*://*.ttvnw.net/*.m3u8*',
];

// Segmentos de vídeo, para a rede de segurança quando um trecho recuperado some.
const SEGMENT_URLS = [
  '*://*.cloudfront.net/*.ts*',
  '*://*.cloudfront.net/*.mp4*',
  '*://*.twitch.tv/*.ts*',
  '*://*.twitch.tv/*.mp4*',
  '*://*.ttvnw.net/*.ts*',
  '*://*.ttvnw.net/*.mp4*',
];

const MAX_PARALLEL = 12;              // verificações simultâneas no CDN
const PROBE_TIMEOUT_MS = 10_000;      // tempo máximo de cada verificação
const RELEASE_DEADLINE_MS = 15_000;   // 1ª carga: tempo máximo segurando a playlist
const REFRESH_DEADLINE_MS = 2_000;    // recargas da mesma playlist: responde rápido
const CACHE_HIT_MS = 10 * 60_000;
const CACHE_MISS_MS = 2 * 60_000;
const PUBLISH_THROTTLE_MS = 400;

/* ------------------------------------------------------------------ settings */

let settings = { enabled: true, highlight: true };
browser.storage.local.get(settings).then((s) => { settings = { ...settings, ...s }; });
browser.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  for (const [key, change] of Object.entries(changes)) settings[key] = change.newValue;
});

/* ------------------------------------------------------------ tab bookkeeping */

const tabVod = new Map();   // tabId -> id do VOD visto no último pedido ao usher
const tabState = new Map(); // tabId -> estado da última playlist analisada
const publishTimers = new Map();
const playlistResults = new Map(); // playlist (sem query) -> Map(uri mutada -> nome achado | null)
const replaced = new Map();        // URL do trecho recuperado -> como voltar para o mutado
const lostUrls = new Set();        // trechos recuperados que a Twitch apagou depois

function vodIdFromUsher(url) {
  const m = url.pathname.match(/\/vod\/(?:v\d+\/)?(\d+)\.m3u8$/);
  return m ? m[1] : null;
}

function vodIdFromPage(href) {
  try {
    const url = new URL(href);
    if (!/(^|\.)twitch\.tv$/.test(url.hostname)) return null;
    const m = url.pathname.match(/\/videos?\/(\d+)/);
    if (m) return m[1];
    const v = url.searchParams.get('video');
    return v ? v.replace(/^v/, '') : null;
  } catch {
    return null;
  }
}

function clearTab(tabId) {
  tabState.delete(tabId);
  tabVod.delete(tabId);
  clearTimeout(publishTimers.get(tabId));
  publishTimers.delete(tabId);
  updateBadge(tabId, null);
  notify(tabId, null);
}

browser.tabs.onRemoved.addListener((tabId) => {
  tabState.delete(tabId);
  tabVod.delete(tabId);
});

// A Twitch é SPA: ao trocar de página dentro do site, descarta o estado de outro VOD.
browser.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url) return;
  const vod = vodIdFromPage(info.url);
  const st = tabState.get(tabId);
  if (st && (!vod || (st.vodId && st.vodId !== vod))) clearTab(tabId);
});

/* ------------------------------------------------------------ request hooks */

function onPlaylistRequest(details) {
  if (details.method !== 'GET') return {};
  let url;
  try { url = new URL(details.url); } catch { return {}; }

  if (url.hostname === 'usher.ttvnw.net') {
    // Playlist mestre: só anota qual VOD a aba está abrindo.
    if (details.tabId >= 0) {
      const vod = vodIdFromUsher(url);
      if (vod) tabVod.set(details.tabId, vod);
      else if (url.pathname.includes('/api/channel/hls/')) tabVod.delete(details.tabId);
    }
    return {};
  }

  // Playlists de live não têm segmentos mutados; não vale a pena segurá-las.
  if (/^video-(weaver|edge)/.test(url.hostname)) return {};
  if (!settings.enabled) return {};

  attachFilter(details);
  return {};
}

browser.webRequest.onBeforeRequest.addListener(onPlaylistRequest, { urls: PLAYLIST_URLS }, ['blocking']);

function attachFilter(details) {
  let filter;
  try {
    filter = browser.webRequest.filterResponseData(details.requestId);
  } catch (err) {
    console.warn('[VOD Unmuter] filterResponseData indisponível', err);
    return;
  }

  const chunks = [];
  filter.ondata = (event) => { chunks.push(event.data); };
  filter.onerror = () => { console.warn('[VOD Unmuter] erro no filtro:', filter.error); };
  filter.onstop = async () => {
    let body = null;
    try {
      body = await processPlaylist(details, chunks);
    } catch (err) {
      console.error('[VOD Unmuter] falha ao processar playlist', err);
    }
    try {
      if (body) filter.write(body);
      else for (const chunk of chunks) filter.write(chunk);
    } catch (err) {
      console.error('[VOD Unmuter] falha ao devolver playlist', err);
    } finally {
      try { filter.close(); } catch { /* já fechado */ }
    }
  };
}

function decodeChunks(chunks) {
  const decoder = new TextDecoder('utf-8');
  let text = '';
  for (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
  return text + decoder.decode();
}

/* ---------------------------------------------------------- playlist logic */

async function processPlaylist(details, chunks) {
  const text = decodeChunks(chunks);
  if (!text.trimStart().startsWith('#EXTM3U')) return null;

  const parsed = parsePlaylist(text);
  if (!parsed.isMediaPlaylist) return null;

  const tabId = details.tabId;
  const muted = parsed.segments.filter((s) => s.muted);

  const state = {
    vodId: tabVod.get(tabId) ?? null,
    playlistUrl: details.url,
    totalDuration: parsed.totalDuration,
    segmentCount: parsed.segments.length,
    segments: muted.map((s) => ({ start: s.start, duration: s.duration, status: 'checking' })),
    released: false,
    done: muted.length === 0,
    updatedAt: Date.now(),
  };
  if (tabId >= 0) tabState.set(tabId, state);
  publish(tabId, state, true);
  if (!muted.length) return null;

  // Resultados já conhecidos desta mesma playlist: o player recarrega a playlist de VODs
  // recentes de tempos em tempos e ela precisa voltar rápido e sempre igual.
  const key = stripQuery(details.url);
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
    const absolute = found ? new URL(found, details.url).href : null;
    if (found && lostUrls.has(stripQuery(absolute))) found = null; // sumiu durante a reprodução
    if (found && !released) {
      replacements.set(seg.lineIndex, found);
      entry.status = 'unmuted';
      replaced.set(stripQuery(absolute), {
        mutedUrl: new URL(seg.uri, details.url).href,
        playlistKey: key, uri: seg.uri, tabId, state, index: i, errors: 0,
      });
    } else if (found) {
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
    return findUnmuted(details.url, seg.uri).then((found) => {
      known.set(seg.uri, found);
      apply(seg, i, found);
      publish(tabId, state, false);
    });
  });

  const all = Promise.allSettled(jobs).then(() => {
    state.done = true;
    publish(tabId, state, true);
  });

  await Promise.race([all, sleep(firstLoad ? RELEASE_DEADLINE_MS : REFRESH_DEADLINE_MS)]);
  released = true;
  state.released = true;
  publish(tabId, state, true);

  if (!replacements.size) return null;
  return new TextEncoder().encode(rewritePlaylist(parsed, replacements));
}

function stripQuery(url) {
  const i = url.indexOf('?');
  return i < 0 ? url : url.slice(0, i);
}

/* ------------------------------------------------- segment safety net */

// Se um trecho recuperado deixar de existir durante a reprodução (a Twitch apaga a qualquer
// momento), o player recebe a versão mutada em vez de um erro e não trava com o "Erro #2000".

function markLost(info, url) {
  const absolute = stripQuery(url);
  if (lostUrls.has(absolute)) return;
  lostUrls.add(absolute);
  probeCache.delete(url);
  const known = playlistResults.get(info.playlistKey);
  if (known) known.set(info.uri, null);
  const entry = info.state.segments[info.index];
  if (entry) entry.status = 'muted';
  console.warn('[VOD Unmuter] trecho removido pela Twitch, voltando para a versão mutada:', absolute);
  publish(info.tabId, info.state, false);
}

function onSegmentRequest(details) {
  const absolute = stripQuery(details.url);
  if (!lostUrls.has(absolute)) return {};
  const info = replaced.get(absolute);
  return info ? { redirectUrl: info.mutedUrl } : {};
}

function onSegmentHeaders(details) {
  if (details.statusCode < 400) return {};
  const info = replaced.get(stripQuery(details.url));
  if (!info) return {};
  if ([403, 404, 410].includes(details.statusCode)) markLost(info, details.url);
  return { redirectUrl: info.mutedUrl };
}

function onSegmentError(details) {
  const info = replaced.get(stripQuery(details.url));
  if (!info || /ABORT/i.test(details.error || '')) return; // player cancelou (ex.: ao pular o vídeo)
  info.errors++;
  if (info.errors >= 2) markLost(info, details.url);
}

browser.webRequest.onBeforeRequest.addListener(onSegmentRequest, { urls: SEGMENT_URLS }, ['blocking']);
browser.webRequest.onHeadersReceived.addListener(onSegmentHeaders, { urls: SEGMENT_URLS }, ['blocking']);
browser.webRequest.onErrorOccurred.addListener(onSegmentError, { urls: SEGMENT_URLS });

/** Devolve o nome relativo da versão sem mute que existe no servidor, ou null. */
async function findUnmuted(playlistUrl, uri) {
  for (const candidate of unmutedCandidates(uri)) {
    let absolute;
    try { absolute = new URL(candidate, playlistUrl).href; } catch { continue; }
    if (await probe(absolute)) return candidate;
  }
  return null;
}

/* ------------------------------------------------------------- probing */

const probeCache = new Map(); // url -> { ok, at } | { pending }

function probe(url) {
  const cached = probeCache.get(url);
  if (cached) {
    if (cached.pending) return cached.pending;
    if (Date.now() - cached.at < (cached.ok ? CACHE_HIT_MS : CACHE_MISS_MS)) return Promise.resolve(cached.ok);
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
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  const opts = { cache: 'no-store', credentials: 'omit', signal: ctrl.signal };
  try {
    let res = await fetch(url, { ...opts, method: 'HEAD' });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, { ...opts, method: 'GET', headers: { Range: 'bytes=0-0' } });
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
  while (active < MAX_PARALLEL && queue.length) {
    const { task, resolve, reject } = queue.shift();
    active++;
    Promise.resolve()
      .then(task)
      .then(resolve, reject)
      .finally(() => { active--; pump(); });
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------- reporting */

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

function publish(tabId, state, immediate) {
  if (tabId < 0 || tabState.get(tabId) !== state) return;
  state.updatedAt = Date.now();
  if (!immediate) {
    if (publishTimers.has(tabId)) return;
    publishTimers.set(tabId, setTimeout(() => {
      publishTimers.delete(tabId);
      publish(tabId, state, true);
    }, PUBLISH_THROTTLE_MS));
    return;
  }
  clearTimeout(publishTimers.get(tabId));
  publishTimers.delete(tabId);
  const snap = snapshot(state);
  updateBadge(tabId, snap);
  notify(tabId, snap);
}

function notify(tabId, snap) {
  browser.tabs.sendMessage(tabId, { type: 'tvu:state', state: snap }).catch(() => {});
  browser.runtime.sendMessage({ type: 'tvu:state', tabId, state: snap }).catch(() => {});
}

function updateBadge(tabId, snap) {
  if (tabId < 0) return;
  let text = '';
  let color = '#6b7280';
  if (snap && snap.counts.total) {
    const good = snap.counts.unmuted + snap.counts.available;
    if (snap.counts.checking) text = '…';
    else if (good) { text = good > 999 ? '999+' : String(good); color = '#16a34a'; }
    else { text = '0'; color = '#dc2626'; }
  }
  const action = browser.browserAction;
  action.setBadgeText({ tabId, text }).catch(() => {});
  action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  if (action.setBadgeTextColor) action.setBadgeTextColor({ tabId, color: '#ffffff' }).catch(() => {});
}

/* ------------------------------------------------------------- messages */

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || msg.type !== 'tvu:getState') return undefined;
  const tabId = msg.tabId ?? sender.tab?.id;
  const st = tabState.get(tabId);
  return Promise.resolve(st ? snapshot(st) : null);
});
