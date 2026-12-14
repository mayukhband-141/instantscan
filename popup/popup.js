'use strict';

const { classifyPayload } = window.InstantScanPayload;
const { appendUrlActionButtons, renderHistoryView } = window.InstantScanPopupHistory;
const { showScanMessage, showScanResults, decodePdfSource, decodeImageBlob, readClipboardImage } = window.InstantScanPopupScan;

const enabledToggle = document.getElementById('enabledToggle');
const cleanTrackingToggle = document.getElementById('cleanTrackingToggle');
const securityCheckToggle = document.getElementById('securityCheckToggle');
const inspectLinksToggle = document.getElementById('inspectLinksToggle');
const headlessEndpointInput = document.getElementById('headlessEndpointInput');
const siteSection = document.getElementById('siteSection');
const siteHostEl = document.getElementById('siteHost');
const siteMuteBtn = document.getElementById('siteMuteBtn');
const fileAccessSection = document.getElementById('fileAccessSection');
const btnEnableFileAccess = document.getElementById('btnEnableFileAccess');
const btnOpenSnipPage = document.getElementById('btnOpenSnipPage');
const pdfSection = document.getElementById('pdfSection');
const btnScanPdfNow = document.getElementById('btnScanPdfNow');
const btnSpotlight = document.getElementById('btnSpotlight');
const btnSnip = document.getElementById('btnSnip');
const btnPaste = document.getElementById('btnPaste');
const btnPickFile = document.getElementById('btnPickFile');
const pasteSection = document.getElementById('pasteSection');
const scanResultLabel = document.getElementById('scanResultLabel');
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
let fileAccessAllowed = true;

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

function refreshHistoryFromStorage() {
  chrome.storage.local.get({ history: [], lastScan: null }, (s) => renderHistory(s.history, s.lastScan));
}

const scanCtx = {
  els: { pasteSection, scanResultLabel, pasteBody },
  getCleanTracking: () => cleanTracking,
  refreshHistory: refreshHistoryFromStorage,
};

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

function isFileUrl(url) {
  return /^file:\/\//i.test(String(url || ''));
}

function isPdfUrl(url) {
  return /\.pdf(?:$|[?#])/i.test(String(url || ''));
}

async function scanActiveTabInPopup(triggerBtn, tab) {
  const prevHtml = triggerBtn ? triggerBtn.innerHTML : '';
  if (triggerBtn) {
    triggerBtn.disabled = true;
    triggerBtn.textContent = 'Scanning…';
  }
  const pdfTab = isPdfUrl(tab && tab.url);
  const src = pdfTab ? 'pdf' : 'capture';
  const label = pdfTab ? 'PDF Scan' : 'Page Scan';

  try {
    if (pdfTab && tab && tab.url) {
      if (isFileUrl(tab.url) && !fileAccessAllowed) {
        if (fileAccessSection) fileAccessSection.style.display = 'block';
        showScanMessage(scanCtx.els, 'Enable "Allow access to file URLs" or click Open File Scanner to drop this PDF directly.', true, label);
        return;
      }
      try {
        await decodePdfSource({ url: tab.url }, label, scanCtx, (p, tot) => {
          if (triggerBtn) triggerBtn.textContent = tot > 1 ? `Page ${p}/${tot}` : 'Scanning…';
        });
        return;
      } catch (_) {
        // Fallback to screenshot capture for auth-gated or dynamically streamed PDFs
      }
    }

    const res = await chrome.runtime.sendMessage({
      type: 'SCAN_VIEWPORT_ALL',
      tabId: tab && tab.id,
      dpr: window.devicePixelRatio || 1,
    });
    if (!res || !res.ok) {
      if (tab && isFileUrl(tab.url)) {
        if (fileAccessSection) fileAccessSection.style.display = 'block';
        showScanMessage(scanCtx.els, 'Browser blocked file:// access — click "Enable File Access" or "Open File Scanner".', true, label);
      } else {
        showScanMessage(scanCtx.els, 'Could not capture this browser page — try File Scanner.', true, label);
      }
      return;
    }
    const qrs = Array.isArray(res.qrs) ? res.qrs : [];
    if (qrs.length === 0) {
      showScanMessage(scanCtx.els, 'No QR found in visible view — try Snip to select closely.', true, label);
      return;
    }
    const payloads = qrs.map((q) => classifyPayload(q.data, { cleanTracking }));
    showScanResults(scanCtx.els, payloads, `${label} (${payloads.length})`);
    for (const q of qrs) {
      chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: q.data, source: src, visited: false });
    }
    setTimeout(refreshHistoryFromStorage, 120);
  } catch (_) {
    showScanMessage(scanCtx.els, 'Scan unavailable on this tab — try Snip or File.', true, label);
  } finally {
    if (triggerBtn) {
      triggerBtn.disabled = false;
      triggerBtn.innerHTML = prevHtml;
    }
  }
}

async function triggerActiveTabAction(type) {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || typeof tab.id !== 'number') return;

  if (type === 'TRIGGER_SPOTLIGHT' && isPdfUrl(tab.url)) {
    await scanActiveTabInPopup(btnSpotlight, tab);
    return;
  }

  if (type === 'TRIGGER_SNIP' && isPdfUrl(tab.url)) {
    if (isFileUrl(tab.url) && !fileAccessAllowed) {
      if (fileAccessSection) fileAccessSection.style.display = 'block';
      chrome.tabs.create({ url: chrome.runtime.getURL('viewer/tab-snip.html') });
      return;
    }
    chrome.tabs.create({ url: `${chrome.runtime.getURL('viewer/tab-snip.html')}?pdf=${encodeURIComponent(tab.url)}` });
    window.close();
    return;
  }

  try {
    await chrome.tabs.sendMessage(tab.id, { type });
    window.close();
  } catch (_) {
    if (type === 'TRIGGER_SPOTLIGHT') {
      await scanActiveTabInPopup(btnSpotlight, tab);
    } else if (type === 'TRIGGER_SNIP') {
      const res = await chrome.runtime.sendMessage({ type: 'OPEN_TAB_SNIP', tabId: tab.id }).catch(() => null);
      if (res && res.ok) {
        window.close();
      } else {
        if (isFileUrl(tab.url) && fileAccessSection) fileAccessSection.style.display = 'block';
        hintLine.textContent = isFileUrl(tab.url)
          ? 'Enable "Allow access to file URLs" or use Open File Scanner'
          : 'Unavailable on this browser page';
      }
    }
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

    const checkFile = isFileUrl(tab.url);
    const checkPdf = isPdfUrl(tab.url);
    if (chrome.extension && typeof chrome.extension.isAllowedFileSchemeAccess === 'function') {
      chrome.extension.isAllowedFileSchemeAccess((allowed) => {
        fileAccessAllowed = Boolean(allowed);
        if (checkFile && !allowed) {
          if (fileAccessSection) fileAccessSection.style.display = 'block';
        } else if (checkPdf && pdfSection) {
          pdfSection.style.display = 'block';
        }
      });
    } else if (checkPdf && pdfSection) {
      pdfSection.style.display = 'block';
    }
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
btnPaste.addEventListener('click', () => readClipboardImage(scanCtx));
if (btnScanPdfNow) {
  btnScanPdfNow.addEventListener('click', async () => {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tabs && tabs[0]) await scanActiveTabInPopup(btnScanPdfNow, tabs[0]);
  });
}
if (btnEnableFileAccess) {
  btnEnableFileAccess.addEventListener('click', () => {
    chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
  });
}
if (btnOpenSnipPage) {
  btnOpenSnipPage.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('viewer/tab-snip.html') });
  });
}
if (btnPickFile) {
  btnPickFile.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('viewer/tab-snip.html') });
  });
}

document.body.addEventListener('dragover', (e) => {
  e.preventDefault();
  document.body.classList.add('drag-over');
});
document.body.addEventListener('dragleave', () => document.body.classList.remove('drag-over'));
document.body.addEventListener('drop', (e) => {
  e.preventDefault();
  document.body.classList.remove('drag-over');
  const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
  if (file) decodeImageBlob(file, 'context', scanCtx);
});

document.addEventListener('paste', (e) => {
  const items = e.clipboardData && e.clipboardData.items;
  if (!items) return;
  for (const item of items) {
    if (item.type && item.type.startsWith('image/')) {
      e.preventDefault();
      const file = item.getAsFile();
      if (file) decodeImageBlob(file, 'paste', scanCtx);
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
