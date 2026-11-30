(function (root) {
  'use strict';

  const { decodeQRsAsync, cornersBounds } = root.InstantScanDecode || {};
  const { classifyPayload } = root.InstantScanPayload || {};
  const { getContentBox, computeMediaDrawRect, pointInCorners, computeViewportCorners } = root.InstantScanGeometry || {};

  const QR_HIT_MARGIN_PX = 26;
  const elementCache = new WeakMap();
  const bgUrlCache = new Map();

  function safeSendMessage(msg, cb) {
    if (!chrome.runtime?.id) {
      if (cb) cb(null);
      return;
    }
    try {
      chrome.runtime.sendMessage(msg, (res) => {
        if (chrome.runtime.lastError) {
          if (cb) cb(null);
          return;
        }
        if (cb) cb(res);
      });
    } catch (_) {
      if (cb) cb(null);
    }
  }

  function extractBgUrl(bgStr) {
    if (!bgStr || bgStr === 'none') return null;
    const match = bgStr.match(/url\(\s*(['"]?)(.*?)\1\s*\)/i);
    if (!match || !match[2]) return null;
    const url = match[2].trim();
    if (!url || url.startsWith('#')) return null;
    try {
      return new URL(url, location.href).href;
    } catch (_) {
      return url;
    }
  }

  function getDeepElementsFromPoint(x, y, skipEl) {
    const out = [];
    const seen = new Set();
    function collect(docRoot) {
      if (!docRoot || typeof docRoot.elementsFromPoint !== 'function') return;
      let list;
      try {
        list = docRoot.elementsFromPoint(x, y);
      } catch (_) {
        return;
      }
      for (const el of list) {
        if (!el || seen.has(el) || el === skipEl) continue;
        seen.add(el);
        if (el.shadowRoot) collect(el.shadowRoot);
        out.push(el);
      }
    }
    collect(document);
    return out;
  }

  function findCandidatesAt(x, y, skipEl) {
    const els = getDeepElementsFromPoint(x, y, skipEl);
    const candidates = [];
    const seen = new Set();

    for (const el of els) {
      const tag = (el.tagName || '').toLowerCase();
      if (tag === 'img') {
        if (el.complete && el.naturalWidth >= 16 && el.naturalHeight >= 16 && !seen.has(el)) {
          seen.add(el);
          candidates.push({ type: 'img', el });
        }
      } else if (tag === 'input' && el.type === 'image') {
        const r = el.getBoundingClientRect();
        if (r.width >= 16 && r.height >= 16 && el.src && !seen.has(el)) {
          seen.add(el);
          candidates.push({ type: 'input-image', el });
        }
      } else if (tag === 'canvas') {
        if (el.width >= 16 && el.height >= 16 && !seen.has(el)) {
          seen.add(el);
          candidates.push({ type: 'canvas', el });
        }
      } else if (tag === 'video') {
        if (el.readyState >= 2 && el.videoWidth >= 16 && el.videoHeight >= 16 && !seen.has(el)) {
          seen.add(el);
          candidates.push({ type: 'video', el });
        }
      } else if (el instanceof SVGElement) {
        let rootSvg = tag === 'svg' ? el : el.closest('svg');
        while (rootSvg && rootSvg.parentElement && rootSvg.parentElement.closest('svg')) {
          rootSvg = rootSvg.parentElement.closest('svg');
        }
        if (rootSvg && !seen.has(rootSvg)) {
          const r = rootSvg.getBoundingClientRect();
          if (r.width >= 16 && r.height >= 16) {
            seen.add(rootSvg);
            candidates.push({ type: 'svg', el: rootSvg });
          }
        }
      } else {
        const r = el.getBoundingClientRect();
        if (r.width >= 24 && r.height >= 24 && r.width <= 1800 && r.height <= 1800) {
          const bgUrl = extractBgUrl(getComputedStyle(el).backgroundImage);
          if (bgUrl && !seen.has(el)) {
            seen.add(el);
            candidates.push({ type: 'bg', el, bgUrl });
          }
        }
      }
    }
    return candidates;
  }

  function makeCanvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function loadSvgStringToImage(svgText) {
    return new Promise((resolve, reject) => {
      const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => { URL.revokeObjectURL(blobUrl); resolve(img); };
      img.onerror = (e) => { URL.revokeObjectURL(blobUrl); reject(e); };
      img.src = blobUrl;
    });
  }

  function serializeStyledSvg(svg, targetW, targetH) {
    const clone = svg.cloneNode(true);
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    if (!clone.getAttribute('viewBox')) {
      const vb = svg.viewBox && svg.viewBox.baseVal;
      if (vb && vb.width > 0 && vb.height > 0) {
        clone.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.width} ${vb.height}`);
      } else {
        const origW = parseFloat(svg.getAttribute('width')) || svg.getBoundingClientRect().width;
        const origH = parseFloat(svg.getAttribute('height')) || svg.getBoundingClientRect().height;
        if (origW > 0 && origH > 0) clone.setAttribute('viewBox', `0 0 ${origW} ${origH}`);
      }
    }
    clone.setAttribute('width', String(Math.round(targetW)));
    clone.setAttribute('height', String(Math.round(targetH)));

    const rootCs = getComputedStyle(svg);
    clone.style.color = rootCs.color;
    if (rootCs.backgroundColor && rootCs.backgroundColor !== 'rgba(0, 0, 0, 0)' && rootCs.backgroundColor !== 'transparent') {
      clone.style.backgroundColor = rootCs.backgroundColor;
    }

    const selector = 'path, rect, circle, ellipse, polygon, polyline, line, use, g';
    const origEls = svg.querySelectorAll(selector);
    const cloneEls = clone.querySelectorAll(selector);
    if (origEls.length === cloneEls.length && origEls.length <= 2000) {
      for (let i = 0; i < origEls.length; i++) {
        const cs = getComputedStyle(origEls[i]);
        if (cs.fill && cs.fill !== 'none') cloneEls[i].style.fill = cs.fill;
        if (cs.stroke && cs.stroke !== 'none') cloneEls[i].style.stroke = cs.stroke;
        if (cs.fillOpacity && cs.fillOpacity !== '1') cloneEls[i].style.fillOpacity = cs.fillOpacity;
      }
    }
    return new XMLSerializer().serializeToString(clone);
  }

  function loadImageUrlLocal(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = url;
    });
  }

  function classifyCurrent(raw) {
    return classifyPayload(raw, { cleanTracking: root.__instantScanCleanTracking !== false });
  }

  function toViewportFixedQRs(qrs, dpr, ox, oy) {
    const scale = dpr || 1;
    const scrollX = window.scrollX;
    const scrollY = window.scrollY;
    return qrs.map((q) => ({
      mode: 'viewport_fixed',
      scrollXAtCapture: scrollX,
      scrollYAtCapture: scrollY,
      data: q.data,
      payload: classifyCurrent(q.data),
      corners: {
        topLeft: { x: ox + q.corners.topLeft.x / scale, y: oy + q.corners.topLeft.y / scale },
        topRight: { x: ox + q.corners.topRight.x / scale, y: oy + q.corners.topRight.y / scale },
        bottomRight: { x: ox + q.corners.bottomRight.x / scale, y: oy + q.corners.bottomRight.y / scale },
        bottomLeft: { x: ox + q.corners.bottomLeft.x / scale, y: oy + q.corners.bottomLeft.y / scale },
      },
    }));
  }

  function enrichQRs(qrs, mode) {
    return qrs.map((q) => ({
      mode: mode || 'media',
      data: q.data,
      payload: classifyCurrent(q.data),
      corners: q.corners,
    }));
  }

  async function scanViaVisibleTab(el, clientX, clientY, withCleanScreenshot) {
    const r = el.getBoundingClientRect();
    const res = await withCleanScreenshot(
      () =>
        new Promise((resolve) => {
          safeSendMessage(
            {
              type: 'SCAN_VISIBLE_TAB',
              rect: { left: r.left, top: r.top, width: r.width, height: r.height },
              dpr: window.devicePixelRatio || 1,
              cursorX: clientX,
              cursorY: clientY,
            },
            resolve
          );
        })
    );
    if (!res || !res.ok || !Array.isArray(res.qrs) || res.qrs.length === 0) return null;
    return {
      srcW: r.width,
      srcH: r.height,
      qrs: toViewportFixedQRs(res.qrs, res.dpr, res.viewportOffset.x, res.viewportOffset.y),
    };
  }

  async function scanImgElement(el, url, clientX, clientY, isBackground, withCleanScreenshot) {
    const guessW = el.naturalWidth || Math.max(1, el.getBoundingClientRect().width) || 512;
    const guessH = el.naturalHeight || Math.max(1, el.getBoundingClientRect().height) || 512;
    const drawRectGuess = computeMediaDrawRect(el, guessW, guessH, isBackground);
    const cursorRatioX = (clientX - drawRectGuess.left) / drawRectGuess.width;
    const cursorRatioY = (clientY - drawRectGuess.top) / drawRectGuess.height;

    if (!isBackground && el.naturalWidth) {
      const isSvgSrc = /\.svg(?:$|[?#])/i.test(url) || /^data:image\/svg\+xml/i.test(url);
      try {
        let src = el, sw = el.naturalWidth, sh = el.naturalHeight, renderScale = 1;
        if (isSvgSrc && Math.max(sw, sh) < 512) {
          renderScale = 512 / Math.max(sw, sh);
          const rw = Math.max(1, Math.round(sw * renderScale));
          const rh = Math.max(1, Math.round(sh * renderScale));
          const c = makeCanvas(rw, rh);
          const ctx = c.getContext('2d', { willReadFrequently: true });
          ctx.drawImage(el, 0, 0, rw, rh);
          ctx.getImageData(0, 0, 1, 1);
          src = c; sw = rw; sh = rh;
        } else {
          const probe = makeCanvas(1, 1);
          const pctx = probe.getContext('2d', { willReadFrequently: true });
          pctx.drawImage(el, 0, 0, 1, 1);
          pctx.getImageData(0, 0, 1, 1);
        }

        const qrs = await decodeQRsAsync(src, sw, sh, {
          cursorX: cursorRatioX * guessW * renderScale,
          cursorY: cursorRatioY * guessH * renderScale,
          mayHaveAlpha: true,
        });
        const mapped =
          renderScale === 1
            ? qrs
            : qrs.map((q) => ({
                data: q.data,
                corners: {
                  topLeft: { x: q.corners.topLeft.x / renderScale, y: q.corners.topLeft.y / renderScale },
                  topRight: { x: q.corners.topRight.x / renderScale, y: q.corners.topRight.y / renderScale },
                  bottomRight: { x: q.corners.bottomRight.x / renderScale, y: q.corners.bottomRight.y / renderScale },
                  bottomLeft: { x: q.corners.bottomLeft.x / renderScale, y: q.corners.bottomLeft.y / renderScale },
                },
              }));
        return { srcW: el.naturalWidth, srcH: el.naturalHeight, qrs: enrichQRs(mapped, 'media') };
      } catch (_) {}
    }

    if (/^https?:\/\//i.test(url)) {
      const bgRes = await new Promise((resolve) => {
        safeSendMessage({ type: 'SCAN_IMAGE_URL', url, cursorRatioX, cursorRatioY }, resolve);
      });
      if (bgRes && bgRes.ok) {
        if (bgRes.isSvg && bgRes.svgText) {
          try {
            const svgImg = await loadSvgStringToImage(bgRes.svgText);
            const sw = Math.max(svgImg.naturalWidth || 512, 512);
            const sh = Math.max(1, Math.round(sw * ((svgImg.naturalHeight || 1) / (svgImg.naturalWidth || 1))));
            const c = makeCanvas(sw, sh);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(svgImg, 0, 0, sw, sh);
            ctx.getImageData(0, 0, 1, 1);
            return { srcW: sw, srcH: sh, qrs: enrichQRs(await decodeQRsAsync(c, sw, sh, { mayHaveAlpha: true }), 'media') };
          } catch (_) {}
        } else if (Array.isArray(bgRes.qrs)) {
          return { srcW: bgRes.width, srcH: bgRes.height, qrs: enrichQRs(bgRes.qrs, 'media') };
        }
      }
    }

    return scanViaVisibleTab(el, clientX, clientY, withCleanScreenshot);
  }

  function cacheCoversCursor(cached, el, type, clientX, clientY) {
    if (!cached) return false;
    if (
      cached.qrs.some((q) =>
        pointInCorners(clientX, clientY, computeViewportCorners({ el, type, srcW: cached.srcW, srcH: cached.srcH }, q), QR_HIT_MARGIN_PX)
      )
    ) {
      return true;
    }
    return (cached.checkedPoints || []).some((pt) => Math.hypot(clientX - pt.x, clientY - pt.y) < 55);
  }

  function mergeCachedEntry(prev, nextRes, keyOrMeta, clientX, clientY) {
    const mergedQrs = prev ? prev.qrs.slice() : [];
    for (const q of nextRes.qrs || []) {
      const qb = cornersBounds(q.corners);
      const exists = mergedQrs.some((m) => {
        if (m.data !== q.data) return false;
        const mb = cornersBounds(m.corners);
        const ix = Math.max(0, Math.min(mb.maxX, qb.maxX) - Math.max(mb.minX, qb.minX));
        const iy = Math.max(0, Math.min(mb.maxY, qb.maxY) - Math.max(mb.minY, qb.minY));
        const minArea = Math.min(mb.width * mb.height, qb.width * qb.height);
        return minArea > 0 && (ix * iy) / minArea > 0.4;
      });
      if (!exists) mergedQrs.push(q);
    }
    const pts = prev && prev.checkedPoints ? prev.checkedPoints.slice(-12) : [];
    pts.push({ x: clientX, y: clientY });
    return { ...keyOrMeta, srcW: nextRes.srcW, srcH: nextRes.srcH, qrs: mergedQrs, checkedPoints: pts };
  }

  async function scanCandidate(cand, clientX, clientY, withCleanScreenshot) {
    const el = cand.el;
    const r = el.getBoundingClientRect();

    if (cand.type === 'img' || cand.type === 'input-image') {
      const url = el.currentSrc || el.src || '';
      const key = `${url}|${el.naturalWidth || r.width}x${el.naturalHeight || r.height}`;
      const prev = elementCache.get(el);
      const cached = prev && prev.key === key ? prev : null;
      if (cached && cacheCoversCursor(cached, el, cand.type, clientX, clientY)) return cached;

      const res = await scanImgElement(el, url, clientX, clientY, false, withCleanScreenshot);
      if (res) {
        const entry = mergeCachedEntry(cached, res, { key }, clientX, clientY);
        elementCache.set(el, entry);
        return entry;
      }
      return cached;
    }

    if (cand.type === 'canvas') {
      const prev = elementCache.get(el);
      const cached = prev && Date.now() - prev.ts < 800 && prev.w === el.width && prev.h === el.height ? prev : null;
      if (cached && cacheCoversCursor(cached, el, 'canvas', clientX, clientY)) return cached;

      const box = getContentBox(el);
      let res = null;
      try {
        if (el.getContext('2d')) {
          const qrs = await decodeQRsAsync(el, el.width, el.height, {
            cursorX: ((clientX - box.left) / box.width) * el.width,
            cursorY: ((clientY - box.top) / box.height) * el.height,
            mayHaveAlpha: true,
          });
          res = { srcW: el.width, srcH: el.height, qrs: enrichQRs(qrs, 'media') };
        }
      } catch (_) {
        res = null;
      }
      if (!res || res.qrs.length === 0) {
        const tabRes = await scanViaVisibleTab(el, clientX, clientY, withCleanScreenshot);
        if (tabRes) res = tabRes;
      }
      if (res) {
        const entry = mergeCachedEntry(cached, res, { ts: Date.now(), w: el.width, h: el.height }, clientX, clientY);
        elementCache.set(el, entry);
        return entry;
      }
      return cached;
    }

    if (cand.type === 'svg') {
      const box = getContentBox(el);
      const cacheKey = `${el.innerHTML.length}|${Math.round(box.width)}x${Math.round(box.height)}|${getComputedStyle(el).color}`;
      const cached = elementCache.get(el);
      if (cached && cached.key === cacheKey) return cached;

      const scale = Math.max(1, 512 / Math.max(box.width, box.height));
      const targetW = Math.max(32, Math.round(box.width * scale));
      const targetH = Math.max(32, Math.round(box.height * scale));
      let res = null;
      try {
        const svgImg = await loadSvgStringToImage(serializeStyledSvg(el, targetW, targetH));
        const c = makeCanvas(targetW, targetH);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(svgImg, 0, 0, targetW, targetH);
        ctx.getImageData(0, 0, 1, 1);
        res = { srcW: targetW, srcH: targetH, qrs: enrichQRs(await decodeQRsAsync(c, targetW, targetH, { mayHaveAlpha: true }), 'svg') };
      } catch (_) {
        res = await scanViaVisibleTab(el, clientX, clientY, withCleanScreenshot);
      }
      if (res) {
        const entry = { key: cacheKey, ...res };
        elementCache.set(el, entry);
        return entry;
      }
      return null;
    }

    if (cand.type === 'video') {
      const cached = elementCache.get(el);
      if (cached && Date.now() - cached.ts < 350) return cached;
      let res = null;
      try {
        const c = makeCanvas(el.videoWidth, el.videoHeight);
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(el, 0, 0, el.videoWidth, el.videoHeight);
        ctx.getImageData(0, 0, 1, 1);
        res = { srcW: el.videoWidth, srcH: el.videoHeight, qrs: enrichQRs(await decodeQRsAsync(c, el.videoWidth, el.videoHeight, { mayHaveAlpha: false }), 'media') };
      } catch (_) {
        res = await scanViaVisibleTab(el, clientX, clientY, withCleanScreenshot);
      }
      if (res) {
        const entry = { ts: Date.now(), ...res };
        elementCache.set(el, entry);
        return entry;
      }
      return null;
    }

    if (cand.type === 'bg') {
      const bgUrl = cand.bgUrl;
      let decoded = bgUrlCache.get(bgUrl);
      if (!decoded) {
        if (/^(data|blob):/i.test(bgUrl) || bgUrl.startsWith(location.origin)) {
          try {
            const img = await loadImageUrlLocal(bgUrl);
            const c = makeCanvas(img.naturalWidth, img.naturalHeight);
            const ctx = c.getContext('2d', { willReadFrequently: true });
            ctx.drawImage(img, 0, 0);
            ctx.getImageData(0, 0, 1, 1);
            decoded = {
              srcW: img.naturalWidth,
              srcH: img.naturalHeight,
              qrs: enrichQRs(await decodeQRsAsync(c, img.naturalWidth, img.naturalHeight, { mayHaveAlpha: true }), 'media'),
            };
          } catch (_) {
            decoded = await scanImgElement(el, bgUrl, clientX, clientY, true, withCleanScreenshot);
          }
        } else {
          decoded = await scanImgElement(el, bgUrl, clientX, clientY, true, withCleanScreenshot);
        }
        if (decoded && (decoded.qrs.length > 0 || Math.max(decoded.srcW, decoded.srcH) <= 700)) {
          if (bgUrlCache.size > 100) bgUrlCache.clear();
          bgUrlCache.set(bgUrl, decoded);
        }
      }
      return decoded || null;
    }

    return null;
  }

  root.InstantScanScanner = {
    QR_HIT_MARGIN_PX,
    safeSendMessage,
    findCandidatesAt,
    scanCandidate,
    toViewportFixedQRs,
    enrichQRs,
    loadSvgStringToImage,
    makeCanvas,
  };
})(typeof self !== 'undefined' ? self : globalThis);
