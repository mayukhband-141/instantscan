'use strict';

const { classifyPayload } = window.InstantScanPayload;
const { decodeQRsAsync } = window.InstantScanDecode;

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
const clearHistoryBtn = document.getElementById('clearHistoryBtn');
const hintLine = document.getElementById('hintLine');

let currentHost = '';
let currentTabUrl = '';
let disabledHosts = [];
let cleanTracking = true;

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
      const headlessBtn = document.createElement('button');
      headlessBtn.type = 'button';
      headlessBtn.className = 'hist-btn';
      headlessBtn.textContent = 'Sandbox';
      headlessBtn.title = `Open with Headless Browser: ${item.url}`;
      headlessBtn.addEventListener('click', () => {
        chrome.tabs.create({ url: `${chrome.runtime.getURL('viewer/headless-viewer.html')}?url=${encodeURIComponent(item.url)}`, active: true });
      });
      btns.appendChild(headlessBtn);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'hist-btn primary';
      openBtn.textContent = 'Open';
      openBtn.title = item.url;
      openBtn.addEventListener('click', () => chrome.tabs.create({ url: item.url, active: true }));
      btns.appendChild(openBtn);
    }

    row.append(txt, btns);
    historyBody.appendChild(row);
  }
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

  const txt = document.createElement('div');
  txt.className = payload.kind === 'blocked' ? 'paste-err' : 'paste-text';
  txt.textContent = payload.kind === 'blocked' ? `Blocked: ${payload.raw}` : payload.host + (payload.path || '');
  txt.title = payload.url || payload.raw;

  const btns = document.createElement('div');
  btns.className = 'hist-btns';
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
  btns.appendChild(copyBtn);

  if (payload.kind === 'url' && payload.url) {
    const headlessBtn = document.createElement('button');
    headlessBtn.type = 'button';
    headlessBtn.className = 'hist-btn';
    headlessBtn.textContent = 'Sandbox';
    headlessBtn.title = `Open with Headless Browser: ${payload.url}`;
    headlessBtn.addEventListener('click', () => {
      chrome.tabs.create({ url: `${chrome.runtime.getURL('viewer/headless-viewer.html')}?url=${encodeURIComponent(payload.url)}`, active: true });
    });
    btns.appendChild(headlessBtn);

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'hist-btn primary';
    openBtn.textContent = 'Open';
    openBtn.title = payload.url;
    openBtn.addEventListener('click', () => chrome.tabs.create({ url: payload.url, active: true }));
    btns.appendChild(openBtn);
  }

  card.append(txt, btns);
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
    chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: qrs[0].data }, () => {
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
    { enabled: true, openMode: 'new_tab', cleanTracking: true, securityCheck: true, inspectLinks: true, headlessEndpoint: '', disabledHosts: [], history: [], lastScan: null },
    (res) => {
      enabledToggle.checked = res.enabled !== false;
      cleanTracking = res.cleanTracking !== false;
      cleanTrackingToggle.checked = cleanTracking;
      if (securityCheckToggle) securityCheckToggle.checked = res.securityCheck !== false;
      if (inspectLinksToggle) inspectLinksToggle.checked = res.inspectLinks !== false;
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
    chrome.storage.local.set({ headlessEndpoint: headlessEndpointInput.value.trim() });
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

clearHistoryBtn.addEventListener('click', () => {
  chrome.storage.local.set({ history: [], lastScan: null });
  renderHistory([], null);
});
