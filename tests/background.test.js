'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { loadBackground, runPlaylistThrough } = require('./helpers/load-background.js');

const BASE = 'https://d2nvs31859zcd8.cloudfront.net/abc123_canal_4567/chunked/index-dvr.m3u8';
const DIR = BASE.slice(0, BASE.lastIndexOf('/') + 1);

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-TARGETDURATION:10',
  '#EXTINF:10.000,', '0.ts',
  '#EXTINF:10.000,', '1-muted.ts',
  '#EXTINF:10.000,', '2-muted.ts',
  '#EXTINF:10.000,', '3-muted.ts',
  '#EXTINF:10.000,', '4-muted.ts',
  '#EXTINF:10.000,', '5.ts',
  '#EXT-X-ENDLIST',
].join('\n');

// No "CDN": 1.ts e 4-unmuted.ts existem; 2 e 3 só na versão mutada.
const ON_SERVER = new Set([DIR + '1.ts', DIR + '4-unmuted.ts']);

const uris = (text) => text.split('\n').filter((l) => l && !l.startsWith('#'));

test('swaps muted segments for the unmuted versions that still exist', async () => {
  const bg = loadBackground(ON_SERVER);
  const out = await runPlaylistThrough(bg, BASE, PLAYLIST);
  assert.deepEqual(uris(out), ['0.ts', '1.ts', '2-muted.ts', '3-muted.ts', '4-unmuted.ts', '5.ts']);
});

test('reports the result to the popup and the badge', async () => {
  const bg = loadBackground(ON_SERVER);
  await runPlaylistThrough(bg, BASE, PLAYLIST, 7);
  const state = await bg.listeners.message({ type: 'tvu:getState', tabId: 7 }, {});
  assert.equal(state.counts.total, 4);
  assert.equal(state.counts.unmuted, 2);
  assert.equal(state.counts.muted, 2);
  assert.equal(state.done, true);
  assert.equal(bg.badges.get(7), '2');
});

test('passes a playlist with no muted segments through untouched', async () => {
  const bg = loadBackground(ON_SERVER);
  const clean = PLAYLIST.replace(/-muted/g, '');
  const out = await runPlaylistThrough(bg, BASE, clean);
  assert.equal(out, clean);
  assert.equal(bg.fetchCalls.length, 0);
});

test('does nothing when unmuting is turned off', async () => {
  const bg = loadBackground(ON_SERVER);
  bg.setSetting('enabled', false);
  const out = await runPlaylistThrough(bg, BASE, PLAYLIST);
  assert.equal(out, null); // nenhum filtro anexado: a playlist segue direto para o player
});

test('ignores live-stream playlists', async () => {
  const bg = loadBackground(ON_SERVER);
  const live = 'https://video-weaver.gru03.hls.ttvnw.net/v1/playlist/abc.m3u8';
  assert.equal(await runPlaylistThrough(bg, live, PLAYLIST), null);
});

test('reuses earlier results when the player reloads the same playlist', async () => {
  const bg = loadBackground(ON_SERVER);
  await runPlaylistThrough(bg, BASE, PLAYLIST);
  const probes = bg.fetchCalls.length;
  const again = await runPlaylistThrough(bg, BASE + '?token=novo', PLAYLIST);
  assert.equal(bg.fetchCalls.length, probes, 'não deve consultar o CDN de novo');
  assert.deepEqual(uris(again), ['0.ts', '1.ts', '2-muted.ts', '3-muted.ts', '4-unmuted.ts', '5.ts']);
});

test('falls back to the muted segment when Twitch deletes a recovered one', async () => {
  const bg = loadBackground(ON_SERVER);
  await runPlaylistThrough(bg, BASE, PLAYLIST);

  // Twitch apagou o 1.ts durante a reprodução: o player recebe o 1-muted.ts em vez de erro.
  const r = bg.listeners.segHeaders({ url: DIR + '1.ts', statusCode: 403 });
  assert.equal(r.redirectUrl, DIR + '1-muted.ts');
  // Os próximos pedidos já vão direto para o mutado.
  assert.equal(bg.listeners.segRequest({ url: DIR + '1.ts' }).redirectUrl, DIR + '1-muted.ts');

  // E a playlist recarregada não aponta mais para ele.
  const again = await runPlaylistThrough(bg, BASE, PLAYLIST);
  assert.deepEqual(uris(again), ['0.ts', '1-muted.ts', '2-muted.ts', '3-muted.ts', '4-unmuted.ts', '5.ts']);
});

test('player aborts (seeking) do not mark a segment as lost', async () => {
  const bg = loadBackground(ON_SERVER);
  await runPlaylistThrough(bg, BASE, PLAYLIST);
  for (let i = 0; i < 3; i++) bg.listeners.segError({ url: DIR + '1.ts', error: 'NS_BINDING_ABORTED' });
  assert.deepEqual({ ...bg.listeners.segRequest({ url: DIR + '1.ts' }) }, {});
});

test('repeated network errors on a recovered segment mark it as lost', async () => {
  const bg = loadBackground(ON_SERVER);
  await runPlaylistThrough(bg, BASE, PLAYLIST);
  bg.listeners.segError({ url: DIR + '4-unmuted.ts', error: 'NS_ERROR_NET_RESET' });
  bg.listeners.segError({ url: DIR + '4-unmuted.ts', error: 'NS_ERROR_NET_RESET' });
  assert.equal(bg.listeners.segRequest({ url: DIR + '4-unmuted.ts' }).redirectUrl, DIR + '4-muted.ts');
});
