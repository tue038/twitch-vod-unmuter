'use strict';

/*
 * Carrega src/background.js num contexto isolado (node:vm), com uma API `browser`
 * falsa e um `fetch` que responde conforme a lista de arquivos "existentes no CDN".
 */

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const PLAYLIST_SRC = fs.readFileSync(path.join(ROOT, 'src', 'playlist.js'), 'utf8');
const BACKGROUND_SRC = fs.readFileSync(path.join(ROOT, 'src', 'background.js'), 'utf8');

function event() {
  const fns = [];
  return {
    fns,
    addListener(fn, filter) { fns.push({ fn, filter }); },
  };
}

/**
 * @param {Set<string>} existing URLs (sem query) que o CDN responde com 200.
 * @param {object} [opts]
 * @param {object} [opts.settings] valores guardados em storage.local.
 */
function loadBackground(existing = new Set(), opts = {}) {
  const fetchCalls = [];
  const filters = new Map();
  const badges = new Map();
  const stored = { ...(opts.settings || {}) };

  const storageChanged = event();
  const beforeRequest = event();
  const headersReceived = event();
  const errorOccurred = event();
  const runtimeMessage = event();

  const browser = {
    storage: {
      local: { get: async (defaults) => ({ ...defaults, ...stored }) },
      onChanged: storageChanged,
    },
    tabs: {
      onRemoved: event(),
      onUpdated: event(),
      sendMessage: async () => {},
    },
    runtime: {
      sendMessage: async () => {},
      onMessage: runtimeMessage,
    },
    browserAction: {
      setBadgeText: async ({ tabId, text }) => { badges.set(tabId, text); },
      setBadgeBackgroundColor: async () => {},
      setBadgeTextColor: async () => {},
    },
    webRequest: {
      onBeforeRequest: beforeRequest,
      onHeadersReceived: headersReceived,
      onErrorOccurred: errorOccurred,
      filterResponseData(requestId) {
        const filter = {
          written: [],
          closed: false,
          write(chunk) { this.written.push(chunk); },
          close() { this.closed = true; },
        };
        filters.set(requestId, filter);
        return filter;
      },
    },
  };

  async function fakeFetch(url, init = {}) {
    fetchCalls.push({ url, method: init.method || 'GET' });
    const ok = existing.has(url.split('?')[0]);
    return { ok, status: ok ? 200 : 403, body: null };
  }

  // Timers que não seguram o processo do teste aberto (o prazo de 15 s fica pendente).
  const unref = (t) => (t && typeof t.unref === 'function' ? t.unref() : t);

  const context = vm.createContext({
    browser,
    fetch: fakeFetch,
    console: { log() {}, warn() {}, error() {} },
    URL,
    TextEncoder,
    TextDecoder,
    AbortController,
    setTimeout: (fn, ms) => unref(setTimeout(fn, ms)),
    clearTimeout,
    Promise,
  });
  context.globalThis = context;

  vm.runInContext(PLAYLIST_SRC, context, { filename: 'playlist.js' });
  vm.runInContext(BACKGROUND_SRC, context, { filename: 'background.js' });

  const isSegmentFilter = (f) => f.filter.urls.some((u) => /\.(ts|mp4)\*$/.test(u));
  const playlistHook = beforeRequest.fns.find((f) => !isSegmentFilter(f)).fn;
  const segmentHook = beforeRequest.fns.find(isSegmentFilter).fn;

  return {
    fetchCalls,
    filters,
    badges,
    listeners: {
      playlist: playlistHook,
      segRequest: segmentHook,
      segHeaders: headersReceived.fns[0].fn,
      segError: errorOccurred.fns[0].fn,
      message: runtimeMessage.fns[0].fn,
    },
    setSetting(key, value) {
      for (const { fn } of storageChanged.fns) fn({ [key]: { newValue: value } }, 'local');
    },
  };
}

let nextRequest = 1;

/**
 * Simula o player pedindo uma playlist: passa pelo hook, entrega o corpo ao filtro
 * e devolve o texto que chegaria ao player (ou null se nenhum filtro foi anexado).
 */
async function runPlaylistThrough(bg, url, body, tabId = 1) {
  const requestId = `req-${nextRequest++}`;
  bg.listeners.playlist({ method: 'GET', url, tabId, requestId });
  const filter = bg.filters.get(requestId);
  if (!filter) return null;
  filter.ondata({ data: new TextEncoder().encode(body).buffer });
  await filter.onstop();
  assert(filter.closed, 'o filtro precisa ser fechado');
  const decoder = new TextDecoder();
  return filter.written.map((c) => decoder.decode(c)).join('');
}

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

module.exports = { loadBackground, runPlaylistThrough };
