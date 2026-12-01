(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload || {};
  const { decodeQRsAsync, cornersBounds } = root.InstantScanDecode || {};
  const { cornersToPointsAttr, buildCornerBracketsPath, positionPillNearBox, computeViewportCorners } = root.InstantScanGeometry || {};
  const { safeSendMessage, toViewportFixedQRs, enrichQRs, loadSvgStringToImage, makeCanvas } = root.InstantScanScanner || {};
  const {
    ensureUI, getUI, createPillDOM, createOverlayOutline, showToast,
    withCleanScreenshot, copyPayloadValue, applyPayloadToPill, maybeResolveShortener, maybeAnalyzeSecurity, activatePayload, openHeadlessPayload,
  } = root.InstantScanUI || {};

  function createModesController(hooks) {
    let spotlightActive = false;
    let snipCleanup = null;

    function isBusy() {
      return spotlightActive || Boolean(snipCleanup);
    }

    function closeSpotlight() {
      spotlightActive = false;
      const ui = getUI();
      if (!ui) return;
      ui.spotlight.classList.remove('active');
      ui.spotItemsLayer.textContent = '';
    }

    function closeSnipMode() {
      if (snipCleanup) { snipCleanup(); snipCleanup = null; }
      const ui = getUI();
      if (ui) { ui.snip.classList.remove('active'); ui.snipBox.style.display = 'none'; }
    }

    function renderSpotlightResults(qrs) {
      const uiHandlers = hooks.getUiHandlers();
      const inst = ensureUI(uiHandlers);
      closeSnipMode();
      hooks.clearOverlay(true);
      spotlightActive = true;
      inst.spotItemsLayer.textContent = '';
      inst.spotHud.textContent = `${qrs.length} QR code${qrs.length === 1 ? '' : 's'} found · Click any to open · Esc to close`;

      const placedPills = [];
      const cleanTracking = hooks.isCleanTracking();
      for (const qr of qrs) {
        qr.payload = classifyPayload(qr.data, { cleanTracking });
        if (hooks.recordQRScan && qr.payload.kind !== 'empty') {
          hooks.recordQRScan(qr.data, 'spotlight', false);
        }
        const itemWrap = document.createElement('div');
        itemWrap.className = 'lens-spot-item';
        const { svg, poly, brackets, hitPoly } = createOverlayOutline();
        const ptsStr = cornersToPointsAttr(qr.corners);
        poly.setAttribute('points', ptsStr);
        hitPoly.setAttribute('points', ptsStr);
        brackets.setAttribute('d', buildCornerBracketsPath(qr.corners));

        const refs = createPillDOM();
        applyPayloadToPill(refs, qr.payload);
        itemWrap.append(svg, refs.pill);
        inst.spotItemsLayer.appendChild(itemWrap);
        placedPills.push(positionPillNearBox(refs.pill, cornersBounds(qr.corners), placedPills));

        const onTap = (e) => {
          if (e.button === 2) return;
          e.preventDefault();
          e.stopPropagation();
          activatePayload(qr.payload, e.button === 1 || e.ctrlKey || e.metaKey, itemWrap, refs, closeSpotlight);
        };
        hitPoly.addEventListener('click', onTap);
        hitPoly.addEventListener('auxclick', (e) => { if (e.button === 1) onTap(e); });
        refs.pill.addEventListener('click', onTap);
        refs.pill.addEventListener('auxclick', (e) => { if (e.button === 1) onTap(e); });
        refs.copyBtn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); copyPayloadValue(qr.payload, refs); });
        refs.headlessBtn.addEventListener('click', (e) => {
          e.preventDefault(); e.stopPropagation();
          openHeadlessPayload(qr.payload, e.button === 1 || e.ctrlKey || e.metaKey, itemWrap, closeSpotlight, true);
        });
        refs.copyBtn.addEventListener('mouseenter', () => { refs.hcAction.textContent = 'Copy link to clipboard'; });
        refs.headlessBtn.addEventListener('mouseenter', () => { refs.hcAction.textContent = 'Open in Isolated Preview'; });
        refs.pill.addEventListener('mouseleave', () => { refs.hcAction.textContent = refs.pill.dataset.defaultHint || 'Full Link Preview'; });
        const refreshSpot = () => { if (spotlightActive && refs.pill.isConnected) applyPayloadToPill(refs, qr.payload); };
        maybeResolveShortener(qr.payload, () => {
          refreshSpot();
          if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(qr.payload, refreshSpot, 'qr');
        });
        if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(qr.payload, refreshSpot, 'qr');
      }
      inst.spotlight.classList.add('active');
    }

    async function enterSpotlightMode() {
      closeSnipMode();
      closeSpotlight();
      hooks.clearOverlay(true);
      const res = await withCleanScreenshot(() => new Promise((resolve) => {
        safeSendMessage({ type: 'SCAN_VIEWPORT_ALL', dpr: window.devicePixelRatio || 1 }, resolve);
      }));
      if (!res || !res.ok || !Array.isArray(res.qrs) || res.qrs.length === 0) {
        showToast('No QR codes visible in viewport', hooks.getUiHandlers());
        return;
      }
      renderSpotlightResults(toViewportFixedQRs(res.qrs, 1, 0, 0));
    }

    function enterSnipMode() {
      closeSpotlight();
      closeSnipMode();
      hooks.clearOverlay(true);
      const uiHandlers = hooks.getUiHandlers();
      const inst = ensureUI(uiHandlers);
      inst.snip.classList.add('active');
      inst.snipBox.style.display = 'none';

      let dragging = false, startX = 0, startY = 0;
      const updateBox = (x, y) => {
        const rect = {
          left: Math.min(startX, x),
          top: Math.min(startY, y),
          width: Math.abs(x - startX),
          height: Math.abs(y - startY),
        };
        inst.snipBox.style.left = `${Math.round(rect.left)}px`;
        inst.snipBox.style.top = `${Math.round(rect.top)}px`;
        inst.snipBox.style.width = `${Math.round(rect.width)}px`;
        inst.snipBox.style.height = `${Math.round(rect.height)}px`;
        return rect;
      };
      const onDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault(); e.stopPropagation();
        dragging = true; startX = e.clientX; startY = e.clientY;
        inst.snipBox.style.display = 'block';
        updateBox(startX, startY);
      };
      const onMove = (e) => { if (dragging) { e.preventDefault(); updateBox(e.clientX, e.clientY); } };
      const onUp = async (e) => {
        if (!dragging) return;
        dragging = false;
        e.preventDefault(); e.stopPropagation();
        const rect = updateBox(e.clientX, e.clientY);
        closeSnipMode();
        if (rect.width < 18 || rect.height < 18) return;

        const res = await withCleanScreenshot(() => new Promise((resolve) => {
          safeSendMessage({ type: 'SCAN_VISIBLE_TAB', rect, dpr: window.devicePixelRatio || 1 }, resolve);
        }));
        if (!res || !res.ok || !Array.isArray(res.qrs) || res.qrs.length === 0) {
          showToast('No QR code found in selection', uiHandlers);
          return;
        }
        const qrs = toViewportFixedQRs(res.qrs, res.dpr, res.viewportOffset.x, res.viewportOffset.y);
        if (qrs.length > 1) {
          renderSpotlightResults(qrs);
        } else {
          hooks.setActiveState({ el: document.documentElement, type: 'snip', srcW: rect.width, srcH: rect.height, qrs, activeIndex: 0, isHintOnly: false, isLaunching: false });
        }
      };

      inst.snip.addEventListener('pointerdown', onDown);
      window.addEventListener('pointermove', onMove, { capture: true });
      window.addEventListener('pointerup', onUp, { capture: true });
      snipCleanup = () => {
        inst.snip.removeEventListener('pointerdown', onDown);
        window.removeEventListener('pointermove', onMove, { capture: true });
        window.removeEventListener('pointerup', onUp, { capture: true });
      };
    }

    function findImageBySrc(srcUrl) {
      const imgs = Array.from(document.querySelectorAll('img'));
      return imgs.find((img) => {
        if ((img.currentSrc || img.src || '') !== srcUrl) return false;
        const r = img.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight;
      }) || imgs.find((img) => (img.currentSrc || img.src) === srcUrl) || null;
    }

    function showContextMenuResults(rawQrs, srcW, srcH, srcUrl) {
      if (!Array.isArray(rawQrs) || rawQrs.length === 0) {
        showToast('No QR code found in image', hooks.getUiHandlers());
        return;
      }
      const matchedImg = srcUrl ? findImageBySrc(srcUrl) : null;
      if (matchedImg) {
        const qrs = enrichQRs(rawQrs, 'media');
        if (qrs.length > 1) {
          renderSpotlightResults(qrs.map((q) => ({ ...q, corners: computeViewportCorners({ el: matchedImg, type: 'img', srcW, srcH }, q) })));
        } else {
          hooks.setActiveState({ el: matchedImg, type: 'img', srcW, srcH, qrs, activeIndex: 0, isHintOnly: false, isLaunching: false });
        }
        return;
      }
      const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
      const box = [{
        data: rawQrs[0].data,
        corners: {
          topLeft: { x: cx - 70, y: cy - 70 },
          topRight: { x: cx + 70, y: cy - 70 },
          bottomRight: { x: cx + 70, y: cy + 70 },
          bottomLeft: { x: cx - 70, y: cy + 70 },
        },
      }];
      hooks.setActiveState({
        el: document.documentElement, type: 'context', srcW: window.innerWidth, srcH: window.innerHeight,
        qrs: toViewportFixedQRs(box, 1, 0, 0), activeIndex: 0, isHintOnly: false, isLaunching: false,
      });
    }

    async function showContextMenuSvg(svgText, srcUrl) {
      try {
        const svgImg = await loadSvgStringToImage(svgText);
        const sw = Math.max(svgImg.naturalWidth || 512, 512);
        const sh = Math.max(1, Math.round(sw * ((svgImg.naturalHeight || 1) / (svgImg.naturalWidth || 1))));
        const c = makeCanvas(sw, sh);
        c.getContext('2d', { willReadFrequently: true }).drawImage(svgImg, 0, 0, sw, sh);
        showContextMenuResults(await decodeQRsAsync(c, sw, sh, { mayHaveAlpha: true }), sw, sh, srcUrl);
      } catch (_) {
        showToast('No QR code found in image', hooks.getUiHandlers());
      }
    }

    return {
      isBusy,
      isSpotlightActive: () => spotlightActive,
      isSnipActive: () => Boolean(snipCleanup),
      closeSpotlight,
      closeSnipMode,
      enterSpotlightMode,
      enterSnipMode,
      showContextMenuResults,
      showContextMenuSvg,
    };
  }

  root.InstantScanModes = { createModesController };
})(typeof self !== 'undefined' ? self : globalThis);
