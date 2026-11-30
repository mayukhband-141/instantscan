'use strict';

const enabledToggle = document.getElementById('enabledToggle');
const siteSection = document.getElementById('siteSection');
const siteHostEl = document.getElementById('siteHost');
const siteMuteBtn = document.getElementById('siteMuteBtn');
const btnSpotlight = document.getElementById('btnSpotlight');
const btnSnip = document.getElementById('btnSnip');
const modeNewTab = document.getElementById('modeNewTab');
const modeSameTab = document.getElementById('modeSameTab');
const historyBody = document.getElementById('historyBody');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const hintLine = document.getElementById('hintLine');

let currentHost = '';
let disabledHosts = [];

function renderOpenMode(mode) {
  modeNewTab.classList.toggle('active', mode !== 'same_tab');
  modeSameTab.classList.toggle('active', mode === 'same_tab');
}

function renderSiteState() {
  if (!currentHost) {
    siteSection.style.display = 'none';
    return;
  }
  siteSection.style.display = 'block';
  siteHostEl.textContent = currentHost;
  const muted = disabledHosts.includes(currentHost);
  siteMuteBtn.textContent = muted ? 'Paused on site' : 'Active on site';
  siteMuteBtn.classList.toggle('muted', muted);
}

function renderHistory(history, lastScan) {
  const items = Array.isArray(history) && history.length > 0 ? history : lastScan ? [lastScan] : [];
  historyBody.textContent = '';

  if (items.length === 0) {
    historyBody.className = 'empty';
    historyBody.textContent = 'Hover any QR code on a page';
    clearHistoryBtn.style.display = 'none';
    return;
  }

  historyBody.className = 'history-list';
  clearHistoryBtn.style.display = 'inline';

  for (const item of items) {
    if (!item || !item.raw) continue;
    const row = document.createElement('div');
    row.className = 'hist-item';

    const txt = document.createElement('div');
    txt.className = 'hist-text';
    txt.textContent = item.label || item.raw;
    txt.title = item.raw;

    const btns = document.createElement('div');
    btns.className = 'hist-btns';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'hist-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(item.raw);
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 900);
      } catch (_) {}
    });
    btns.appendChild(copyBtn);

    if (item.kind === 'url' && item.url) {
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'hist-btn primary';
      openBtn.textContent = 'Open';
      openBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: item.url, active: true });
      });
      btns.appendChild(openBtn);
    }

    row.append(txt, btns);
    historyBody.appendChild(row);
  }
}

async function triggerActiveTabAction(type) {
  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    const tab = tabs && tabs[0];
    if (!tab || typeof tab.id !== 'number') return;
    await chrome.tabs.sendMessage(tab.id, { type });
    window.close();
  } catch (_) {
    hintLine.textContent = 'Unavailable on this browser page';
  }
}

chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
  const tab = tabs && tabs[0];
  if (tab && tab.url) {
    try {
      const u = new URL(tab.url);
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        currentHost = u.hostname.toLowerCase();
      }
    } catch (_) {}
  }

  chrome.storage.local.get(
    { enabled: true, openMode: 'new_tab', disabledHosts: [], history: [], lastScan: null },
    (res) => {
      enabledToggle.checked = res.enabled !== false;
      disabledHosts = Array.isArray(res.disabledHosts)
        ? res.disabledHosts.map((h) => String(h).toLowerCase())
        : [];
      renderOpenMode(res.openMode);
      renderSiteState();
      renderHistory(res.history, res.lastScan);
    }
  );
});

enabledToggle.addEventListener('change', () => {
  chrome.storage.local.set({ enabled: enabledToggle.checked });
});

siteMuteBtn.addEventListener('click', () => {
  if (!currentHost) return;
  disabledHosts = disabledHosts.includes(currentHost)
    ? disabledHosts.filter((h) => h !== currentHost)
    : [...disabledHosts, currentHost];
  renderSiteState();
  chrome.storage.local.set({ disabledHosts });
});

btnSpotlight.addEventListener('click', () => triggerActiveTabAction('TRIGGER_SPOTLIGHT'));
btnSnip.addEventListener('click', () => triggerActiveTabAction('TRIGGER_SNIP'));

[modeNewTab, modeSameTab].forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    renderOpenMode(mode);
    chrome.storage.local.set({ openMode: mode });
  });
});

clearHistoryBtn.addEventListener('click', () => {
  chrome.storage.local.set({ history: [], lastScan: null });
  renderHistory([], null);
});
