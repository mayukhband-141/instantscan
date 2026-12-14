(function (root) {
  'use strict';

  const { decodeQRsAsync, scanViewportGrid } = root.InstantScanDecode || {};
  const OFFSCREEN_PATH = 'offscreen/pdf-offscreen.html';
  const PDF_CACHE_TTL_MS = 5 * 60 * 1000;
  const pdfScanCache = new Map();
  let offscreenCreating = null;
  let pendingSnip = null;

  async function getActiveTab(tabId) {
    if (typeof tabId === 'number') {
      try {
        return await chrome.tabs.get(tabId);
      } catch (_) {}
    }
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return (tabs && tabs[0]) || null;
  }

  async function captureTabDataUrl(tab) {
    if (!tab || typeof tab.windowId !== 'number') throw new Error('no_tab');
    return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  }

  async function captureTabBitmap(tab) {
    const dataUrl = await captureTabDataUrl(tab);
    const blob = await (await fetch(dataUrl)).blob();
    return createImageBitmap(blob);
  }

  async function handleScanVisibleTab(msg, sender) {
    const rect = msg.rect;
    const dpr = Math.max(0.5, Number(msg.dpr) || 1);
    if (!rect || rect.width < 12 || rect.height < 12) return { ok: false, error: 'bad_rect' };

    const tab = (sender && sender.tab) || (await getActiveTab(msg.tabId));
    const bitmap = await captureTabBitmap(tab);
    try {
      const sx = Math.max(0, Math.floor(rect.left * dpr));
      const sy = Math.max(0, Math.floor(rect.top * dpr));
      const ex = Math.min(bitmap.width, Math.ceil((rect.left + rect.width) * dpr));
      const ey = Math.min(bitmap.height, Math.ceil((rect.top + rect.height) * dpr));
      const sw = ex - sx, sh = ey - sy;
      if (sw < 16 || sh < 16) return { ok: false, error: 'out_of_viewport' };

      const cropCanvas = new OffscreenCanvas(sw, sh);
      cropCanvas.getContext('2d', { willReadFrequently: true }).drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);

      const qrs = await decodeQRsAsync(cropCanvas, sw, sh, {
        cursorX: typeof msg.cursorX === 'number' ? msg.cursorX * dpr - sx : undefined,
        cursorY: typeof msg.cursorY === 'number' ? msg.cursorY * dpr - sy : undefined,
        mayHaveAlpha: false,
      });
      return { ok: true, viewportOffset: { x: sx / dpr, y: sy / dpr }, dpr, qrs };
    } finally {
      bitmap.close();
    }
  }

  async function handleScanViewportAll(msg, sender) {
    const dpr = Math.max(0.5, Number(msg.dpr) || 1);
    const tab = (sender && sender.tab) || (await getActiveTab(msg.tabId));
    const bitmap = await captureTabBitmap(tab);
    try {
      const qrs = await scanViewportGrid(bitmap, bitmap.width, bitmap.height);
      const scalePt = (p) => ({ x: p.x / dpr, y: p.y / dpr });
      return {
        ok: true,
        dpr,
        url: tab ? tab.url : '',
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

  async function handleOpenTabSnip(msg) {
    const tab = await getActiveTab(msg && msg.tabId);
    if (!tab) return { ok: false, error: 'no_tab' };
    const dataUrl = await captureTabDataUrl(tab);
    pendingSnip = {
      dataUrl,
      sourceUrl: tab.url || '',
      title: tab.title || '',
      createdAt: Date.now(),
    };
    const autoFlag = msg && msg.autoScan ? '?auto=1' : '';
    await chrome.tabs.create({
      url: `${chrome.runtime.getURL('viewer/tab-snip.html')}${autoFlag}`,
      active: true,
      openerTabId: typeof tab.id === 'number' ? tab.id : undefined,
    });
    return { ok: true };
  }

  function handleGetSnipCapture() {
    if (!pendingSnip || Date.now() - pendingSnip.createdAt > 180000) {
      pendingSnip = null;
      return { ok: false, error: 'expired' };
    }
    const out = pendingSnip;
    pendingSnip = null;
    return { ok: true, ...out };
  }

  async function handleCommand(command) {
    const tab = await getActiveTab();
    if (!tab || typeof tab.id !== 'number') return;
    const msgType = command === 'snip-scan' ? 'TRIGGER_SNIP' : command === 'spotlight-scan' ? 'TRIGGER_SPOTLIGHT' : '';
    if (!msgType) return;

    if (/\.pdf(?:$|[?#])/i.test(tab.url || '')) {
      const auto = msgType === 'TRIGGER_SPOTLIGHT' ? '&auto=1' : '';
      await chrome.tabs.create({
        url: `${chrome.runtime.getURL('viewer/tab-snip.html')}?pdf=${encodeURIComponent(tab.url)}${auto}`,
        active: true,
        openerTabId: tab.id,
      });
      return;
    }

    try {
      await chrome.tabs.sendMessage(tab.id, { type: msgType });
    } catch (_) {
      try {
        await handleOpenTabSnip({ tabId: tab.id, autoScan: msgType === 'TRIGGER_SPOTLIGHT' });
      } catch (__) {}
    }
  }

  async function ensureOffscreenPdfDoc() {
    if (!chrome.offscreen) throw new Error('offscreen_unsupported');
    const url = chrome.runtime.getURL(OFFSCREEN_PATH);
    if (typeof chrome.runtime.getContexts === 'function') {
      const existing = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [url],
      });
      if (existing.length > 0) return;
    }
    if (offscreenCreating) {
      await offscreenCreating;
      return;
    }
    offscreenCreating = chrome.offscreen.createDocument({
      url: OFFSCREEN_PATH,
      reasons: ['WORKERS'],
      justification: 'Render PDF pages at high DPI to decode embedded QR codes.',
    });
    try {
      await offscreenCreating;
    } finally {
      offscreenCreating = null;
    }
  }

  async function handleScanPdfTab(msg, sender) {
    const pdfUrl = String((msg && msg.url) || (sender && sender.tab && sender.tab.url) || '').trim();
    if (!/^(https?|file):\/\//i.test(pdfUrl)) return { ok: false, error: 'unsupported_url' };
    const mode = msg && msg.mode === 'manual' ? 'manual' : 'auto';

    const cachedFull = pdfScanCache.get(`manual:${pdfUrl}`);
    if (cachedFull && Date.now() - cachedFull.ts < PDF_CACHE_TTL_MS) return cachedFull.data;
    if (mode === 'auto') {
      const cachedAuto = pdfScanCache.get(`auto:${pdfUrl}`);
      if (cachedAuto && Date.now() - cachedAuto.ts < PDF_CACHE_TTL_MS) return cachedAuto.data;
    }

    await ensureOffscreenPdfDoc();
    const res = await chrome.runtime.sendMessage({
      target: 'offscreen',
      type: 'OFFSCREEN_SCAN_PDF',
      url: pdfUrl,
      mode,
    });
    if (res && res.ok) {
      if (pdfScanCache.size >= 40) pdfScanCache.clear();
      const cacheKey = `${res.isLarge ? 'auto' : 'manual'}:${pdfUrl}`;
      pdfScanCache.set(cacheKey, { ts: Date.now(), data: res });
    }
    return res || { ok: false, error: 'offscreen_no_response' };
  }

  root.InstantScanCapture = {
    captureTabBitmap,
    handleScanVisibleTab,
    handleScanViewportAll,
    handleOpenTabSnip,
    handleGetSnipCapture,
    handleScanPdfTab,
    handleCommand,
  };
})(typeof self !== 'undefined' ? self : globalThis);
