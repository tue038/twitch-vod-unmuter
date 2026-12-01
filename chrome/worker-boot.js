/*
 * Roda dentro do Web Worker do player da Twitch, antes do código do próprio player.
 * O build (scripts/build-chrome.mjs) junta playlist.js + core.js + este arquivo num texto
 * que o inject.js coloca na frente do script do worker.
 */
(function () {
  'use strict';
  const config = self.__tvuConfig || {};
  if (config.enabled === false || !self.TvuCore || typeof self.fetch !== 'function') return;

  const post = self.postMessage.bind(self);
  const realFetch = self.fetch.bind(self);
  const unmuter = self.TvuCore.createUnmuter({
    fetch: realFetch,
    report(state) {
      try { post({ __tvu: 'state', state }); } catch { /* worker encerrado */ }
    },
  });
  self.fetch = function fetch(input, init) {
    return unmuter.fetch(input, init);
  };
})();
