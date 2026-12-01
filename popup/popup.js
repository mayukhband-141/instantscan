'use strict';

const { classifyPayload } = window.InstantScanPayload;
const { decodeQRsAsync } = window.InstantScanDecode;
const { appendUrlActionButtons, renderHistoryView } = window.InstantScanPopupHistory;

const enabledToggle = document.getElementById('enabledToggle');
const cleanTrackingToggle = document.getElementById('cleanTrackingToggle');
const securityCheckToggle = document.getElementById('securityCheckToggle');
const inspectLinksToggle = document.getElementById('inspectLinksToggle');
const headlessEndpointInput = document.getElementById('headlessEndpointInput');
const siteSection = document.getElementById('siteSection');
const siteHostEl = document.getElementById('siteHost');
const siteMuteBtn = document.getElementById('siteMuteBtn');
const btnSpotlight = document.getElementById('btnSpotlight');
const btnSnip = document.getElementById('btnSnip');
const btnPaste = document.getElementById('btnPaste');
const pasteSection = document.getElementById('pasteSection');
const pasteBody = document.getElementById('pasteBody');
const btnToggleShare = document.getElementById('btnToggleShare');
const sharePanel = document.getElementById('sharePanel');
const qrGenInput = document.getElementById('qrGenInput');
const qrGenCanvas = document.getElementById('qrGenCanvas');
const btnResetShareUrl = document.getElementById('btnResetShareUrl');
const btnDownloadQr = document.getElementById('btnDownloadQr');
const modeNewTab = document.getElementById('modeNewTab');
const modeSameTab = document.getElementById('modeSameTab');
const historyBody = document.getElementById('historyBody');
const historyCount = document.getElementById('historyCount');
const historyTabs = document.getElementById('historyTabs');
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const hintLine = document.getElementById('hintLine');

let currentHost = '';
let currentTabUrl = '';
let disabledHosts = [];
let cleanTracking = true;
let currentHistory = [];
let currentLastScan = null;
let currentFilter = 'all';

function renderOpenMode(mode) {
  modeNewTab.classList.toggle('active', mode !== 'same_tab');
  modeSameTab.classList.toggle('active', mode === 'same_tab');
}

function renderSiteState() {
  if (!currentHost) { siteSection.style.display = 'none'; return; }
  siteSection.style.display = 'block';
  siteHostEl.textContent = currentHost;
  const muted = disabledHosts.includes(currentHost);
  siteMuteBtn.textContent = muted ? 'Paused on site' : 'Active on site';
  siteMuteBtn.classList.toggle('muted', muted);
}

function isValidHttpEndpoint(raw) {
  const s = String(raw || '').trim();
  if (!s) return true;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function removeHistoryItem(entry) {
  const next = currentHistory.filter((it) => it && it.raw !== entry.raw);
  chrome.storage.local.set({ history: next, lastScan: next[0] || null });
}

function renderHistory(history, lastScan) {
  currentHistory = Array.isArray(history) ? history : [];
  currentLastScan = lastScan || null;
  renderHistoryView(
    { historyBody, historyCount, historyTabs, clearHistoryBtn },
    { history: currentHistory, lastScan: currentLastScan, filter: currentFilter },
    removeHistoryItem
  );
}

function showPasteMessage(text, isError) {
  pasteSection.style.display = 'block';
  pasteBody.textContent = '';
  const el = document.createElement('div');
  el.className = isError ? 'paste-err' : 'paste-text';
  el.textContent = text;
  pasteBody.appendChild(el);
}

function showPasteResult(payload) {
  pasteSection.style.display = 'block';
  pasteBody.textContent = '';
  const card = document.createElement('div');
  card.className = 'paste-card';

  const top = document.createElement('div');
  top.className = 'paste-top';
  const txt = document.createElement('div');
  txt.className = payload.kind === 'blocked' ? 'paste-err' : 'paste-text';
  txt.textContent = payload.kind === 'blocked' ? `Blocked: ${payload.raw}` : payload.host + (payload.path || '');
  txt.title = payload.url || payload.raw;
  top.appendChild(txt);

  const bottom = document.createElement('div');
  bottom.className = 'hist-bottom';
  const secBtns = document.createElement('div');
  secBtns.className = 'hist-btns';
  const primarySlot = document.createElement('div');
  const copyVal = (payload.structured && (payload.structured.password || payload.structured.secret)) || payload.url || payload.raw;

  const copyBtn = document.createElement('button');
  copyBtn.type = 'button';
  copyBtn.className = 'hist-btn';
  copyBtn.textContent = 'Copy';
  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copyVal);
      copyBtn.textContent = 'Copied';
      setTimeout(() => { copyBtn.textContent = 'Copy'; }, 900);
    } catch (_) {}
  });
  secBtns.appendChild(copyBtn);

  if (payload.kind === 'url' && payload.url) {
    appendUrlActionButtons(secBtns, primarySlot, payload, card);
  }

  bottom.append(secBtns, primarySlot);
  card.append(top, bottom);
  pasteBody.appendChild(card);
}

async function decodeImageBlob(blob) {
  const bitmap = await createImageBitmap(blob);
  try {
    const qrs = await decodeQRsAsync(bitmap, bitmap.width, bitmap.height, { mayHaveAlpha: true });
    if (!qrs || qrs.length === 0) {
      showPasteMessage('No QR code found in pasted image', true);
      return;
    }
    const payload = classifyPayload(qrs[0].data, { cleanTracking });
    showPasteResult(payload);
    chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: qrs[0].data, source: 'paste', visited: false }, () => {
      if (chrome.runtime.lastError) return;
      chrome.storage.local.get({ history: [], lastScan: null }, (s) => renderHistory(s.history, s.lastScan));
    });
  } finally {
    bitmap.close();
  }
}

async function readClipboardImage() {
  if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
    showPasteMessage('Press Ctrl+V to paste an image', true);
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imgType = item.types.find((t) => t.startsWith('image/'));
      if (imgType) {
        await decodeImageBlob(await item.getType(imgType));
        return;
      }
    }
    showPasteMessage('No image in clipboard (use Win+Shift+S first)', true);
  } catch (_) {
    showPasteMessage('Press Ctrl+V to paste an image', true);
  }
}

function renderShareQr(text) {
  const val = String(text || '').trim();
  const ctx = qrGenCanvas.getContext('2d');
  ctx.clearRect(0, 0, qrGenCanvas.width, qrGenCanvas.height);
  if (!val || !window.QrCreator) return;
  try {
    window.QrCreator.render(
      { text: val, ecLevel: 'M', size: 152, fill: '#111827', background: '#ffffff', radius: 0.2, quiet: 2 },
      qrGenCanvas
    );
  } catch (_) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, qrGenCanvas.width, qrGenCanvas.height);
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
    currentTabUrl = tab.url;
    try {
      const u = new URL(tab.url);
      if (u.protocol === 'http:' || u.protocol === 'https:') currentHost = u.hostname.toLowerCase();
    } catch (_) {}
  }

  chrome.storage.local.get(
    { enabled: true, openMode: 'new_tab', cleanTracking: true, securityCheck: true, inspectLinks: false, headlessEndpoint: '', disabledHosts: [], history: [], lastScan: null },
    (res) => {
      enabledToggle.checked = res.enabled !== false;
      cleanTracking = res.cleanTracking !== false;
      cleanTrackingToggle.checked = cleanTracking;
      if (securityCheckToggle) securityCheckToggle.checked = res.securityCheck !== false;
      if (inspectLinksToggle) inspectLinksToggle.checked = res.inspectLinks === true;
      if (headlessEndpointInput) headlessEndpointInput.value = res.headlessEndpoint || '';
      disabledHosts = Array.isArray(res.disabledHosts) ? res.disabledHosts.map((h) => String(h).toLowerCase()) : [];
      renderOpenMode(res.openMode);
      renderSiteState();
      renderHistory(res.history, res.lastScan);
    }
  );
});

enabledToggle.addEventListener('change', () => chrome.storage.local.set({ enabled: enabledToggle.checked }));
cleanTrackingToggle.addEventListener('change', () => {
  cleanTracking = cleanTrackingToggle.checked;
  chrome.storage.local.set({ cleanTracking });
});
if (securityCheckToggle) {
  securityCheckToggle.addEventListener('change', () => {
    chrome.storage.local.set({ securityCheck: securityCheckToggle.checked });
  });
}
if (inspectLinksToggle) {
  inspectLinksToggle.addEventListener('change', () => {
    chrome.storage.local.set({ inspectLinks: inspectLinksToggle.checked });
  });
}
if (headlessEndpointInput) {
  headlessEndpointInput.addEventListener('change', () => {
    const val = headlessEndpointInput.value.trim();
    if (!isValidHttpEndpoint(val)) {
      headlessEndpointInput.style.borderColor = '#f28b82';
      headlessEndpointInput.title = 'Enter a valid http:// or https:// URL';
      return;
    }
    headlessEndpointInput.style.borderColor = '';
    headlessEndpointInput.title = '';
    chrome.storage.local.set({ headlessEndpoint: val });
  });
}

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
btnPaste.addEventListener('click', readClipboardImage);

document.addEventListener('paste', (e) => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      e.preventDefault();
      const file = item.getAsFile();
      if (file) decodeImageBlob(file);
      return;
    }
  }
});

btnToggleShare.addEventListener('click', () => {
  const open = sharePanel.style.display === 'none';
  sharePanel.style.display = open ? 'flex' : 'none';
  btnToggleShare.textContent = open ? 'Hide QR' : 'Show QR';
  if (open) {
    if (!qrGenInput.value) qrGenInput.value = currentTabUrl || '';
    renderShareQr(qrGenInput.value);
  }
});

qrGenInput.addEventListener('input', () => renderShareQr(qrGenInput.value));
btnResetShareUrl.addEventListener('click', () => {
  qrGenInput.value = currentTabUrl || '';
  renderShareQr(qrGenInput.value);
});
btnDownloadQr.addEventListener('click', () => {
  if (!qrGenCanvas.width) return;
  const a = document.createElement('a');
  a.href = qrGenCanvas.toDataURL('image/png');
  a.download = 'instantscan-qr.png';
  a.click();
});

[modeNewTab, modeSameTab].forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    renderOpenMode(mode);
    chrome.storage.local.set({ openMode: mode });
  });
});

if (historyTabs) {
  historyTabs.addEventListener('click', (e) => {
    const btn = e.target && e.target.closest ? e.target.closest('.hist-tab') : null;
    if (!btn || !btn.dataset.filter) return;
    currentFilter = btn.dataset.filter;
    renderHistory(currentHistory, currentLastScan);
  });
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || (!changes.history && !changes.lastScan)) return;
  const nextHist = changes.history ? changes.history.newValue : currentHistory;
  const nextLast = changes.lastScan ? changes.lastScan.newValue : currentLastScan;
  renderHistory(nextHist, nextLast);
});

clearHistoryBtn.addEventListener('click', () => {
  chrome.storage.local.set({ history: [], lastScan: null });
  renderHistory([], null);
});
