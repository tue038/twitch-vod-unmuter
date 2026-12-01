'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parsePlaylist,
  isMutedUri,
  unmutedCandidates,
  rewritePlaylist,
  toRanges,
} = require('../src/playlist.js');

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:10',
  '#EXTINF:10.000,',
  '0.ts',
  '#EXTINF:10.000,',
  '1-muted.ts',
  '#EXTINF:8.500,',
  '2-muted.ts',
  '#EXTINF:10.000,',
  '3.ts',
  '#EXT-X-ENDLIST',
].join('\n');

test('parsePlaylist reads segments, start times and muted flags', () => {
  const p = parsePlaylist(PLAYLIST);
  assert.equal(p.isMediaPlaylist, true);
  assert.equal(p.segments.length, 4);
  assert.equal(p.totalDuration, 38.5);
  assert.deepEqual(
    p.segments.map((s) => [s.uri, s.start, s.duration, s.muted]),
    [
      ['0.ts', 0, 10, false],
      ['1-muted.ts', 10, 10, true],
      ['2-muted.ts', 20, 8.5, true],
      ['3.ts', 28.5, 10, false],
    ]
  );
});

test('parsePlaylist flags a master playlist as not a media playlist', () => {
  const master = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000\nchunked/index-dvr.m3u8\n';
  assert.equal(parsePlaylist(master).isMediaPlaylist, false);
});

test('parsePlaylist accepts Windows line endings', () => {
  const p = parsePlaylist(PLAYLIST.replace(/\n/g, '\r\n'));
  assert.equal(p.segments.length, 4);
  assert.equal(p.segments[1].uri, '1-muted.ts');
});

test('isMutedUri tells muted from unmuted names', () => {
  assert.equal(isMutedUri('12-muted.ts'), true);
  assert.equal(isMutedUri('12-muted.mp4?start=0'), true);
  assert.equal(isMutedUri('12-unmuted.ts'), false);
  assert.equal(isMutedUri('12.ts'), false);
});

test('unmutedCandidates lists both names Twitch uses, keeping the query string', () => {
  assert.deepEqual(unmutedCandidates('7-muted.ts'), ['7.ts', '7-unmuted.ts']);
  assert.deepEqual(unmutedCandidates('7-muted.mp4?x=1'), ['7.mp4?x=1', '7-unmuted.mp4?x=1']);
  assert.deepEqual(unmutedCandidates('7.ts'), []);
});

test('rewritePlaylist only changes the given lines', () => {
  const p = parsePlaylist(PLAYLIST);
  const out = rewritePlaylist(p, new Map([[p.segments[1].lineIndex, '1.ts']]));
  const uris = out.split('\n').filter((l) => l && !l.startsWith('#'));
  assert.deepEqual(uris, ['0.ts', '1.ts', '2-muted.ts', '3.ts']);
  assert.equal(out.split('\n').length, PLAYLIST.split('\n').length);
});

test('toRanges merges neighbouring segments with the same status', () => {
  const ranges = toRanges([
    { start: 20, duration: 10, status: 'muted' },
    { start: 0, duration: 10, status: 'unmuted' },
    { start: 10, duration: 10, status: 'unmuted' },
    { start: 50, duration: 10, status: 'unmuted' },
  ]);
  assert.deepEqual(ranges, [
    { status: 'unmuted', start: 0, end: 20 },
    { status: 'muted', start: 20, end: 30 },
    { status: 'unmuted', start: 50, end: 60 },
  ]);
});
