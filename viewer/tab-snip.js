(function () {
  'use strict';

  const { classifyPayload } = window.InstantScanPayload;
  const { decodeQRsAsync, scanViewportGrid, cornersBounds } = window.InstantScanDecode;
  const { loadPdfDocument, renderPdfPageCanvas } = window.InstantScanPdf;

  const stage = document.getElementById('stage');
  const canvasWrap = document.getElementById('canvasWrap');
  const snapCanvas = document.getElementById('snapCanvas');
  const selBox = document.getElementById('selBox');
  const hitLayer = document.getElementById('hitLayer');
  const emptyMsg = document.getElementById('emptyMsg');
  const statusPill = document.getElementById('statusPill');
  const btnScanAll = document.getElementById('btnScanAll');
  const localFileInput = document.getElementById('localFileInput');
  const pdfPager = document.getElementById('pdfPager');
  const btnPrevPage = document.getElementById('btnPrevPage');
  const btnNextPage = document.getElementById('btnNextPage');
  const pageInfo = document.getElementById('pageInfo');
  const resultBar = document.getElementById('resultBar');
  const resKind = document.getElementById('resKind');
  const resText = document.getElementById('resText');
  const resActions = document.getElementById('resActions');

  let cleanTracking = true;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let activePdfDoc = null;
  let activePdfPage = 1;
  let activeSourceType = 'snip';

  function drawCanvasSource(src, label) {
    snapCanvas.width = src.width;
    snapCanvas.height = src.height;
    snapCanvas.getContext('2d', { willReadFrequently: true }).drawImage(src, 0, 0);
    canvasWrap.classList.add('active');
    emptyMsg.style.display = 'none';
    hitLayer.textContent = '';
    statusPill.textContent = label || 'Drag over any QR region to decode';
  }

  function renderHitBoxes(qrs) {
    hitLayer.textContent = '';
    const scaleX = snapCanvas.clientWidth / Math.max(1, snapCanvas.width);
    const scaleY = snapCanvas.clientHeight / Math.max(1, snapCanvas.height);
    for (const qr of qrs) {
      const b = cornersBounds(qr.corners);
      const box = document.createElement('div');
      box.className = 'hit-box';
      box.style.left = `${b.minX * scaleX}px`;
      box.style.top = `${b.minY * scaleY}px`;
      box.style.width = `${Math.max(18, b.width * scaleX)}px`;
      box.style.height = `${Math.max(18, b.height * scaleY)}px`;
      box.title = qr.data;
      box.addEventListener('click', (e) => {
        e.stopPropagation();
        showResult(qr.data);
      });
      hitLayer.appendChild(box);
    }
  }

  function showResult(rawData) {
    const payload = classifyPayload(rawData, { cleanTracking });
    chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: rawData, source: activeSourceType, visited: false });

    resultBar.style.display = 'flex';
    resActions.textContent = '';
    resKind.className = payload.kind === 'blocked' ? 'result-kind blocked' : 'result-kind';
    resKind.textContent = payload.kind === 'blocked' ? 'BLOCKED' : payload.kind.toUpperCase();
    resText.textContent = payload.url || payload.raw;
    resText.title = payload.raw;

    const copyVal = (payload.structured && (payload.structured.password || payload.structured.secret)) || payload.url || payload.raw;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(copyVal);
        copyBtn.textContent = 'Copied';
        setTimeout(() => { copyBtn.textContent = 'Copy'; }, 900);
      } catch (_) {}
    });
    resActions.appendChild(copyBtn);

    if (payload.kind === 'url' && payload.url) {
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'btn';
      prevBtn.textContent = 'Preview';
      prevBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: payload.raw, source: 'preview', visited: true });
        chrome.tabs.create({ url: `${chrome.runtime.getURL('viewer/headless-viewer.html')}?url=${encodeURIComponent(payload.url)}&qr=1`, active: true });
      });
      resActions.appendChild(prevBtn);

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'btn primary';
      openBtn.textContent = 'Open ↗';
      openBtn.addEventListener('click', () => {
        openBtn.textContent = 'Opening…';
        chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: payload.raw, source: activeSourceType, visited: true });
        setTimeout(() => chrome.tabs.create({ url: payload.url, active: true }), 160);
      });
      resActions.appendChild(openBtn);
    }
  }

  async function scanCurrentCanvas() {
    if (!canvasWrap.classList.contains('active')) return;
    statusPill.textContent = 'Scanning page for QR codes…';
    const qrs = await scanViewportGrid(snapCanvas, snapCanvas.width, snapCanvas.height);
    if (qrs.length === 0) {
      statusPill.textContent = 'No QR auto-detected on this page — drag tightly around a QR code to decode';
      return;
    }
    renderHitBoxes(qrs);
    showResult(qrs[0].data);
    statusPill.textContent = `Found ${qrs.length} QR code${qrs.length === 1 ? '' : 's'} — click any green box or drag to snip`;
  }

  async function renderCurrentPdfPage(autoScan) {
    if (!activePdfDoc) return;
    const total = activePdfDoc.numPages || 1;
    activePdfPage = Math.max(1, Math.min(total, activePdfPage));
    if (pdfPager) {
      pdfPager.style.display = total > 1 ? 'flex' : 'none';
      pageInfo.textContent = `${activePdfPage} / ${total}`;
      btnPrevPage.disabled = activePdfPage <= 1;
      btnNextPage.disabled = activePdfPage >= total;
    }
    statusPill.textContent = `Rendering PDF page ${activePdfPage}/${total} at high DPI…`;
    const rendered = await renderPdfPageCanvas(activePdfDoc, activePdfPage);
    drawCanvasSource(rendered, `PDF Page ${activePdfPage}/${total} — drag over any QR or auto-scan`);
    if (autoScan) await scanCurrentCanvas();
  }

  async function openPdfSource(source, label, autoScan) {
    try {
      statusPill.textContent = `Loading ${label || 'PDF'}…`;
      if (activePdfDoc) { try { await activePdfDoc.destroy(); } catch (_) {} }
      activePdfDoc = await loadPdfDocument(source);
      activePdfPage = 1;
      activeSourceType = 'pdf';
      await renderCurrentPdfPage(autoScan);
    } catch (err) {
      statusPill.textContent = `Could not load PDF (${err && err.message ? err.message : 'file access blocked'}) — drop the PDF file here directly`;
    }
  }

  async function loadLocalFile(file) {
    if (!file) return;
    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
      await openPdfSource({ buffer: new Uint8Array(await file.arrayBuffer()) }, file.name, true);
      return;
    }
    activePdfDoc = null;
    if (pdfPager) pdfPager.style.display = 'none';
    activeSourceType = 'context';

    if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
      const url = URL.createObjectURL(new Blob([await file.text()], { type: 'image/svg+xml;charset=utf-8' }));
      const img = new Image();
      img.onload = async () => {
        const w = Math.max(img.naturalWidth || 512, 512);
        const h = Math.max(1, Math.round(w * ((img.naturalHeight || 1) / (img.naturalWidth || 1))));
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        drawCanvasSource(c, `Loaded ${file.name} — scanning…`);
        await scanCurrentCanvas();
      };
      img.src = url;
      return;
    }

    const bmp = await createImageBitmap(file);
    drawCanvasSource(bmp, `Loaded ${file.name} — scanning…`);
    bmp.close();
    await scanCurrentCanvas();
  }

  canvasWrap.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.classList.contains('hit-box')) return;
    const rect = snapCanvas.getBoundingClientRect();
    dragging = true;
    startX = e.clientX - rect.left;
    startY = e.clientY - rect.top;
    selBox.style.display = 'block';
    selBox.style.left = `${startX}px`; selBox.style.top = `${startY}px`;
    selBox.style.width = '0px'; selBox.style.height = '0px';
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const rect = snapCanvas.getBoundingClientRect();
    const curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    selBox.style.left = `${Math.min(startX, curX)}px`;
    selBox.style.top = `${Math.min(startY, curY)}px`;
    selBox.style.width = `${Math.abs(curX - startX)}px`;
    selBox.style.height = `${Math.abs(curY - startY)}px`;
  });

  window.addEventListener('pointerup', async (e) => {
    if (!dragging) return;
    dragging = false;
    const rect = snapCanvas.getBoundingClientRect();
    const curX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const curY = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const left = Math.min(startX, curX), top = Math.min(startY, curY);
    const width = Math.abs(curX - startX), height = Math.abs(curY - startY);
    selBox.style.display = 'none';
    if (width < 12 || height < 12) return;

    const sx = Math.floor((left / rect.width) * snapCanvas.width);
    const sy = Math.floor((top / rect.height) * snapCanvas.height);
    const sw = Math.max(16, Math.ceil((width / rect.width) * snapCanvas.width));
    const sh = Math.max(16, Math.ceil((height / rect.height) * snapCanvas.height));
    const crop = document.createElement('canvas');
    crop.width = sw; crop.height = sh;
    crop.getContext('2d', { willReadFrequently: true }).drawImage(snapCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

    statusPill.textContent = 'Decoding selection…';
    const qrs = await decodeQRsAsync(crop, sw, sh, { mayHaveAlpha: false });
    if (qrs.length === 0) {
      statusPill.textContent = 'No QR found in box — try a slightly wider crop around the quiet zone';
      return;
    }
    const mapped = qrs.map((q) => ({
      data: q.data,
      corners: {
        topLeft: { x: q.corners.topLeft.x + sx, y: q.corners.topLeft.y + sy },
        topRight: { x: q.corners.topRight.x + sx, y: q.corners.topRight.y + sy },
        bottomRight: { x: q.corners.bottomRight.x + sx, y: q.corners.bottomRight.y + sy },
        bottomLeft: { x: q.corners.bottomLeft.x + sx, y: q.corners.bottomLeft.y + sy },
      },
    }));
    renderHitBoxes(mapped);
    showResult(mapped[0].data);
    statusPill.textContent = 'QR decoded cleanly';
  });

  if (btnPrevPage) btnPrevPage.addEventListener('click', () => { activePdfPage--; renderCurrentPdfPage(true); });
  if (btnNextPage) btnNextPage.addEventListener('click', () => { activePdfPage++; renderCurrentPdfPage(true); });
  btnScanAll.addEventListener('click', scanCurrentCanvas);
  localFileInput.addEventListener('change', () => loadLocalFile(localFileInput.files && localFileInput.files[0]));
  stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drag-over'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('drag-over'));
  stage.addEventListener('drop', (e) => {
    e.preventDefault();
    stage.classList.remove('drag-over');
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) loadLocalFile(file);
  });

  chrome.storage.local.get({ cleanTracking: true }, (s) => { cleanTracking = s.cleanTracking !== false; });

  const qParams = new URLSearchParams(location.search);
  const pdfParam = qParams.get('pdf');
  const autoScan = qParams.get('auto') === '1';

  if (pdfParam) {
    openPdfSource({ url: pdfParam }, pdfParam.split('/').pop(), autoScan);
  } else {
    chrome.runtime.sendMessage({ type: 'GET_SNIP_CAPTURE' }, async (res) => {
      if (!res || !res.ok || !res.dataUrl) return;
      const blob = await (await fetch(res.dataUrl)).blob();
      const bmp = await createImageBitmap(blob);
      drawCanvasSource(bmp, `Captured view${res.sourceUrl ? ` (${res.sourceUrl.split('/').pop()})` : ''} — drag over any QR`);
      bmp.close();
      if (autoScan) await scanCurrentCanvas();
    });
  }
})();
