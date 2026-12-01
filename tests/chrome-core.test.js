'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUnmuter, classify } = require('../chrome/core.js');

const BASE = 'https://d2nvs31859zcd8.cloudfront.net/abc123_canal_4567/chunked/index-dvr.m3u8';
const DIR = BASE.slice(0, BASE.lastIndexOf('/') + 1);

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:10',
  '#EXT-X-MAP:URI="init-0.mp4"',
  '#EXTINF:10.000,', '0.ts',
  '#EXTINF:10.000,', '1-muted.ts',
  '#EXTINF:10.000,', '2-muted.ts',
  '#EXTINF:10.000,', '3-muted.ts',
  '#EXTINF:10.000,', '4-muted.ts',
  '#EXTINF:10.000,', '5.ts',
  '#EXT-X-ENDLIST',
].join('\n');

const uris = (text) => text.split('\n').filter((l) => l && !l.startsWith('#'));

/**
 * CDN falso: `files` são as URLs (sem query) que existem. Playlists respondem com `body`.
 * `segmentStatus` força um status para um trecho; `segmentError` faz o fetch falhar.
 */
function fakeCdn({ files = new Set([DIR + '1.ts', DIR + '4-unmuted.ts']), body = PLAYLIST } = {}) {
  const calls = [];
  const segmentStatus = new Map();
  const segmentError = new Map();
  async function fetch(input, init = {}) {
    const url = typeof input === 'string' ? input : input.url;
    const method = (init.method || (typeof input === 'object' && input.method) || 'GET').toUpperCase();
    calls.push({ url, method });
    const clean = url.split('?')[0];
    if (clean.endsWith('.m3u8')) {
      return new Response(body, { status: 200, headers: { 'content-type': 'application/vnd.apple.mpegurl', 'content-length': String(body.length) } });
    }
    if (segmentError.has(clean)) throw segmentError.get(clean);
    if (segmentStatus.has(clean)) return new Response('', { status: segmentStatus.get(clean) });
    // Existem: os arquivos listados, todos os "-muted" e os trechos que nunca foram mutados.
    const ok = files.has(clean) || clean.endsWith('-muted.ts') || /\/(0|5)\.ts$/.test(clean);
    return new Response(method === 'HEAD' ? null : 'video', { status: ok ? 200 : 403 });
  }
  return { fetch, calls, segmentStatus, segmentError, probes: () => calls.filter((c) => c.method === 'HEAD').length };
}

function setup(cdnOptions, unmuterOptions = {}) {
  const cdn = fakeCdn(cdnOptions);
  const reports = [];
  const u = createUnmuter({ fetch: cdn.fetch, report: (s) => reports.push(s), publishThrottleMs: 0, ...unmuterOptions });
  return { cdn, u, reports };
}

test('classify recognises the Twitch URLs the hook cares about', () => {
  assert.equal(classify(BASE), 'playlist');
  assert.equal(classify(DIR + '3-muted.ts'), 'segment');
  assert.equal(classify('https://usher.ttvnw.net/vod/2345.m3u8?sig=x'), 'usher');
  assert.equal(classify('https://video-weaver.gru03.hls.ttvnw.net/v1/playlist/abc.m3u8'), null); // live
  assert.equal(classify('https://example.com/index.m3u8'), null);
  assert.equal(classify('https://gql.twitch.tv/gql'), null);
});

test('rewrites the playlist with the unmuted segments, as absolute URLs', async () => {
  const { u } = setup();
  const resp = await u.fetch(BASE);
  const text = await resp.text();
  assert.deepEqual(uris(text), [
    DIR + '0.ts', DIR + '1.ts', DIR + '2-muted.ts', DIR + '3-muted.ts', DIR + '4-unmuted.ts', DIR + '5.ts',
  ]);
  assert.ok(text.includes(`#EXT-X-MAP:URI="${DIR}init-0.mp4"`), 'URIs em tags também ficam absolutas');
  assert.equal(resp.url, BASE, 'a resposta mantém a URL da playlist');
  assert.equal(resp.headers.get('content-length'), null, 'tamanho antigo removido');
  assert.equal(resp.headers.get('content-type'), 'application/vnd.apple.mpegurl');
});

test('reports progress and the final summary', async () => {
  const { u, reports } = setup();
  await u.fetch('https://usher.ttvnw.net/vod/987654.m3u8?sig=x');
  await (await u.fetch(BASE)).text();
  await new Promise((r) => setTimeout(r, 10));
  const last = reports[reports.length - 1];
  assert.equal(reports[0].counts.checking, 4);
  assert.equal(last.vodId, '987654');
  assert.equal(last.done, true);
  assert.deepEqual(
    { unmuted: last.counts.unmuted, muted: last.counts.muted, checking: last.counts.checking },
    { unmuted: 2, muted: 2, checking: 0 }
  );
  assert.deepEqual(u.getState().counts, last.counts);
});

test('returns the original response untouched when nothing could be recovered', async () => {
  const { u } = setup({ files: new Set() });
  const resp = await u.fetch(BASE);
  assert.equal(await resp.text(), PLAYLIST);
});

test('passes a playlist without muted segments straight through', async () => {
  const clean = PLAYLIST.replace(/-muted/g, '');
  const { u, cdn } = setup({ body: clean });
  assert.equal(await (await u.fetch(BASE)).text(), clean);
  assert.equal(cdn.probes(), 0);
});

test('does nothing when disabled', async () => {
  const { u, cdn } = setup({}, { enabled: false });
  assert.equal(await (await u.fetch(BASE)).text(), PLAYLIST);
  assert.equal(cdn.calls.length, 1);
});

test('ignores unrelated requests and non-GET methods', async () => {
  const { u, cdn } = setup();
  await u.fetch('https://gql.twitch.tv/gql', { method: 'POST' });
  await u.fetch(BASE, { method: 'HEAD' });
  assert.equal(cdn.probes(), 1); // só o HEAD feito pelo próprio teste
});

test('accepts Request objects as input', async () => {
  const { u } = setup();
  const text = await (await u.fetch(new Request(BASE))).text();
  assert.ok(uris(text).includes(DIR + '1.ts'));
});

test('reuses earlier results when the player reloads the same playlist', async () => {
  const { u, cdn } = setup();
  await (await u.fetch(BASE)).text();
  const probes = cdn.probes();
  const again = await (await u.fetch(BASE + '?token=novo')).text();
  assert.equal(cdn.probes(), probes, 'não consulta o CDN de novo');
  assert.ok(uris(again).includes(DIR + '4-unmuted.ts'));
});

test('falls back to the muted segment when Twitch deletes a recovered one', async () => {
  const { u, cdn } = setup();
  await (await u.fetch(BASE)).text();
  cdn.segmentStatus.set(DIR + '1.ts', 403);

  const resp = await u.fetch(DIR + '1.ts');
  assert.equal(resp.status, 200);
  assert.equal(cdn.calls[cdn.calls.length - 1].url, DIR + '1-muted.ts');

  // próximos pedidos vão direto para o mutado
  const before = cdn.calls.length;
  await u.fetch(DIR + '1.ts');
  assert.deepEqual(cdn.calls.slice(before).map((c) => c.url), [DIR + '1-muted.ts']);

  // e a playlist recarregada não aponta mais para ele
  const again = await (await u.fetch(BASE)).text();
  assert.ok(uris(again).includes(DIR + '1-muted.ts'));
  assert.ok(!uris(again).includes(DIR + '1.ts'));
  assert.equal(u.getState().counts.unmuted, 1);
});

test('a cancelled request (seeking) is passed on and not counted as lost', async () => {
  const { u, cdn } = setup();
  await (await u.fetch(BASE)).text();
  const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
  cdn.segmentError.set(DIR + '1.ts', abort);
  for (let i = 0; i < 3; i++) await assert.rejects(u.fetch(DIR + '1.ts'), { name: 'AbortError' });
  cdn.segmentError.delete(DIR + '1.ts');
  const before = cdn.calls.length;
  await u.fetch(DIR + '1.ts');
  assert.deepEqual(cdn.calls.slice(before).map((c) => c.url), [DIR + '1.ts']);
});

test('network errors fall back to the muted segment, and two of them mark it as lost', async () => {
  const { u, cdn } = setup();
  await (await u.fetch(BASE)).text();
  cdn.segmentError.set(DIR + '4-unmuted.ts', new TypeError('Failed to fetch'));
  assert.equal((await u.fetch(DIR + '4-unmuted.ts')).status, 200); // recebeu o mutado
  await u.fetch(DIR + '4-unmuted.ts');
  cdn.segmentError.delete(DIR + '4-unmuted.ts');
  const before = cdn.calls.length;
  await u.fetch(DIR + '4-unmuted.ts');
  assert.deepEqual(cdn.calls.slice(before).map((c) => c.url), [DIR + '4-muted.ts']);
});

test('a broken playlist never breaks playback', async () => {
  const { u } = setup({ body: '#EXTM3U\nnot really a playlist' });
  const resp = await u.fetch(BASE);
  assert.equal(await resp.text(), '#EXTM3U\nnot really a playlist');
});
