(function (root) {
  'use strict';

  const { scanViewportGrid } = root.InstantScanDecode || {};
  let pdfJsPromise = null;

  async function getPdfJs() {
    if (!pdfJsPromise) {
      pdfJsPromise = (async () => {
        const mod = await import(chrome.runtime.getURL('vendor/pdfjs/pdf.min.mjs'));
        mod.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');
        return mod;
      })();
    }
    return pdfJsPromise;
  }

  async function loadPdfDocument(source) {
    const pdfjs = await getPdfJs();
    let bytes;
    if (source && source.buffer) {
      bytes = source.buffer instanceof Uint8Array ? source.buffer : new Uint8Array(source.buffer);
    } else if (source && source.url) {
      const res = await fetch(source.url, { credentials: 'include' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bytes = new Uint8Array(await res.arrayBuffer());
    } else {
      throw new Error('missing_pdf_source');
    }
    return pdfjs.getDocument({ data: bytes, verbosity: 0 }).promise;
  }

  function computePdfRenderScale(baseViewport) {
    const maxDim = Math.max(baseViewport.width || 1, baseViewport.height || 1);
    const desired = 2600 / maxDim;
    const maxSafe = 3800 / maxDim;
    return Math.max(1.4, Math.min(3.5, Math.max(2.0, desired), maxSafe));
  }

  async function renderPdfPageCanvas(pdfDoc, pageNum) {
    const page = await pdfDoc.getPage(pageNum);
    try {
      const baseVp = page.getViewport({ scale: 1 });
      const scale = computePdfRenderScale(baseVp);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      return canvas;
    } finally {
      try { page.cleanup(); } catch (_) {}
    }
  }

  const SMALL_PDF_MAX_PAGES = 3;

  async function scanPdfSource(source, opts) {
    if (!scanViewportGrid) throw new Error('missing_qr_decode');
    const maxPages = (opts && opts.maxPages) || 10;
    const autoMaxPages = opts && typeof opts.autoMaxPages === 'number' ? opts.autoMaxPages : 0;
    const onProgress = opts && opts.onProgress;
    const pdfDoc = await loadPdfDocument(source);
    const numPages = pdfDoc.numPages || 1;

    if (autoMaxPages > 0 && numPages > autoMaxPages) {
      try { await pdfDoc.destroy(); } catch (_) {}
      return { ok: true, isLarge: true, numPages, scannedPages: 0, qrs: [] };
    }

    const total = Math.min(numPages, maxPages);
    const found = [];
    const seen = new Set();

    try {
      for (let p = 1; p <= total; p++) {
        if (onProgress) onProgress(p, numPages);
        const canvas = await renderPdfPageCanvas(pdfDoc, p);
        const hits = await scanViewportGrid(canvas, canvas.width, canvas.height);
        for (const hit of hits) {
          if (hit && hit.data && !seen.has(hit.data)) {
            seen.add(hit.data);
            found.push({ ...hit, pageNum: p });
          }
        }
      }
      return { ok: true, isLarge: false, numPages, scannedPages: total, qrs: found };
    } finally {
      try { await pdfDoc.destroy(); } catch (_) {}
    }
  }

  root.InstantScanPdf = {
    SMALL_PDF_MAX_PAGES,
    loadPdfDocument,
    renderPdfPageCanvas,
    scanPdfSource,
  };
  if (typeof module === 'object' && module.exports) module.exports = root.InstantScanPdf;
})(typeof self !== 'undefined' ? self : globalThis);
