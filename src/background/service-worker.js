'use strict';

importScripts('../../vendor/jsQR.js', '../shared/payload.js', '../shared/history.js', '../shared/qr-decode.js', '../shared/url-dl-model.js', './security-analyzer.js', './tab-capture.js');

const { classifyPayload } = self.InstantScanPayload;
const { mergeHistoryEntry, MAX_HISTORY } = self.InstantScanHistory;
const { decodeQRsAsync } = self.InstantScanDecode;
const { analyzeUrlSecurity } = self.InstantScanSecurity;
const {
  captureTabBitmap,
  handleScanVisibleTab,
  handleScanViewportAll,
  handleOpenTabSnip,
  handleGetSnipCapture,
  handleLocatePdfQrs,
  handleScanPdfTab,
  handleCommand,
} = self.InstantScanCapture;

const DEFAULT_SETTINGS = {
  enabled: true,
  openMode: 'new_tab',
  cleanTracking: true,
  securityCheck: true,
  inspectLinks: false,
  headlessEndpoint: '',
  disabledHosts: [],
  history: [],
};

const SHORT_CACHE_TTL_MS = 10 * 60 * 1000;
const shortUrlCache = new Map();
const faviconCache = new Map();

function registerContextMenu() {
  if (!chrome.contextMenus) return;
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'instantscan-image',
      title: 'Scan QR code in image',
      contexts: ['image'],
    });
  });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    chrome.storage.local.set({
      enabled: typeof items.enabled === 'boolean' ? items.enabled : true,
      openMode: items.openMode === 'same_tab' ? 'same_tab' : 'new_tab',
      cleanTracking: items.cleanTracking !== false,
      securityCheck: items.securityCheck !== false,
      inspectLinks: items.inspectLinks === true,
      headlessEndpoint: typeof items.headlessEndpoint === 'string' ? items.headlessEndpoint : '',
      disabledHosts: Array.isArray(items.disabledHosts) ? items.disabledHosts : [],
      history: Array.isArray(items.history) ? items.history : [],
    });
  });
  registerContextMenu();
});

async function getCleanSetting() {
  const res = await chrome.storage.local.get({ cleanTracking: true });
  return res.cleanTracking !== false;
}

async function appendScanHistory(payload, opts) {
  if (!payload || !payload.raw || payload.kind === 'empty') return;
  const stored = await chrome.storage.local.get({ history: [] });
  const { entry, history } = mergeHistoryEntry(stored.history, payload, { ...(opts || {}), maxItems: MAX_HISTORY });
  if (!entry) return;
  await chrome.storage.local.set({ lastScan: entry, history });
}

async function fetchImageBlob(url) {
  if (/^data:/i.test(url)) {
    const res = await fetch(url);
    return res.blob();
  }
  let res;
  try {
    res = await fetch(url, { credentials: 'include' });
    if (!res.ok) res = await fetch(url, { credentials: 'omit' });
  } catch (_) {
    res = await fetch(url, { credentials: 'omit' });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.blob();
}

async function handleScanImageUrl(msg) {
  const url = String(msg.url || '');
  if (!/^(https?:|data:image\/)/i.test(url)) return { ok: false, error: 'unsupported_scheme' };

  const blob = await fetchImageBlob(url);
  const mime = (blob.type || '').toLowerCase();
  if (mime.includes('svg') || /\.svg(?:$|[?#])/i.test(url)) {
    return { ok: true, isSvg: true, svgText: await blob.text() };
  }

  const bitmap = await createImageBitmap(blob);
  try {
    const cursorX = typeof msg.cursorRatioX === 'number' ? msg.cursorRatioX * bitmap.width : msg.cursorX;
    const cursorY = typeof msg.cursorRatioY === 'number' ? msg.cursorRatioY * bitmap.height : msg.cursorY;
    const qrs = await decodeQRsAsync(bitmap, bitmap.width, bitmap.height, {
      cursorX,
      cursorY,
      mayHaveAlpha: !mime.includes('jpeg') && !mime.includes('jpg'),
    });
    return { ok: true, width: bitmap.width, height: bitmap.height, qrs };
  } finally {
    bitmap.close();
  }
}

async function resolveFinalHttpUrl(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    let res = await fetch(url, { method: 'HEAD', redirect: 'follow', credentials: 'omit', signal: controller.signal });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, { method: 'GET', redirect: 'follow', credentials: 'omit', signal: controller.signal });
    }
    const finalUrl = res.url || url;
    if (res.body && typeof res.body.cancel === 'function') res.body.cancel().catch(() => {});
    return { finalUrl, blocked: false };
  } catch (err) {
    try {
      const probe = await fetch(url, { method: 'HEAD', redirect: 'manual', credentials: 'omit', signal: controller.signal });
      if (probe.type === 'opaqueredirect') return { finalUrl: url, blocked: true };
    } catch (_) {}
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function handleResolveShortUrl(msg) {
  const cleanTracking = await getCleanSetting();
  const initial = classifyPayload(String(msg.url || '').trim(), { cleanTracking });
  if (initial.kind !== 'url' || !initial.url) return { ok: false, error: 'invalid_url' };

  const cacheKey = `${cleanTracking ? '1' : '0'}|${initial.url}`;
  const cached = shortUrlCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SHORT_CACHE_TTL_MS) return cached.data;

  const { finalUrl, blocked } = await resolveFinalHttpUrl(initial.url);
  const finalPayload = classifyPayload(finalUrl, { cleanTracking });
  const result = {
    ok: true,
    changed: blocked || finalUrl !== initial.url,
    blocked: blocked || finalPayload.kind === 'blocked',
    finalUrl: finalPayload.url,
    finalHost: finalPayload.host,
    finalPath: finalPayload.path,
    warnings: finalPayload.warnings || [],
  };

  if (shortUrlCache.size >= 100) shortUrlCache.clear();
  shortUrlCache.set(cacheKey, { ts: Date.now(), data: result });
  return result;
}

let defaultFaviconB64 = null;

async function fetchFaviconBase64(pageUrl) {
  const favUrl = `${chrome.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(pageUrl)}&size=32`;
  const res = await fetch(favUrl);
  if (!res.ok) return null;
  const buf = new Uint8Array(await res.arrayBuffer());
  if (buf.length < 20) return null;
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin);
}

async function handleGetFavicon(msg) {
  const urlStr = String(msg.url || '');
  let origin;
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return { ok: false };
    origin = u.origin;
  } catch (_) {
    return { ok: false };
  }

  if (faviconCache.has(origin)) return faviconCache.get(origin);
  try {
    if (defaultFaviconB64 === null) {
      defaultFaviconB64 = (await fetchFaviconBase64('https://nonexistent-fallback-probe.invalid')) || '';
    }
    const b64 = await fetchFaviconBase64(origin);
    if (!b64 || b64 === defaultFaviconB64) {
      const miss = { ok: false };
      faviconCache.set(origin, miss);
      return miss;
    }
    const out = { ok: true, dataUrl: `data:image/png;base64,${b64}` };
    if (faviconCache.size >= 100) faviconCache.clear();
    faviconCache.set(origin, out);
    return out;
  } catch (_) {
    return { ok: false };
  }
}

async function handleOpenLink(msg, sender) {
  const cleanTracking = await getCleanSetting();
  const payload = classifyPayload(msg.raw, { cleanTracking });
  if (payload.kind !== 'url' || !payload.url) return { ok: false, error: 'not_navigable_url' };

  await appendScanHistory(payload, { visited: true, source: typeof msg.source === 'string' ? msg.source : 'qr' });
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const openerTabId = sender && sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : undefined;

  if (msg.backgroundTab) {
    await chrome.tabs.create({ url: payload.url, active: false, openerTabId });
    return { ok: true, mode: 'background_tab' };
  }
  if (stored.openMode === 'same_tab' && openerTabId !== undefined) {
    await chrome.tabs.update(openerTabId, { url: payload.url });
    return { ok: true, mode: 'same_tab' };
  }
  await chrome.tabs.create({ url: payload.url, active: true, openerTabId });
  return { ok: true, mode: 'new_tab' };
}

const securityCache = new Map();
const SECURITY_CACHE_TTL_MS = 10 * 60 * 1000;

async function handleCheckLinkSecurity(msg) {
  const cleanTracking = await getCleanSetting();
  const payload = classifyPayload(String(msg.url || msg.raw || '').trim(), { cleanTracking });
  if (payload.kind !== 'url' || !payload.url) return { ok: false, error: 'invalid_url' };

  const source = msg.source === 'link' ? 'link' : msg.source === 'qr' ? 'qr' : 'viewer';
  const cacheKey = `${source === 'link' ? 'link' : 'full'}:${payload.url}`;
  const cached = securityCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < SECURITY_CACHE_TTL_MS) return { ok: true, report: cached.report };

  const report = await analyzeUrlSecurity(payload.url, payload, { source });
  if (!report) return { ok: false, error: 'analysis_failed' };
  if (securityCache.size >= 150) securityCache.clear();
  securityCache.set(cacheKey, { ts: Date.now(), report });
  return { ok: true, report };
}

async function handleOpenHeadlessLink(msg, sender) {
  const cleanTracking = await getCleanSetting();
  const payload = classifyPayload(String(msg.url || msg.raw || '').trim(), { cleanTracking });
  if (payload.kind !== 'url' || !payload.url) return { ok: false, error: 'not_navigable_url' };

  const isQr = msg.recordHistory === true;
  if (isQr) await appendScanHistory(payload, { visited: true, source: typeof msg.source === 'string' ? msg.source : 'preview' });
  const openerTabId = sender && sender.tab && typeof sender.tab.id === 'number' ? sender.tab.id : undefined;
  const viewerUrl = `${chrome.runtime.getURL('viewer/headless-viewer.html')}?url=${encodeURIComponent(payload.url)}${isQr ? '&qr=1' : ''}`;
  await chrome.tabs.create({ url: viewerUrl, active: !msg.backgroundTab, openerTabId });
  return { ok: true, mode: 'headless_viewer' };
}

async function handleFetchHeadlessPreview(msg) {
  const cleanTracking = await getCleanSetting();
  const payload = classifyPayload(String(msg.url || '').trim(), { cleanTracking });
  if (payload.kind !== 'url' || !payload.url) return { ok: false, error: 'invalid_url' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(payload.url, {
      method: 'GET',
      redirect: 'follow',
      credentials: 'omit',
      signal: controller.signal,
    });
    const finalUrl = res.url || payload.url;
    const contentType = res.headers.get('content-type') || 'text/plain';
    const serverHeader = res.headers.get('server') || '';
    const cspHeader = res.headers.get('content-security-policy') || '';
    const xfoHeader = res.headers.get('x-frame-options') || '';
    const contentLen = Number(res.headers.get('content-length') || 0) || 0;
    const isTextLike = /(?:^text\/|html|xhtml|xml|json|javascript|svg)/i.test(contentType);

    if (!isTextLike) {
      if (res.body) res.body.cancel().catch(() => {});
      return {
        ok: true,
        status: res.status,
        statusText: res.statusText || '',
        finalUrl,
        redirected: finalUrl !== payload.url,
        contentType,
        headers: { server: serverHeader, csp: cspHeader, xfo: xfoHeader },
        isBinary: true,
        byteLength: contentLen,
        html: '',
      };
    }

    const reader = res.body ? res.body.getReader() : null;
    const chunks = [];
    let total = 0;
    const MAX_BYTES = 512 * 1024;
    if (reader) {
      while (total < MAX_BYTES) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        total += value.byteLength;
      }
      reader.cancel().catch(() => {});
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) { merged.set(c, offset); offset += c.byteLength; }
    const html = new TextDecoder('utf-8', { fatal: false }).decode(merged);
    return {
      ok: true,
      status: res.status,
      statusText: res.statusText || '',
      finalUrl,
      redirected: finalUrl !== payload.url,
      contentType,
      headers: { server: serverHeader, csp: cspHeader, xfo: xfoHeader },
      html,
    };
  } finally {
    clearTimeout(timer);
  }
}

if (chrome.contextMenus) {
  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (info.menuItemId !== 'instantscan-image' || !info.srcUrl || !tab || typeof tab.id !== 'number') return;
    const sendToTab = async (payload) => {
      try {
        await chrome.tabs.sendMessage(tab.id, payload, typeof info.frameId === 'number' ? { frameId: info.frameId } : undefined);
        return true;
      } catch (_) {
        try {
          await chrome.tabs.sendMessage(tab.id, payload);
          return true;
        } catch (__) {
          return false;
        }
      }
    };

    try {
      const res = await handleScanImageUrl({ url: info.srcUrl });
      if (res && res.ok && res.isSvg && res.svgText) {
        await sendToTab({ type: 'SHOW_CONTEXT_SVG', svgText: res.svgText, srcUrl: info.srcUrl });
        return;
      }
      if (res && res.ok && Array.isArray(res.qrs) && res.qrs.length > 0) {
        const shown = await sendToTab({
          type: 'SHOW_CONTEXT_RESULT',
          qrs: res.qrs,
          width: res.width,
          height: res.height,
          srcUrl: info.srcUrl,
        });
        if (!shown) {
          const cleanTracking = await getCleanSetting();
          const p = classifyPayload(res.qrs[0].data, { cleanTracking });
          const willOpen = p.kind === 'url' && p.url;
          await appendScanHistory(p, { visited: Boolean(willOpen), source: 'context' });
          if (willOpen) {
            await chrome.tabs.create({ url: p.url, active: true, openerTabId: tab.id });
          }
        }
        return;
      }
    } catch (_) {}

    await sendToTab({ type: 'SHOW_CONTEXT_EMPTY' });
  });
}

if (chrome.commands) {
  chrome.commands.onCommand.addListener((command) => {
    handleCommand(command).catch(() => {});
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string' || msg.target === 'offscreen') return false;

  const handlers = {
    SCAN_IMAGE_URL: () => handleScanImageUrl(msg),
    SCAN_VISIBLE_TAB: () => handleScanVisibleTab(msg, sender),
    SCAN_VIEWPORT_ALL: () => handleScanViewportAll(msg, sender),
    OPEN_TAB_SNIP: () => handleOpenTabSnip(msg),
    GET_SNIP_CAPTURE: async () => handleGetSnipCapture(),
    LOCATE_PDF_QRS: () => handleLocatePdfQrs(msg, sender),
    SCAN_PDF_TAB: async () => {
      const res = await handleScanPdfTab(msg, sender);
      if (res && res.ok && Array.isArray(res.qrs) && res.qrs.length > 0) {
        const cleanTracking = await getCleanSetting();
        for (const q of res.qrs) {
          if (q && q.data) await appendScanHistory(classifyPayload(q.data, { cleanTracking }), { visited: false, source: 'pdf' });
        }
      }
      return res;
    },
    RESOLVE_SHORT_URL: () => handleResolveShortUrl(msg),
    GET_FAVICON: () => handleGetFavicon(msg),
    OPEN_QR_LINK: () => handleOpenLink(msg, sender),
    CHECK_LINK_SECURITY: () => handleCheckLinkSecurity(msg),
    OPEN_HEADLESS_LINK: () => handleOpenHeadlessLink(msg, sender),
    FETCH_HEADLESS_PREVIEW: () => handleFetchHeadlessPreview(msg),
  };

  if (handlers[msg.type]) {
    handlers[msg.type]()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'RECORD_SCAN') {
    getCleanSetting()
      .then((cleanTracking) => {
        const payload = classifyPayload(msg.raw, { cleanTracking });
        if (!payload.raw || payload.kind === 'empty') return false;
        const opts = {
          visited: msg.visited === true,
          source: typeof msg.source === 'string' ? msg.source : 'qr',
        };
        return appendScanHistory(payload, opts).then(() => true);
      })
      .then((ok) => sendResponse({ ok }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
