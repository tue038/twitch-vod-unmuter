/*
 * Content script no "MAIN world" (o mesmo contexto do JavaScript da Twitch), carregado
 * em document_start, antes do player.
 *
 * - Substitui window.Worker: quando o player cria o worker que baixa o vídeo, o código
 *   da extensão roda primeiro dentro dele e coloca o gancho no fetch.
 * - Coloca o mesmo gancho no fetch da página, caso o player baixe a playlist fora do worker.
 * - Repassa o estado para o bridge.js (mundo isolado), que fala com o resto da extensão.
 *
 * __TVU_WORKER_PRELUDE__ é trocado pelo build pelo texto de playlist.js + core.js + worker-boot.js.
 */
(() => {
  'use strict';
  if (window.__tvuInjected) return;
  window.__tvuInjected = true;

  const WORKER_PRELUDE = __TVU_WORKER_PRELUDE__;

  function isEnabled() {
    try { return window.localStorage.getItem('tvu:enabled') !== 'false'; } catch { return true; }
  }

  function forward(state) {
    window.postMessage({ source: 'tvu-inject', type: 'state', state }, window.location.origin);
  }

  if (!isEnabled()) return;

  /* ------------------------------------------------- fetch da página */

  if (window.TvuCore && typeof window.fetch === 'function') {
    const unmuter = window.TvuCore.createUnmuter({ fetch: window.fetch.bind(window), report: forward });
    window.fetch = function fetch(input, init) {
      return unmuter.fetch(input, init);
    };
  }

  /* ------------------------------------------------------ Web Worker */

  const RealWorker = window.Worker;
  if (typeof RealWorker !== 'function') return;

  // A Twitch cria o worker a partir de um blob: e pode revogar a URL logo em seguida,
  // então o texto do script original é lido na hora, de forma síncrona.
  function readScript(url) {
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', url, false);
      xhr.send();
      if ((xhr.status === 200 || xhr.status === 0) && xhr.responseText) return xhr.responseText;
    } catch { /* cai no importScripts */ }
    return null;
  }

  function wrapScript(scriptURL, options) {
    if (options && options.type === 'module') return null; // módulos não aceitam importScripts
    const absolute = new URL(String(scriptURL), window.location.href).href;
    const original = absolute.startsWith('blob:') ? readScript(absolute) : null;
    const tail = original != null ? original : `importScripts(${JSON.stringify(absolute)});`;
    const source = `self.__tvuConfig = ${JSON.stringify({ enabled: true })};\n${WORKER_PRELUDE}\n;\n${tail}`;
    return URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  }

  class Worker extends RealWorker {
    constructor(scriptURL, options) {
      let wrapped = null;
      try { wrapped = wrapScript(scriptURL, options); } catch { wrapped = null; }
      super(wrapped || scriptURL, options);
      if (!wrapped) return;
      // Registrado antes dos ouvintes do player: as mensagens da extensão não chegam a ele.
      this.addEventListener('message', (event) => {
        const data = event.data;
        if (data && data.__tvu === 'state') {
          event.stopImmediatePropagation();
          forward(data.state);
        }
      });
    }
  }

  window.Worker = Worker;
})();
