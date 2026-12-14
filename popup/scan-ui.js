(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload;
  const { decodeQRsAsync } = root.InstantScanDecode;
  const { appendUrlActionButtons } = root.InstantScanPopupHistory;

  function showScanMessage(els, text, isError, title) {
    const { pasteSection, scanResultLabel, pasteBody } = els;
    pasteSection.style.display = 'block';
    if (scanResultLabel && title) scanResultLabel.textContent = title;
    pasteBody.textContent = '';
    const el = document.createElement('div');
    el.className = isError ? 'paste-err' : 'paste-text';
    el.textContent = text;
    pasteBody.appendChild(el);
  }

  function buildScanResultCard(payload) {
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
    return card;
  }

  function showScanResults(els, payloads, title) {
    const { pasteSection, scanResultLabel, pasteBody } = els;
    pasteSection.style.display = 'block';
    if (scanResultLabel) scanResultLabel.textContent = title || 'Scan Result';
    pasteBody.textContent = '';
    const wrap = document.createElement('div');
    wrap.className = 'scan-results-list';
    for (const p of payloads) wrap.appendChild(buildScanResultCard(p));
    pasteBody.appendChild(wrap);
  }

  async function svgBlobToBitmap(blob) {
    const text = await blob.text();
    const url = URL.createObjectURL(new Blob([text], { type: 'image/svg+xml;charset=utf-8' }));
    try {
      const img = await new Promise((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const w = Math.max(img.naturalWidth || 512, 512);
      const h = Math.max(1, Math.round(w * ((img.naturalHeight || 1) / (img.naturalWidth || 1))));
      const c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      c.getContext('2d').drawImage(img, 0, 0, w, h);
      return createImageBitmap(c);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function decodePdfSource(source, title, ctx, onProgress) {
    const pdfApi = root.InstantScanPdf;
    if (!pdfApi || typeof pdfApi.scanPdfSource !== 'function') {
      throw new Error('pdf_unavailable');
    }
    const res = await pdfApi.scanPdfSource(source, { maxPages: 10, onProgress });
    if (!res.qrs || res.qrs.length === 0) {
      showScanMessage(ctx.els, `No QR codes found across ${res.scannedPages} page(s) — try Snip Workbench to crop tightly.`, true, title || 'PDF Scan');
      return { found: 0, ...res };
    }
    const payloads = res.qrs.map((q) => classifyPayload(q.data, { cleanTracking: ctx.getCleanTracking() }));
    showScanResults(ctx.els, payloads, `${title || 'PDF Scan'} (${payloads.length})`);
    for (const q of res.qrs) {
      chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: q.data, source: 'pdf', visited: false });
    }
    setTimeout(ctx.refreshHistory, 120);
    return { found: payloads.length, ...res };
  }

  async function decodeImageBlob(blob, source, ctx) {
    const src = source || 'paste';
    const fileName = blob && typeof blob.name === 'string' ? blob.name : '';
    if (blob && (blob.type === 'application/pdf' || /\.pdf$/i.test(fileName))) {
      try {
        showScanMessage(ctx.els, `Scanning ${fileName || 'PDF'} at high DPI…`, false, 'PDF Scan');
        const buf = new Uint8Array(await blob.arrayBuffer());
        await decodePdfSource({ buffer: buf }, 'PDF Scan', ctx);
      } catch (err) {
        showScanMessage(ctx.els, `PDF scan failed: ${(err && err.message) || 'unreadable PDF'}`, true, 'PDF Scan');
      }
      return;
    }

    const bitmap = (blob && (blob.type === 'image/svg+xml' || /\.svg$/i.test(fileName)))
      ? await svgBlobToBitmap(blob)
      : await createImageBitmap(blob);

    try {
      const qrs = await decodeQRsAsync(bitmap, bitmap.width, bitmap.height, { mayHaveAlpha: true });
      if (!qrs || qrs.length === 0) {
        showScanMessage(ctx.els, src === 'paste' ? 'No QR code found in pasted image' : 'No QR code found in file', true);
        return;
      }
      const payloads = qrs.map((q) => classifyPayload(q.data, { cleanTracking: ctx.getCleanTracking() }));
      showScanResults(ctx.els, payloads, src === 'paste' ? 'Clipboard Scan' : 'File Scan');
      for (const q of qrs) {
        chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: q.data, source: src, visited: false });
      }
      setTimeout(ctx.refreshHistory, 120);
    } finally {
      bitmap.close();
    }
  }

  async function readClipboardImage(ctx) {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      showScanMessage(ctx.els, 'Press Ctrl+V to paste an image', true);
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          await decodeImageBlob(await item.getType(imgType), 'paste', ctx);
          return;
        }
      }
      showScanMessage(ctx.els, 'No image in clipboard (use Win+Shift+S first)', true);
    } catch (_) {
      showScanMessage(ctx.els, 'Press Ctrl+V to paste an image', true);
    }
  }

  root.InstantScanPopupScan = {
    showScanMessage,
    showScanResults,
    decodePdfSource,
    decodeImageBlob,
    readClipboardImage,
  };
})(typeof self !== 'undefined' ? self : globalThis);
