(function () {
  'use strict';

  if (window.__instantScanInitialized) return;
  window.__instantScanInitialized = true;

  const { classifyPayload } = window.InstantScanPayload || {};
  const { cornersBounds } = window.InstantScanDecode || {};
  const {
    cornersToPointsAttr,
    buildCornerBracketsPath,
    pointInCorners,
    positionPillNearBox,
    computeViewportCorners,
  } = window.InstantScanGeometry || {};
  const {
    QR_HIT_MARGIN_PX,
    safeSendMessage,
    findCandidatesAt,
    scanCandidate,
    toViewportFixedQRs,
  } = window.InstantScanScanner || {};
  const {
    ensureUI,
    getUI,
    createPillDOM,
    createOverlayOutline,
    showToast,
    withCleanScreenshot,
    copyPayloadValue,
    applyPayloadToPill,
    maybeResolveShortener,
    activatePayload,
  } = window.InstantScanUI || {};

  if (!classifyPayload || !cornersBounds || !findCandidatesAt || !ensureUI) return;

  const HOVER_DEBOUNCE_MS = 30;
  const HIDE_GRACE_MS = 170;
  const IS_TOP_FRAME = window === window.top;

  let settings = { enabled: true, openMode: 'new_tab', disabledHosts: [] };
  let scanSeq = 0;
  let hoverTimer = null;
  let hideTimer = null;
  let scrollRaf = null;
  let lastPointer = { x: -9999, y: -9999 };
  let activeState = null;
  let spotlightActive = false;
  let snipCleanup = null;

  const uiHandlers = {
    onHoverTap(e) {
      if (!activeState || activeState.isLaunching || e.button === 2) return;
      e.preventDefault();
      e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (activeState.revealedByTouch && Date.now() - activeState.revealedAt < 350) return;
      if (activeState.isHintOnly) {
        activeState.isHintOnly = false;
        renderActiveOverlay();
      }
      activateCurrentQR(e.button === 1 || e.ctrlKey || e.metaKey);
    },
    onHoverCopy() {
      if (!activeState) return;
      const qr = activeState.qrs[activeState.activeIndex];
      const ui = getUI();
      if (qr && ui) copyPayloadValue(qr.payload, ui.pillRefs);
    },
    onCloseSpotlight: closeSpotlight,
  };

  function isSiteEnabled() {
    if (!settings.enabled) return false;
    const host = (location.hostname || '').toLowerCase();
    return !host || !settings.disabledHosts.includes(host);
  }

  function applyStorageUpdate(res) {
    if (typeof res.enabled === 'boolean' || res.enabled !== undefined) settings.enabled = res.enabled !== false;
    if (res.openMode !== undefined) settings.openMode = res.openMode === 'same_tab' ? 'same_tab' : 'new_tab';
    if (Array.isArray(res.disabledHosts)) {
      settings.disabledHosts = res.disabledHosts.map((h) => String(h).toLowerCase());
    }
    if (!isSiteEnabled()) clearOverlay(true);
  }

  if (chrome.runtime?.id) {
    try {
      chrome.storage.local.get({ enabled: true, openMode: 'new_tab', disabledHosts: [] }, (res) => {
        if (!chrome.runtime.lastError && res) applyStorageUpdate(res);
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        applyStorageUpdate({
          enabled: changes.enabled ? changes.enabled.newValue : undefined,
          openMode: changes.openMode ? changes.openMode.newValue : undefined,
          disabledHosts: changes.disabledHosts ? changes.disabledHosts.newValue : undefined,
        });
      });
    } catch (_) {}
  }

  function clearOverlay(immediate) {
    clearTimeout(hideTimer);
    hideTimer = null;
    const ui = getUI();
    if (!ui) { activeState = null; return; }
    ui.root.classList.remove('visible', 'launching', 'hint-only');
    if (immediate) {
      activeState = null;
      ui.hitPoly.setAttribute('points', '');
      ui.poly.setAttribute('points', '');
      ui.brackets.setAttribute('d', '');
    } else {
      const prev = activeState;
      setTimeout(() => {
        const curUI = getUI();
        if (activeState === prev && curUI && !curUI.root.classList.contains('visible')) {
          activeState = null;
          curUI.hitPoly.setAttribute('points', '');
          curUI.poly.setAttribute('points', '');
          curUI.brackets.setAttribute('d', '');
        }
      }, 130);
    }
  }

  function scheduleHide() {
    if (hideTimer) return;
    hideTimer = setTimeout(() => {
      hideTimer = null;
      if (activeState && !activeState.isLaunching) clearOverlay(false);
    }, HIDE_GRACE_MS);
  }

  function cancelHide() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
  }

  function activateCurrentQR(backgroundTab) {
    if (!activeState) return;
    const qr = activeState.qrs[activeState.activeIndex];
    const ui = getUI();
    if (!qr) return;

    const isNav = qr.payload.kind === 'url' || qr.payload.kind === 'action' || qr.payload.kind === 'vcard';
    if (isNav) activeState.isLaunching = true;

    activatePayload(qr.payload, backgroundTab, ui && ui.root, ui && ui.pillRefs, () => {
      if (activeState) activeState.isLaunching = false;
      clearOverlay(false);
    });
  }

  function renderActiveOverlay() {
    if (!activeState || (activeState.el && !activeState.el.isConnected)) {
      clearOverlay(true);
      return;
    }
    const qr = activeState.qrs[activeState.activeIndex];
    if (!qr) { clearOverlay(true); return; }

    const vc = computeViewportCorners(activeState, qr);
    const box = cornersBounds(vc);
    if (box.maxX < -10 || box.minX > window.innerWidth + 10 || box.maxY < -10 || box.minY > window.innerHeight + 10) {
      clearOverlay(true);
      return;
    }

    const inst = ensureUI(uiHandlers);
    activeState.viewportCorners = vc;

    const ptsStr = cornersToPointsAttr(vc);
    inst.poly.setAttribute('points', ptsStr);
    inst.hitPoly.setAttribute('points', ptsStr);
    inst.brackets.setAttribute('d', buildCornerBracketsPath(vc));
    applyPayloadToPill(inst.pillRefs, qr.payload);

    if (activeState.isHintOnly) {
      inst.root.classList.add('hint-only');
    } else {
      inst.root.classList.remove('hint-only');
      maybeResolveShortener(qr.payload, () => {
        if (activeState && activeState.qrs[activeState.activeIndex] === qr && getUI()) {
          applyPayloadToPill(inst.pillRefs, qr.payload);
          activeState.pillBox = positionPillNearBox(inst.pillRefs.pill, cornersBounds(activeState.viewportCorners));
        }
      });
    }

    activeState.pillBox = positionPillNearBox(inst.pillRefs.pill, box);
    inst.root.classList.add('visible');
  }

  function isPointerInActiveZone(x, y) {
    if (!activeState || !activeState.viewportCorners) return false;
    if (pointInCorners(x, y, activeState.viewportCorners, 18)) return true;

    const pb = activeState.pillBox;
    if (pb && !activeState.isHintOnly) {
      if (x >= pb.minX - 12 && x <= pb.maxX + 12 && y >= pb.minY - 12 && y <= pb.maxY + 12) return true;
      const qb = cornersBounds(activeState.viewportCorners);
      const bMinX = Math.min(qb.minX, pb.minX) - 10;
      const bMaxX = Math.max(qb.maxX, pb.maxX) + 10;
      if (pb.minY >= qb.maxY - 6 && x >= bMinX && x <= bMaxX && y >= qb.maxY - 6 && y <= pb.minY + 6) return true;
      if (qb.minY >= pb.maxY - 6 && x >= bMinX && x <= bMaxX && y >= pb.maxY - 6 && y <= qb.minY + 6) return true;
    }
    return false;
  }

  function pickBestQRForCursor(state, clientX, clientY) {
    let exactIndex = -1, nearestIndex = 0, nearestDist = Infinity;
    for (let i = 0; i < state.qrs.length; i++) {
      const vc = computeViewportCorners(state, state.qrs[i]);
      if (pointInCorners(clientX, clientY, vc, QR_HIT_MARGIN_PX)) { exactIndex = i; break; }
      const b = cornersBounds(vc);
      const d = Math.hypot(clientX - (b.minX + b.maxX) / 2, clientY - (b.minY + b.maxY) / 2);
      if (d < nearestDist) { nearestDist = d; nearestIndex = i; }
    }
    if (exactIndex !== -1) return { index: exactIndex, isHintOnly: false };
    const elRect = state.el.getBoundingClientRect();
    if (state.qrs.length === 1 && Math.max(elRect.width, elRect.height) <= 650) {
      return { index: 0, isHintOnly: false };
    }
    return { index: nearestIndex, isHintOnly: true };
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
    const inst = ensureUI(uiHandlers);
    closeSnipMode();
    clearOverlay(true);
    spotlightActive = true;
    inst.spotItemsLayer.textContent = '';
    inst.spotHud.textContent = `${qrs.length} QR code${qrs.length === 1 ? '' : 's'} found · Click any to open · Esc to close`;

    const placedPills = [];
    for (const qr of qrs) {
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
      maybeResolveShortener(qr.payload, () => {
        if (spotlightActive && refs.pill.isConnected) applyPayloadToPill(refs, qr.payload);
      });
    }
    inst.spotlight.classList.add('active');
  }

  async function enterSpotlightMode() {
    if (!IS_TOP_FRAME) return;
    closeSnipMode();
    closeSpotlight();
    clearOverlay(true);
    const res = await withCleanScreenshot(() => new Promise((resolve) => {
      safeSendMessage({ type: 'SCAN_VIEWPORT_ALL', dpr: window.devicePixelRatio || 1 }, resolve);
    }));
    if (!res || !res.ok || !Array.isArray(res.qrs) || res.qrs.length === 0) {
      showToast('No QR codes visible in viewport', uiHandlers);
      return;
    }
    renderSpotlightResults(toViewportFixedQRs(res.qrs, 1, 0, 0));
  }

  function enterSnipMode() {
    if (!IS_TOP_FRAME) return;
    closeSpotlight();
    closeSnipMode();
    clearOverlay(true);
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
        activeState = { el: document.documentElement, type: 'snip', srcW: rect.width, srcH: rect.height, qrs, activeIndex: 0, isHintOnly: false, isLaunching: false };
        renderActiveOverlay();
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

  async function processHoverAt(clientX, clientY, seq) {
    if (!isSiteEnabled() || spotlightActive || snipCleanup) return;
    const ui = getUI();
    const candidates = findCandidatesAt(clientX, clientY, ui && ui.host);
    if (candidates.length === 0) {
      if (!isPointerInActiveZone(clientX, clientY)) scheduleHide();
      return;
    }
    for (const cand of candidates) {
      if (seq !== scanSeq) return;
      const res = await scanCandidate(cand, clientX, clientY, withCleanScreenshot);
      if (seq !== scanSeq) return;
      if (res && res.qrs && res.qrs.length > 0) {
        cancelHide();
        const nextState = { el: cand.el, type: cand.type, srcW: res.srcW, srcH: res.srcH, qrs: res.qrs, activeIndex: 0, isHintOnly: false, isLaunching: false };
        const picked = pickBestQRForCursor(nextState, clientX, clientY);
        nextState.activeIndex = picked.index;
        nextState.isHintOnly = picked.isHintOnly;
        activeState = nextState;
        renderActiveOverlay();
        return;
      }
    }
    if (!isPointerInActiveZone(clientX, clientY)) scheduleHide();
  }

  window.addEventListener('pointermove', (e) => {
    if (!isSiteEnabled() || spotlightActive || snipCleanup || e.pointerType === 'touch') return;
    lastPointer = { x: e.clientX, y: e.clientY };
    if (activeState) {
      if (activeState.isLaunching) return;
      if (activeState.qrs.length > 1 || activeState.isHintOnly) {
        const picked = pickBestQRForCursor(activeState, e.clientX, e.clientY);
        if (picked.index !== activeState.activeIndex || picked.isHintOnly !== activeState.isHintOnly) {
          activeState.activeIndex = picked.index;
          activeState.isHintOnly = picked.isHintOnly;
          cancelHide();
          renderActiveOverlay();
          return;
        }
      }
      if (isPointerInActiveZone(e.clientX, e.clientY)) { cancelHide(); return; }
      scheduleHide();
    }
    const seq = ++scanSeq;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => processHoverAt(e.clientX, e.clientY, seq), HOVER_DEBOUNCE_MS);
  }, { passive: true, capture: true });

  window.addEventListener('pointerdown', async (e) => {
    if (!isSiteEnabled() || spotlightActive || snipCleanup || e.pointerType !== 'touch') return;
    const ui = getUI();
    if (ui && e.composedPath().includes(ui.host)) return;
    const x = e.clientX, y = e.clientY;
    if (activeState && activeState.viewportCorners && pointInCorners(x, y, activeState.viewportCorners, 24)) return;
    const seq = ++scanSeq;
    for (const cand of findCandidatesAt(x, y, ui && ui.host)) {
      const res = await scanCandidate(cand, x, y, withCleanScreenshot);
      if (seq !== scanSeq) return;
      if (res && res.qrs && res.qrs.length > 0) {
        activeState = { el: cand.el, type: cand.type, srcW: res.srcW, srcH: res.srcH, qrs: res.qrs, activeIndex: 0, isHintOnly: false, isLaunching: false, revealedByTouch: true, revealedAt: Date.now() };
        activeState.activeIndex = pickBestQRForCursor(activeState, x, y).index;
        activeState.isHintOnly = false;
        renderActiveOverlay();
        return;
      }
    }
  }, { passive: true, capture: true });

  function refreshOnScrollOrResize() {
    if (spotlightActive) { closeSpotlight(); return; }
    if (!activeState || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      if (!activeState) return;
      renderActiveOverlay();
      if (lastPointer.x >= 0 && !isPointerInActiveZone(lastPointer.x, lastPointer.y)) scheduleHide();
    });
  }

  function isEditableTarget(el) {
    return el && el.nodeType === 1 && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  window.addEventListener('scroll', refreshOnScrollOrResize, { passive: true, capture: true });
  window.addEventListener('resize', refreshOnScrollOrResize, { passive: true });
  window.addEventListener('blur', () => { clearOverlay(true); closeSnipMode(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearOverlay(true); closeSpotlight(); closeSnipMode(); }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (snipCleanup) { e.preventDefault(); closeSnipMode(); return; }
      if (spotlightActive) { e.preventDefault(); closeSpotlight(); return; }
      if (activeState) clearOverlay(true);
      return;
    }
    if (isEditableTarget(e.target)) return;
    if (e.key === 'Enter' && activeState && !activeState.isHintOnly && !activeState.isLaunching) {
      e.preventDefault(); e.stopPropagation();
      activateCurrentQR(e.ctrlKey || e.metaKey);
      return;
    }
    if (IS_TOP_FRAME && isSiteEnabled() && e.altKey && !e.ctrlKey && !e.metaKey) {
      const k = (e.key || '').toLowerCase();
      if (e.code === 'KeyQ' || k === 'q') {
        e.preventDefault(); e.stopPropagation();
        if (spotlightActive) closeSpotlight(); else enterSpotlightMode();
      } else if (e.code === 'KeyS' || k === 's') {
        e.preventDefault(); e.stopPropagation();
        if (snipCleanup) closeSnipMode(); else enterSnipMode();
      }
    }
  }, { capture: true });

  if (IS_TOP_FRAME && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== 'string') return false;
      if (msg.type === 'TRIGGER_SPOTLIGHT') { enterSpotlightMode(); sendResponse({ ok: true }); return false; }
      if (msg.type === 'TRIGGER_SNIP') { enterSnipMode(); sendResponse({ ok: true }); return false; }
      return false;
    });
  }
})();
