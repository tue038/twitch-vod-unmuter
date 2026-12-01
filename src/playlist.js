/*
 * Funções de playlist compartilhadas.
 * Carregado pela página de fundo, pelo content script, pelo popup e pelos testes em Node.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.VodPlaylist = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // "123-muted.ts" / "123-muted.mp4" (com ou sem query string). Não casa com "123-unmuted.ts".
  const MUTED_RE = /-muted(\.[A-Za-z0-9]+)((?:\?.*)?)$/;

  /** Lê uma media playlist HLS e devolve os segmentos com seus tempos. */
  function parsePlaylist(text) {
    const lines = text.split(/\r?\n/);
    const segments = [];
    let time = 0;
    let pendingDuration = null;
    let hasExtinf = false;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      if (line.startsWith('#EXTINF:')) {
        hasExtinf = true;
        const d = parseFloat(line.slice(8));
        pendingDuration = Number.isFinite(d) && d > 0 ? d : 0;
        continue;
      }
      if (line.startsWith('#')) continue;

      const duration = pendingDuration ?? 0;
      segments.push({
        index: segments.length,
        lineIndex: i,
        uri: line,
        start: time,
        duration,
        muted: MUTED_RE.test(line),
      });
      time += duration;
      pendingDuration = null;
    }

    return { lines, segments, totalDuration: time, isMediaPlaylist: hasExtinf };
  }

  function isMutedUri(uri) {
    return MUTED_RE.test(uri);
  }

  /** Nomes possíveis da versão sem mute, na ordem em que devem ser testados. */
  function unmutedCandidates(uri) {
    const m = uri.match(MUTED_RE);
    if (!m) return [];
    const base = uri.slice(0, m.index);
    const ext = m[1];
    const query = m[2] || '';
    return [base + ext + query, base + '-unmuted' + ext + query];
  }

  /** Troca as linhas indicadas (lineIndex -> nova URI) e devolve o texto da playlist. */
  function rewritePlaylist(parsed, replacements) {
    const out = parsed.lines.slice();
    for (const [lineIndex, uri] of replacements) out[lineIndex] = uri;
    return out.join('\n');
  }

  /** Junta segmentos vizinhos com o mesmo status em faixas contínuas (para desenhar). */
  function toRanges(segments) {
    const ranges = [];
    const sorted = segments.slice().sort((a, b) => a.start - b.start);
    for (const s of sorted) {
      const end = s.start + s.duration;
      const last = ranges[ranges.length - 1];
      if (last && last.status === s.status && Math.abs(last.end - s.start) < 0.05) last.end = end;
      else ranges.push({ status: s.status, start: s.start, end });
    }
    return ranges;
  }

  return { parsePlaylist, isMutedUri, unmutedCandidates, rewritePlaylist, toRanges };
});
