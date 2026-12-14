(function () {
  'use strict';

  if (window.__instantScanInitialized) return;
  window.__instantScanInitialized = true;

  const { classifyPayload } = window.InstantScanPayload || {};
  const { cornersBounds } = window.InstantScanDecode || {};
  const { cornersToPointsAttr, buildCornerBracketsPath, pointInCorners, positionPillNearBox, computeViewportCorners } = window.InstantScanGeometry || {};
  const { QR_HIT_MARGIN_PX, findCandidatesAt, scanCandidate } = window.InstantScanScanner || {};
  const { ensureUI, getUI, showToast, withCleanScreenshot, copyPayloadValue, applyPayloadToPill, maybeResolveShortener, maybeAnalyzeSecurity, activatePayload, openHeadlessPayload } = window.InstantScanUI || {};
  const { createModesController } = window.InstantScanModes || {};
  const linkHover = window.InstantScanLinkHover || null;
  const pdfHud = window.InstantScanPdfHud || null;

  if (!classifyPayload || !cornersBounds || !findCandidatesAt || !ensureUI || !createModesController) return;

  const HOVER_DEBOUNCE_MS = 30;
  const HIDE_GRACE_MS = 170;
  const IS_TOP_FRAME = window === window.top;

  let settings = { enabled: true, openMode: 'new_tab', cleanTracking: true, securityCheck: true, inspectLinks: false, disabledHosts: [] };
  window.__instantScanCleanTracking = true;
  window.__instantScanSecurityCheck = true;
  window.__instantScanInspectLinks = false;
  let scanSeq = 0, hoverTimer = null, hideTimer = null, scrollRaf = null;
  let lastPointer = { x: -9999, y: -9999 };
  let activeState = null;
  const recordedScans = new Set();

  function recordQRScan(raw, source, visited) {
    if (!raw || !chrome.runtime?.id) return;
    const key = `${source || 'qr'}:${raw}`;
    if (!visited) {
      if (recordedScans.has(key)) return;
      if (recordedScans.size > 200) recordedScans.clear();
      recordedScans.add(key);
    }
    try {
      chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw, source: source || 'hover', visited: Boolean(visited) });
    } catch (_) {}
  }

  const uiHandlers = {
    onHoverTap(e) {
      if (!activeState || activeState.isLaunching || e.button === 2) return;
      e.preventDefault(); e.stopPropagation();
      if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
      if (activeState.revealedByTouch && Date.now() - activeState.revealedAt < 350) return;
      if (activeState.isHintOnly) { activeState.isHintOnly = false; renderActiveOverlay(); }
      activateCurrentQR(e.button === 1 || e.ctrlKey || e.metaKey);
    },
    onHoverCopy() {
      if (!activeState) return;
      const qr = activeState.qrs[activeState.activeIndex];
      const ui = getUI();
      if (qr && ui) copyPayloadValue(qr.payload, ui.pillRefs);
    },
    onHoverHeadless(e) {
      if (!activeState || activeState.isLaunching) return;
      const qr = activeState.qrs[activeState.activeIndex];
      const ui = getUI();
      if (!qr || qr.payload.kind !== 'url') return;
      activeState.isLaunching = true;
      openHeadlessPayload(qr.payload, e && (e.button === 1 || e.ctrlKey || e.metaKey), ui && ui.root, () => {
        if (activeState) activeState.isLaunching = false;
        clearOverlay(false);
      }, true);
    },
    onCloseSpotlight: () => modes.closeSpotlight(),
  };

  const modes = createModesController({
    getUiHandlers: () => uiHandlers,
    clearOverlay,
    isCleanTracking: () => settings.cleanTracking,
    recordQRScan,
    setActiveState(next) {
      cancelHide();
      lastPointer = { x: -9999, y: -9999 };
      activeState = next;
      renderActiveOverlay();
    },
  });

  function isSiteEnabled() {
    if (!settings.enabled) return false;
    const host = (location.hostname || '').toLowerCase();
    return !host || !settings.disabledHosts.includes(host);
  }

  function applyStorageUpdate(res) {
    if (res.enabled !== undefined) settings.enabled = res.enabled !== false;
    if (res.openMode !== undefined) settings.openMode = res.openMode === 'same_tab' ? 'same_tab' : 'new_tab';
    if (res.cleanTracking !== undefined) {
      settings.cleanTracking = res.cleanTracking !== false;
      window.__instantScanCleanTracking = settings.cleanTracking;
    }
    if (res.securityCheck !== undefined) {
      settings.securityCheck = res.securityCheck !== false;
      window.__instantScanSecurityCheck = settings.securityCheck;
    }
    if (res.inspectLinks !== undefined) {
      settings.inspectLinks = res.inspectLinks === true;
      window.__instantScanInspectLinks = settings.inspectLinks;
      if (!settings.inspectLinks && linkHover) linkHover.hideLinkOverlay();
    }
    if (Array.isArray(res.disabledHosts)) settings.disabledHosts = res.disabledHosts.map((h) => String(h).toLowerCase());
    if (!isSiteEnabled()) {
      clearOverlay(true);
      if (linkHover) linkHover.hideLinkOverlay();
      if (pdfHud) pdfHud.setEnabled(false);
    } else {
      if (activeState) renderActiveOverlay();
      if (pdfHud) pdfHud.setEnabled(true);
    }
  }

  if (IS_TOP_FRAME && document.contentType === 'application/pdf' && pdfHud) {
    pdfHud.initPdfHud({
      isEnabled: isSiteEnabled,
      onSnip: () => modes.enterSnipMode(),
      onSpotlight: () => modes.enterSpotlightMode(),
    });
  }

  if (chrome.runtime?.id) {
    try {
      chrome.storage.local.get({ enabled: true, openMode: 'new_tab', cleanTracking: true, securityCheck: true, inspectLinks: false, disabledHosts: [] }, (res) => {
        if (!chrome.runtime.lastError && res) applyStorageUpdate(res);
      });
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'local') return;
        applyStorageUpdate({
          enabled: changes.enabled ? changes.enabled.newValue : undefined,
          openMode: changes.openMode ? changes.openMode.newValue : undefined,
          cleanTracking: changes.cleanTracking ? changes.cleanTracking.newValue : undefined,
          securityCheck: changes.securityCheck ? changes.securityCheck.newValue : undefined,
          inspectLinks: changes.inspectLinks ? changes.inspectLinks.newValue : undefined,
          disabledHosts: changes.disabledHosts ? changes.disabledHosts.newValue : undefined,
        });
      });
    } catch (_) {}
  }

  function clearOverlay(immediate) {
    clearTimeout(hideTimer); hideTimer = null;
    const ui = getUI();
    if (!ui) { activeState = null; return; }
    ui.root.classList.remove('visible', 'launching', 'hint-only');
    if (immediate) {
      activeState = null;
      ui.hitPoly.setAttribute('points', ''); ui.poly.setAttribute('points', ''); ui.brackets.setAttribute('d', '');
    } else {
      const prev = activeState;
      setTimeout(() => {
        const curUI = getUI();
        if (activeState === prev && curUI && !curUI.root.classList.contains('visible')) {
          activeState = null;
          curUI.hitPoly.setAttribute('points', ''); curUI.poly.setAttribute('points', ''); curUI.brackets.setAttribute('d', '');
        }
      }, 130);
    }
  }

  function scheduleHide() {
    if (hideTimer) return;
    hideTimer = setTimeout(() => { hideTimer = null; if (activeState && !activeState.isLaunching) clearOverlay(false); }, HIDE_GRACE_MS);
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
    if (linkHover) linkHover.hideLinkOverlay();
    if (!activeState || (activeState.el && !activeState.el.isConnected)) { clearOverlay(true); return; }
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
    qr.payload = classifyPayload(qr.data, { cleanTracking: settings.cleanTracking });

    const ptsStr = cornersToPointsAttr(vc);
    inst.poly.setAttribute('points', ptsStr);
    inst.hitPoly.setAttribute('points', ptsStr);
    inst.brackets.setAttribute('d', buildCornerBracketsPath(vc));
    applyPayloadToPill(inst.pillRefs, qr.payload);

    if (activeState.isHintOnly) {
      inst.root.classList.add('hint-only');
    } else {
      inst.root.classList.remove('hint-only');
      const scanSource = activeState.type === 'snip' ? 'snip' : activeState.type === 'context' ? 'context' : 'hover';
      recordQRScan(qr.data, scanSource, false);
      const refreshOverlay = () => {
        if (activeState && activeState.qrs[activeState.activeIndex] === qr && getUI()) {
          applyPayloadToPill(inst.pillRefs, qr.payload);
          activeState.pillBox = positionPillNearBox(inst.pillRefs.pill, cornersBounds(activeState.viewportCorners));
        }
      };
      maybeResolveShortener(qr.payload, () => {
        refreshOverlay();
        if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(qr.payload, refreshOverlay, 'qr');
      });
      if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(qr.payload, refreshOverlay, 'qr');
    }
    activeState.pillBox = positionPillNearBox(inst.pillRefs.pill, box);
    inst.root.classList.add('visible');
  }

  function isPointerInActiveZone(x, y) {
    if (!activeState || !activeState.viewportCorners) return false;
    if (pointInCorners(x, y, activeState.viewportCorners, 18)) return true;
    const pb = activeState.pillBox;
    if (pb && !activeState.isHintOnly) {
      const ui = getUI();
      if (ui && ui.pillRefs && ui.pillRefs.hoverCard) {
        const hc = ui.pillRefs.hoverCard.getBoundingClientRect();
        if (hc.width > 0 && x >= hc.left - 8 && x <= hc.right + 8 && y >= hc.top - 8 && y <= hc.bottom + 8) return true;
      }
      if (x >= pb.minX - 12 && x <= pb.maxX + 12 && y >= pb.minY - 12 && y <= pb.maxY + 12) return true;
      const qb = cornersBounds(activeState.viewportCorners);
      const bMinX = Math.min(qb.minX, pb.minX) - 10, bMaxX = Math.max(qb.maxX, pb.maxX) + 10;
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
    if (state.qrs.length === 1 && Math.max(elRect.width, elRect.height) <= 650) return { index: 0, isHintOnly: false };
    return { index: nearestIndex, isHintOnly: true };
  }

  async function processHoverAt(clientX, clientY, seq) {
    if (!isSiteEnabled() || modes.isBusy()) return;
    const ui = getUI();
    const candidates = findCandidatesAt(clientX, clientY, ui && ui.host);
    if (candidates.length === 0) { if (!isPointerInActiveZone(clientX, clientY)) scheduleHide(); return; }
    for (const cand of candidates) {
      if (seq !== scanSeq) return;
      const res = await scanCandidate(cand, clientX, clientY, withCleanScreenshot);
      if (seq !== scanSeq) return;
      if (res && res.qrs && res.qrs.length > 0) {
        cancelHide();
        const nextState = { el: cand.el, type: cand.type, srcW: res.srcW, srcH: res.srcH, qrs: res.qrs, activeIndex: 0, isHintOnly: false, isLaunching: false };
        const picked = pickBestQRForCursor(nextState, clientX, clientY);
        nextState.activeIndex = picked.index; nextState.isHintOnly = picked.isHintOnly;
        activeState = nextState;
        renderActiveOverlay();
        return;
      }
    }
    if (!isPointerInActiveZone(clientX, clientY)) scheduleHide();
  }

  window.addEventListener('pointermove', (e) => {
    if (!isSiteEnabled() || modes.isBusy() || e.pointerType === 'touch') {
      if (linkHover && (!isSiteEnabled() || modes.isBusy())) linkHover.hideLinkOverlay();
      return;
    }
    lastPointer = { x: e.clientX, y: e.clientY };
    if (activeState) {
      if (activeState.isLaunching) return;
      if (activeState.qrs.length > 1 || activeState.isHintOnly) {
        const picked = pickBestQRForCursor(activeState, e.clientX, e.clientY);
        if (picked.index !== activeState.activeIndex || picked.isHintOnly !== activeState.isHintOnly) {
          activeState.activeIndex = picked.index; activeState.isHintOnly = picked.isHintOnly;
          cancelHide(); renderActiveOverlay(); return;
        }
      }
      if (isPointerInActiveZone(e.clientX, e.clientY)) { cancelHide(); return; }
      scheduleHide();
    }
    if (linkHover) linkHover.handlePointerMove(e, Boolean(activeState));
    const seq = ++scanSeq;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => processHoverAt(e.clientX, e.clientY, seq), HOVER_DEBOUNCE_MS);
  }, { passive: true, capture: true });

  window.addEventListener('pointerdown', async (e) => {
    if (!isSiteEnabled() || modes.isBusy() || e.pointerType !== 'touch') return;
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
    if (linkHover) linkHover.hideLinkOverlay();
    if (modes.isSpotlightActive()) { modes.closeSpotlight(); return; }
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
  window.addEventListener('blur', () => { clearOverlay(true); modes.closeSnipMode(); if (linkHover) linkHover.hideLinkOverlay(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearOverlay(true); modes.closeSpotlight(); modes.closeSnipMode(); if (linkHover) linkHover.hideLinkOverlay(); }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (linkHover) linkHover.hideLinkOverlay();
      if (modes.isSnipActive()) { e.preventDefault(); modes.closeSnipMode(); return; }
      if (modes.isSpotlightActive()) { e.preventDefault(); modes.closeSpotlight(); return; }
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
        if (modes.isSpotlightActive()) modes.closeSpotlight(); else modes.enterSpotlightMode();
      } else if (e.code === 'KeyS' || k === 's') {
        e.preventDefault(); e.stopPropagation();
        if (modes.isSnipActive()) modes.closeSnipMode(); else modes.enterSnipMode();
      }
    }
  }, { capture: true });

  if (chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
      if (!msg || typeof msg.type !== 'string') return false;
      if (IS_TOP_FRAME && msg.type === 'TRIGGER_SPOTLIGHT') { modes.enterSpotlightMode(); sendResponse({ ok: true }); return false; }
      if (IS_TOP_FRAME && msg.type === 'TRIGGER_SNIP') { modes.enterSnipMode(); sendResponse({ ok: true }); return false; }
      if (msg.type === 'SHOW_CONTEXT_EMPTY') { showToast('No QR code found in image', uiHandlers); sendResponse({ ok: true }); return false; }
      if (msg.type === 'SHOW_CONTEXT_RESULT') { modes.showContextMenuResults(msg.qrs, msg.width, msg.height, msg.srcUrl); sendResponse({ ok: true }); return false; }
      if (msg.type === 'SHOW_CONTEXT_SVG' && msg.svgText) { modes.showContextMenuSvg(msg.svgText, msg.srcUrl); sendResponse({ ok: true }); return false; }
      return false;
    });
  }
})();
