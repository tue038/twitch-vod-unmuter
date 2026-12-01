'use strict';

const $ = (id) => document.getElementById(id);
const t = (key, subs) => browser.i18n.getMessage(key, subs) || key;

const LEGEND = [
  ['unmuted', 'legendUnmuted'],
  ['available', 'legendAvailable'],
  ['muted', 'legendMuted'],
  ['checking', 'legendChecking'],
];

let tabId = null;
let tabUrl = '';
let settings = { enabled: true, highlight: true };
let current = null;

for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
document.documentElement.lang = browser.i18n.getUILanguage();

function isTwitch(url) {
  return /^https?:\/\/([a-z0-9-]+\.)*twitch\.tv(\/|$)/i.test(url);
}

function fmt(secs) {
  const s = Math.round(secs);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m) return `${m}m ${String(r).padStart(2, '0')}s`;
  return `${r}s`;
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function render(state = current) {
  current = state;
  const box = $('status');
  box.replaceChildren();

  if (!settings.enabled) { box.append(el('p', 'empty', t('statusDisabled'))); return; }
  if (!isTwitch(tabUrl)) { box.append(el('p', 'empty', t('statusNotTwitch'))); return; }
  if (!state) { box.append(el('p', 'empty', t('statusNoVod'))); return; }

  const c = state.counts;
  if (!c.total) { box.append(el('p', 'clean', t('statusClean'))); return; }

  const good = c.unmuted + c.available;
  box.append(el('p', 'headline', c.checking
    ? t('statusChecking', [String(c.total - c.checking), String(c.total)])
    : t('statusSummary', [String(good), String(c.total)])));

  const total = state.totalDuration || 1;
  const bar = el('div', 'bar');
  for (const r of globalThis.VodPlaylist.toRanges(state.segments)) {
    const seg = el('span', `s-${r.status}`);
    seg.style.left = `${(r.start / total) * 100}%`;
    seg.style.width = `${Math.max(0.6, ((r.end - r.start) / total) * 100)}%`;
    bar.append(seg);
  }
  box.append(bar);

  const legend = el('ul', 'legend');
  for (const [status, key] of LEGEND) {
    if (!c[status]) continue;
    const li = el('li');
    li.append(
      el('span', `swatch s-${status}`),
      el('span', 'label', t(key)),
      el('span', 'value', `${c[status]} · ${fmt(state.secs[status])}`)
    );
    legend.append(li);
  }
  box.append(legend);

  if (c.available) box.append(el('p', 'hint', t('availableHint')));
}

async function init() {
  const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
  tabId = tab ? tab.id : null;
  tabUrl = (tab && tab.url) || '';

  settings = await browser.storage.local.get(settings);
  $('enabled').checked = settings.enabled;
  $('highlight').checked = settings.highlight;

  for (const id of ['enabled', 'highlight']) {
    $(id).addEventListener('change', async (event) => {
      settings[id] = event.target.checked;
      await browser.storage.local.set({ [id]: settings[id] });
      if (id === 'enabled') $('reloadHint').hidden = false;
      render();
    });
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === 'tvu:state' && msg.tabId === tabId) render(msg.state);
  });

  const state = tabId != null
    ? await browser.runtime.sendMessage({ type: 'tvu:getState', tabId }).catch(() => null)
    : null;
  render(state);
}

init();
