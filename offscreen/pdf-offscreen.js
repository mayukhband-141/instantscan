(function () {
  'use strict';

  // Chrome offscreen documents report document.hidden === false yet suspend real rAF frames.
  if (typeof MessageChannel !== 'undefined') {
    const ch = new MessageChannel();
    let nextId = 1;
    const queue = new Map();
    ch.port1.onmessage = () => {
      const batch = Array.from(queue.entries());
      queue.clear();
      const now = performance.now();
      for (const [, fn] of batch) {
        try { fn(now); } catch (_) {}
      }
    };
    window.requestAnimationFrame = (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      if (queue.size === 1) ch.port2.postMessage(null);
      return id;
    };
    window.cancelAnimationFrame = (id) => { queue.delete(id); };
  } else {
    window.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 0);
    window.cancelAnimationFrame = (id) => clearTimeout(id);
  }

  const { SMALL_PDF_MAX_PAGES, scanPdfSource } = window.InstantScanPdf || {};

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || msg.target !== 'offscreen' || msg.type !== 'OFFSCREEN_SCAN_PDF') return false;
    if (!scanPdfSource || !msg.url) {
      sendResponse({ ok: false, error: 'missing_scanner_or_url' });
      return false;
    }

    const mode = msg.mode === 'manual' ? 'manual' : 'auto';
    const opts = mode === 'auto'
      ? { autoMaxPages: SMALL_PDF_MAX_PAGES || 3, maxPages: SMALL_PDF_MAX_PAGES || 3 }
      : { maxPages: 12 };

    scanPdfSource({ url: msg.url }, opts)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String((err && err.message) || err) }));

    return true;
  });
})();
