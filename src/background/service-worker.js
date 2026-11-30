'use strict';

importScripts('../../vendor/jsQR.js', '../shared/payload.js', '../shared/qr-decode.js');

const { classifyPayload } = self.InstantScanPayload;
const { decodeQRsAsync, scanViewportGrid } = self.InstantScanDecode;

const DEFAULT_SETTINGS = {
  enabled: true,
  openMode: 'new_tab', // 'new_tab' | 'same_tab'
  disabledHosts: [],
  history: [],
};

const MAX_HISTORY = 10;
const SHORT_CACHE_TTL_MS = 10 * 60 * 1000;
const shortUrlCache = new Map();

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.get(DEFAULT_SETTINGS, (items) => {
    chrome.storage.local.set({
      enabled: typeof items.enabled === 'boolean' ? items.enabled : true,
      openMode: items.openMode === 'same_tab' ? 'same_tab' : 'new_tab',
      disabledHosts: Array.isArray(items.disabledHosts) ? items.disabledHosts : [],
      history: Array.isArray(items.history) ? items.history : [],
    });
  });
});

async function appendScanHistory(payload) {
  if (!payload || !payload.raw || payload.kind === 'empty') return;
  const entry = {
    raw: payload.raw,
    url: payload.url || null,
    kind: payload.kind,
    label: payload.kind === 'url' ? payload.host + (payload.path || '') : payload.host || payload.raw,
    timestamp: Date.now(),
  };

  const stored = await chrome.storage.local.get({ history: [] });
  const prev = Array.isArray(stored.history) ? stored.history : [];
  const next = [entry, ...prev.filter((item) => item && item.raw !== entry.raw)].slice(0, MAX_HISTORY);

  await chrome.storage.local.set({
    lastScan: entry,
    history: next,
  });
}

async function fetchImageBlob(url) {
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
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'unsupported_scheme' };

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

async function captureTabBitmap(tab) {
  if (!tab || typeof tab.windowId !== 'number') throw new Error('no_tab');
  const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  const blob = await (await fetch(dataUrl)).blob();
  return createImageBitmap(blob);
}

async function handleScanVisibleTab(msg, sender) {
  const rect = msg.rect;
  const dpr = Math.max(0.5, Number(msg.dpr) || 1);
  if (!rect || rect.width < 12 || rect.height < 12) return { ok: false, error: 'bad_rect' };

  const bitmap = await captureTabBitmap(sender && sender.tab);
  try {
    const sx = Math.max(0, Math.floor(rect.left * dpr));
    const sy = Math.max(0, Math.floor(rect.top * dpr));
    const ex = Math.min(bitmap.width, Math.ceil((rect.left + rect.width) * dpr));
    const ey = Math.min(bitmap.height, Math.ceil((rect.top + rect.height) * dpr));
    const sw = ex - sx;
    const sh = ey - sy;
    if (sw < 16 || sh < 16) return { ok: false, error: 'out_of_viewport' };

    const cropCanvas = new OffscreenCanvas(sw, sh);
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });
    cropCtx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);

    const cursorCropX = typeof msg.cursorX === 'number' ? msg.cursorX * dpr - sx : undefined;
    const cursorCropY = typeof msg.cursorY === 'number' ? msg.cursorY * dpr - sy : undefined;
    const qrs = await decodeQRsAsync(cropCanvas, sw, sh, {
      cursorX: cursorCropX,
      cursorY: cursorCropY,
      mayHaveAlpha: false,
    });

    return { ok: true, viewportOffset: { x: sx / dpr, y: sy / dpr }, dpr, qrs };
  } finally {
    bitmap.close();
  }
}

async function handleScanViewportAll(msg, sender) {
  const dpr = Math.max(0.5, Number(msg.dpr) || 1);
  const bitmap = await captureTabBitmap(sender && sender.tab);
  try {
    const qrs = await scanViewportGrid(bitmap, bitmap.width, bitmap.height);
    const scalePt = (p) => ({ x: p.x / dpr, y: p.y / dpr });
    return {
      ok: true,
      dpr,
      qrs: qrs.map((q) => ({
        data: q.data,
        corners: {
          topLeft: scalePt(q.corners.topLeft),
          topRight: scalePt(q.corners.topRight),
          bottomRight: scalePt(q.corners.bottomRight),
          bottomLeft: scalePt(q.corners.bottomLeft),
        },
      })),
    };
  } finally {
    bitmap.close();
  }
}

async function resolveFinalHttpUrl(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    let res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      credentials: 'omit',
      signal: controller.signal,
    });
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, {
        method: 'GET',
        redirect: 'follow',
        credentials: 'omit',
        signal: controller.signal,
      });
    }
    const finalUrl = res.url || url;
    if (res.body && typeof res.body.cancel === 'function') {
      res.body.cancel().catch(() => {});
    }
    return { finalUrl, blocked: false };
  } catch (err) {
    try {
      const probe = await fetch(url, {
        method: 'HEAD',
        redirect: 'manual',
        credentials: 'omit',
        signal: controller.signal,
      });
      if (probe.type === 'opaqueredirect') return { finalUrl: url, blocked: true };
    } catch (_) {}
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function handleResolveShortUrl(msg) {
  const startRaw = String(msg.url || '').trim();
  const initial = classifyPayload(startRaw);
  if (initial.kind !== 'url' || !initial.url) return { ok: false, error: 'invalid_url' };

  const cached = shortUrlCache.get(initial.url);
  if (cached && Date.now() - cached.ts < SHORT_CACHE_TTL_MS) return cached.data;

  const { finalUrl, blocked } = await resolveFinalHttpUrl(initial.url);
  const finalPayload = classifyPayload(finalUrl);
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
  shortUrlCache.set(initial.url, { ts: Date.now(), data: result });
  return result;
}

async function handleOpenLink(msg, sender) {
  const payload = classifyPayload(msg.raw);
  if (payload.kind !== 'url' || !payload.url) return { ok: false, error: 'not_navigable_url' };

  await appendScanHistory(payload);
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

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  const handlers = {
    SCAN_IMAGE_URL: () => handleScanImageUrl(msg),
    SCAN_VISIBLE_TAB: () => handleScanVisibleTab(msg, sender),
    SCAN_VIEWPORT_ALL: () => handleScanViewportAll(msg, sender),
    RESOLVE_SHORT_URL: () => handleResolveShortUrl(msg),
    OPEN_QR_LINK: () => handleOpenLink(msg, sender),
  };

  if (handlers[msg.type]) {
    handlers[msg.type]()
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err && err.message ? err.message : err) }));
    return true;
  }

  if (msg.type === 'RECORD_SCAN') {
    const payload = classifyPayload(msg.raw);
    if (!payload.raw) {
      sendResponse({ ok: false });
      return false;
    }
    appendScanHistory(payload)
      .then(() => sendResponse({ ok: true }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
