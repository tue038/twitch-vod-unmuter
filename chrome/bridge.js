/*
 * Content script no mundo isolado (document_start): faz a ponte entre o inject.js,
 * que roda no contexto da página, e o resto da extensão.
 */
(() => {
  'use strict';
  const api = globalThis.browser || globalThis.chrome;

  // O inject.js precisa saber logo no início se a desmutação está ligada, antes de a
  // extensão conseguir responder: a escolha fica espelhada no localStorage da Twitch.
  function mirrorEnabled(value) {
    try { window.localStorage.setItem('tvu:enabled', value === false ? 'false' : 'true'); } catch { /* ok */ }
  }

  api.storage.local.get({ enabled: true }).then((s) => mirrorEnabled(s.enabled), () => {});
  api.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.enabled) mirrorEnabled(changes.enabled.newValue);
  });

  window.addEventListener('message', (event) => {
    const data = event.data;
    if (event.source !== window || !data || data.source !== 'tvu-inject' || data.type !== 'state') return;
    api.runtime.sendMessage({ type: 'tvu:report', state: data.state }).catch(() => {});
  });
})();
