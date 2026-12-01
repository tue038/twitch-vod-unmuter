/*
 * Service worker da versão Chrome: guarda o estado de cada aba, atualiza o contador
 * no ícone e repassa o estado para o popup e para o destaque na barra (content.js).
 */
'use strict';

const memory = new Map(); // tabId -> último estado (o service worker pode ser encerrado: cópia no storage.session)
const keyFor = (tabId) => `tab:${tabId}`;

async function getState(tabId) {
  if (memory.has(tabId)) return memory.get(tabId);
  try {
    const stored = await chrome.storage.session.get(keyFor(tabId));
    const state = stored[keyFor(tabId)] || null;
    if (state) memory.set(tabId, state);
    return state;
  } catch {
    return null;
  }
}

async function setState(tabId, state) {
  try {
    if (state) {
      memory.set(tabId, state);
      await chrome.storage.session.set({ [keyFor(tabId)]: state });
    } else {
      memory.delete(tabId);
      await chrome.storage.session.remove(keyFor(tabId));
    }
  } catch { /* só perde o cache */ }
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

function notify(tabId, state) {
  chrome.tabs.sendMessage(tabId, { type: 'tvu:state', state }).catch(() => {});
  chrome.runtime.sendMessage({ type: 'tvu:state', tabId, state }).catch(() => {});
}

function updateBadge(tabId, state) {
  let text = '';
  let color = '#6b7280';
  if (state && state.counts && state.counts.total) {
    const good = state.counts.unmuted + state.counts.available;
    if (state.counts.checking) text = '…';
    else if (good) { text = good > 999 ? '999+' : String(good); color = '#16a34a'; }
    else { text = '0'; color = '#dc2626'; }
  }
  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  if (chrome.action.setBadgeTextColor) chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' }).catch(() => {});
}

async function clearTab(tabId) {
  await setState(tabId, null);
  updateBadge(tabId, null);
  notify(tabId, null);
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return undefined;

  if (msg.type === 'tvu:report' && sender.tab && sender.tab.id >= 0) {
    const tabId = sender.tab.id;
    const state = msg.state;
    if (!state || !Array.isArray(state.segments)) return undefined;
    setState(tabId, state);
    updateBadge(tabId, state);
    notify(tabId, state);
    return undefined;
  }

  if (msg.type === 'tvu:getState') {
    const tabId = msg.tabId ?? (sender.tab ? sender.tab.id : undefined);
    if (tabId == null) { sendResponse(null); return undefined; }
    getState(tabId).then(sendResponse, () => sendResponse(null));
    return true; // resposta assíncrona
  }

  return undefined;
});

chrome.tabs.onRemoved.addListener((tabId) => { setState(tabId, null); });

// A Twitch troca de página sem recarregar: ao sair do VOD, descarta o estado dele.
chrome.tabs.onUpdated.addListener(async (tabId, info) => {
  if (!info.url) return;
  const state = await getState(tabId);
  if (!state) return;
  const vod = vodIdFromPage(info.url);
  if (!vod || (state.vodId && state.vodId !== vod)) clearTab(tabId);
});
