(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload || {};
  const { cornersBounds } = root.InstantScanDecode || {};
  const { cornersToPointsAttr, buildCornerBracketsPath, positionPillNearBox } = root.InstantScanGeometry || {};
  const { safeSendMessage } = root.InstantScanScanner || {};
  const { activatePayload, openHeadlessPayload, maybeAnalyzeSecurity } = root.InstantScanUI || {};

  if (!classifyPayload || !safeSendMessage || !activatePayload) return;

  const HUD_CSS = `
    :host { all: initial; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif; }
    .pdf-pin-layer { position: fixed; inset: 0; pointer-events: none; z-index: 1; }
    .pdf-pin-svg { position: fixed; inset: 0; width: 100vw; height: 100vh; pointer-events: none; overflow: visible; }
    .pdf-pin-poly { fill: rgba(138, 180, 248, 0.12); stroke: rgba(138, 180, 248, 0.5); stroke-width: 1.5; pointer-events: none; }
    .pdf-pin-hit { fill: transparent; pointer-events: auto; cursor: pointer; transition: fill 140ms ease; }
    .pdf-pin-hit:hover { fill: rgba(138, 180, 248, 0.22); }
    .pdf-pin-brackets {
      fill: none; stroke: #8ab4f8; stroke-width: 3; stroke-linecap: round; stroke-linejoin: round;
      pointer-events: none; filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.7));
    }
    .pdf-hud-dock {
      position: fixed; right: 22px; bottom: 22px; z-index: 3; pointer-events: auto;
      display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
      max-width: min(360px, calc(100vw - 32px)); color: #f1f3f4;
      animation: hudIn 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .pdf-pill {
      display: inline-flex; align-items: center; gap: 6px; padding: 6px 8px 6px 11px; border-radius: 999px;
      background: rgba(24, 26, 30, 0.94); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.16); box-shadow: 0 8px 26px rgba(0, 0, 0, 0.42); font-size: 12px;
    }
    .pdf-tag {
      font-size: 10px; font-weight: 700; color: #8ab4f8;
      background: rgba(138, 180, 248, 0.16); padding: 2px 6px; border-radius: 999px;
    }
    .pdf-btn {
      border: 1px solid rgba(255, 255, 255, 0.14); background: rgba(255, 255, 255, 0.08);
      color: #e8eaed; border-radius: 999px; padding: 4px 10px; font-size: 11.5px; font-weight: 600;
      cursor: pointer; transition: background 140ms ease, transform 140ms ease;
    }
    .pdf-btn:hover { background: rgba(255, 255, 255, 0.16); }
    .pdf-btn.primary {
      background: linear-gradient(135deg, #8ab4f8, #669df6); border-color: #8ab4f8; color: #111317; font-weight: 700;
    }
    .pdf-btn.primary:hover { transform: translateY(-1px); box-shadow: 0 3px 10px rgba(138, 180, 248, 0.35); }
    .pdf-btn.is-loading { pointer-events: none; opacity: 0.85; }
    .pdf-close {
      border: none; background: transparent; color: #9aa0a6; width: 22px; height: 22px; border-radius: 999px;
      display: grid; place-items: center; font-size: 14px; cursor: pointer; flex-shrink: 0;
    }
    .pdf-close:hover { background: rgba(242, 139, 130, 0.2); color: #f28b82; }
    .pdf-panel {
      width: 340px; background: rgba(20, 22, 26, 0.96); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 13px; box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
      padding: 10px; display: flex; flex-direction: column; gap: 8px;
    }
    .pdf-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .pdf-title { font-size: 12px; font-weight: 700; color: #f1f3f4; display: flex; align-items: center; gap: 6px; }
    .pdf-hdr-actions { display: flex; align-items: center; gap: 4px; }
    .pdf-list { display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow-y: auto; }
    .pdf-card {
      background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 9px; padding: 8px 9px; display: flex; flex-direction: column; gap: 6px; color: #f1f3f4;
    }
    .pdf-card.anchored {
      position: fixed; left: 0; top: 0; z-index: 2; pointer-events: auto; width: 292px; max-width: calc(100vw - 24px);
      background: rgba(18, 20, 24, 0.96); backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(138, 180, 248, 0.34); border-radius: 11px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55);
      animation: pinFade 160ms ease;
    }
    .pdf-card-top { display: flex; align-items: center; justify-content: space-between; gap: 5px; }
    .pdf-card-url {
      font-size: 12px; font-weight: 600; color: #fff; overflow: hidden; text-overflow: ellipsis;
      white-space: nowrap; min-width: 0; flex: 1;
    }
    .pdf-chip {
      font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; flex-shrink: 0;
      background: rgba(255, 255, 255, 0.1); color: #bdc1c6;
    }
    .pdf-chip.safe { background: rgba(129, 201, 149, 0.16); color: #81c995; }
    .pdf-chip.caution { background: rgba(253, 214, 99, 0.18); color: #fdd663; }
    .pdf-chip.danger { background: rgba(242, 139, 130, 0.2); color: #f28b82; }
    .pdf-card-actions { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .pdf-card-left { display: flex; gap: 5px; }
    @keyframes hudIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes pinFade { from { opacity: 0; } to { opacity: 1; } }
  `;

  let hostEl = null;
  let pinLayer = null;
  let dockEl = null;
  let dismissed = false;
  let currentHooks = null;
  let lastResults = null;
  let relocateTimer = null;
  let relocateBusy = false;
  let listenersBound = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function btn(text, className, onClick) {
    const node = el('button', className, text);
    node.type = 'button';
    if (onClick) node.addEventListener('click', onClick);
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, v);
    return node;
  }

  function ensureHudDom() {
    if (hostEl && hostEl.isConnected && dockEl && pinLayer) return { dockEl, pinLayer };
    hostEl = document.createElement('div');
    hostEl.id = 'lensqr-pdf-hud-host';
    hostEl.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = HUD_CSS;
    pinLayer = el('div', 'pdf-pin-layer');
    dockEl = el('div', 'pdf-hud-dock');
    shadow.append(style, pinLayer, dockEl);
    (document.body || document.documentElement).appendChild(hostEl);
    return { dockEl, pinLayer };
  }

  function clearRelocateTimer() {
    if (relocateTimer) {
      clearTimeout(relocateTimer);
      relocateTimer = null;
    }
  }

  function onViewInteract(e) {
    if (!lastResults || !lastResults.qrs.length || dismissed) return;
    if (e.type === 'keydown' && !/^(Arrow|Page|Home|End| |\+|-|=|0)/.test(e.key || '')) return;
    scheduleRelocate(260);
  }

  function bindViewListeners() {
    if (listenersBound) return;
    listenersBound = true;
    window.addEventListener('resize', onViewInteract, { passive: true });
    window.addEventListener('wheel', onViewInteract, { capture: true, passive: true });
    window.addEventListener('keydown', onViewInteract, { capture: true, passive: true });
  }

  function unbindViewListeners() {
    if (!listenersBound) return;
    listenersBound = false;
    window.removeEventListener('resize', onViewInteract, { passive: true });
    window.removeEventListener('wheel', onViewInteract, { capture: true, passive: true });
    window.removeEventListener('keydown', onViewInteract, { capture: true, passive: true });
  }

  function destroyHud() {
    clearRelocateTimer();
    unbindViewListeners();
    if (hostEl && hostEl.isConnected) hostEl.remove();
    hostEl = null;
    pinLayer = null;
    dockEl = null;
  }

  function dismissAll() {
    dismissed = true;
    lastResults = null;
    destroyHud();
  }

  function makeCloseButton(onClick) {
    const closeBtn = btn('×', 'pdf-close', onClick || dismissAll);
    closeBtn.title = 'Dismiss';
    return closeBtn;
  }

  function renderPillBar(label, primaryText, onPrimary, showSnip, keepPins) {
    if (dismissed) return;
    const { dockEl: dock, pinLayer: pins } = ensureHudDom();
    if (!keepPins) pins.textContent = '';
    dock.textContent = '';

    const pill = el('div', 'pdf-pill');
    pill.appendChild(el('span', 'pdf-tag', 'PDF'));
    if (label) pill.appendChild(el('span', '', label));
    if (primaryText && onPrimary) pill.appendChild(btn(primaryText, 'pdf-btn primary', (e) => onPrimary(e.currentTarget)));
    if (showSnip && currentHooks && currentHooks.onSnip) pill.appendChild(btn('Snip', 'pdf-btn', () => currentHooks.onSnip()));
    pill.appendChild(makeCloseButton());
    dock.appendChild(pill);
  }

  function buildQrCard(item, numPages, opts) {
    const cleanTracking = root.__instantScanCleanTracking !== false;
    const payload = classifyPayload(item.data, { cleanTracking });
    const anchored = Boolean(opts && opts.anchored);

    const card = document.createElement('div');
    card.className = anchored ? 'pdf-card anchored' : 'pdf-card';

    const top = document.createElement('div');
    top.className = 'pdf-card-top';
    const urlSpan = document.createElement('span');
    urlSpan.className = 'pdf-card-url';
    urlSpan.textContent = payload.kind === 'url' ? payload.host + (payload.path || '') : payload.host || payload.raw;
    urlSpan.title = payload.url || payload.raw;
    top.appendChild(urlSpan);

    if (numPages > 1 && item.pageNum) {
      const pg = document.createElement('span');
      pg.className = 'pdf-chip';
      pg.textContent = `p.${item.pageNum}`;
      top.appendChild(pg);
    }

    const secChip = document.createElement('span');
    secChip.className = 'pdf-chip';
    secChip.style.display = 'none';
    top.appendChild(secChip);
    if (anchored) top.appendChild(makeCloseButton(opts.onDismissOne));

    if (payload.kind === 'url' && maybeAnalyzeSecurity) {
      maybeAnalyzeSecurity(payload, () => {
        const r = payload.securityReport;
        if (!r || !secChip.isConnected) return;
        secChip.style.display = 'inline-block';
        secChip.className = `pdf-chip ${r.verdict}`;
        secChip.textContent = r.verdict === 'danger' ? 'RISK' : r.verdict === 'caution' ? 'CAUTION' : 'SAFE';
      }, 'qr');
    }

    const actions = document.createElement('div');
    actions.className = 'pdf-card-actions';
    const left = document.createElement('div');
    left.className = 'pdf-card-left';

    const copyVal = (payload.structured && (payload.structured.password || payload.structured.secret)) || payload.url || payload.raw;
    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'pdf-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(copyVal);
        copyBtn.textContent = 'Copied';
        setTimeout(() => { if (copyBtn.isConnected) copyBtn.textContent = 'Copy'; }, 900);
      } catch (_) {}
    });
    left.appendChild(copyBtn);

    if (payload.kind === 'url' && openHeadlessPayload) {
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'pdf-btn';
      prevBtn.textContent = 'Preview';
      prevBtn.addEventListener('click', (e) => openHeadlessPayload(payload, e.ctrlKey || e.metaKey, card, null, true));
      left.appendChild(prevBtn);
    }

    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'pdf-btn primary';
    const defaultLabel = payload.kind === 'url' || payload.kind === 'action' ? 'Open ↗' : 'Copy';
    openBtn.textContent = defaultLabel;
    const triggerOpen = (bgTab) => {
      openBtn.classList.add('is-loading');
      openBtn.textContent = 'Opening…';
      const resetBtn = (doneText) => {
        if (!openBtn.isConnected) return;
        openBtn.classList.remove('is-loading');
        openBtn.textContent = doneText;
        setTimeout(() => { if (openBtn.isConnected) openBtn.textContent = defaultLabel; }, 800);
      };
      if (payload.kind === 'url' || payload.kind === 'action' || payload.kind === 'vcard') {
        activatePayload(payload, bgTab, card, null, () => resetBtn('Opened ✓'));
      } else {
        activatePayload(payload, false, card, null);
        setTimeout(() => resetBtn('Copied ✓'), 200);
      }
    };
    openBtn.addEventListener('click', (e) => triggerOpen(e.button === 1 || e.ctrlKey || e.metaKey));

    actions.append(left, openBtn);
    card.append(top, actions);
    return { card, triggerOpen };
  }

  function applyScreenLocations(locations) {
    if (!lastResults || !Array.isArray(locations)) return false;
    const unused = locations.slice();
    let changed = false;
    lastResults.qrs = lastResults.qrs.map((item) => {
      const idx = unused.findIndex((u) => u && u.data === item.data);
      const nextCorners = idx !== -1 ? unused.splice(idx, 1)[0].corners : null;
      if (Boolean(nextCorners) !== Boolean(item.screenCorners)) changed = true;
      else if (nextCorners && item.screenCorners && Math.hypot(nextCorners.topLeft.x - item.screenCorners.topLeft.x, nextCorners.topLeft.y - item.screenCorners.topLeft.y) > 4) {
        changed = true;
      }
      return nextCorners ? { ...item, screenCorners: nextCorners } : { ...item, screenCorners: undefined };
    });
    return changed;
  }

  function runRelocate() {
    if (dismissed || !lastResults || !lastResults.qrs.length || relocateBusy) return;
    if (document.hidden || (currentHooks && currentHooks.isEnabled && !currentHooks.isEnabled())) return;
    relocateBusy = true;
    const payloads = lastResults.qrs.map((q) => q.data);
    safeSendMessage({ type: 'LOCATE_PDF_QRS', payloads, dpr: window.devicePixelRatio || 1 }, (res) => {
      relocateBusy = false;
      if (dismissed || !lastResults || !res || !res.ok || !Array.isArray(res.locations)) return;
      if (applyScreenLocations(res.locations)) renderQrCards(lastResults.qrs, lastResults.numPages);
    });
  }

  function scheduleRelocate(delayMs) {
    clearRelocateTimer();
    relocateTimer = setTimeout(() => {
      relocateTimer = null;
      runRelocate();
    }, delayMs);
  }

  function renderQrCards(qrs, numPages) {
    if (dismissed) return;
    const capped = qrs.slice(0, 6);
    lastResults = { qrs: capped, numPages };
    bindViewListeners();

    const { dockEl: dock, pinLayer: pins } = ensureHudDom();
    pins.textContent = '';
    dock.textContent = '';

    const canAnchor = Boolean(cornersBounds && cornersToPointsAttr && buildCornerBracketsPath && positionPillNearBox);
    const anchored = canAnchor ? capped.filter((it) => it && it.screenCorners) : [];
    const docked = canAnchor ? capped.filter((it) => !it || !it.screenCorners) : capped;

    if (anchored.length > 0) {
      const svg = svgEl('svg', { class: 'pdf-pin-svg', viewBox: `0 0 ${window.innerWidth} ${window.innerHeight}` });
      pins.appendChild(svg);

      const placedRects = [];
      for (const item of anchored) {
        const { card, triggerOpen } = buildQrCard(item, numPages, {
          anchored: true,
          onDismissOne: () => {
            const remaining = lastResults ? lastResults.qrs.filter((x) => x !== item) : [];
            if (remaining.length === 0) dismissAll();
            else renderQrCards(remaining, numPages);
          },
        });
        pins.appendChild(card);
        placedRects.push(positionPillNearBox(card, cornersBounds(item.screenCorners), placedRects));

        const ptsAttr = cornersToPointsAttr(item.screenCorners);
        const poly = svgEl('polygon', { class: 'pdf-pin-poly', points: ptsAttr });
        const brackets = svgEl('path', { class: 'pdf-pin-brackets', d: buildCornerBracketsPath(item.screenCorners) });
        const hit = svgEl('polygon', { class: 'pdf-pin-hit', points: ptsAttr });
        hit.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          triggerOpen(e.button === 1 || e.ctrlKey || e.metaKey);
        });
        svg.append(poly, brackets, hit);
      }
    }

    if (docked.length === 0) {
      renderPillBar(`${anchored.length} pinned`, null, null, true, true);
      return;
    }

    const panel = el('div', 'pdf-panel');
    const hdr = el('div', 'pdf-hdr');
    const title = el('div', 'pdf-title');
    title.append(
      el('span', 'pdf-tag', 'PDF'),
      el('span', '', anchored.length ? `${docked.length} more in PDF` : `${capped.length} QR code${capped.length === 1 ? '' : 's'} found`)
    );
    const hdrActions = el('div', 'pdf-hdr-actions');
    if (currentHooks && currentHooks.onSnip) hdrActions.appendChild(btn('Snip', 'pdf-btn', () => currentHooks.onSnip()));
    hdrActions.appendChild(makeCloseButton());
    hdr.append(title, hdrActions);

    const list = el('div', 'pdf-list');
    for (const item of docked) list.appendChild(buildQrCard(item, numPages, { anchored: false }).card);
    panel.append(hdr, list);
    dock.appendChild(panel);
  }

  function runManualScan(btn) {
    if (btn) {
      btn.classList.add('is-loading');
      btn.textContent = 'Scanning…';
    }
    safeSendMessage({ type: 'SCAN_PDF_TAB', url: location.href, mode: 'manual', dpr: window.devicePixelRatio || 1 }, (res) => {
      if (dismissed) return;
      if (res && res.ok && Array.isArray(res.qrs)) {
        if (res.qrs.length > 0) {
          renderQrCards(res.qrs, res.numPages || 1);
          if (!res.qrs.some((q) => q && q.screenCorners)) scheduleRelocate(450);
        } else {
          renderPillBar('No QR in first 12p', null, null, true);
        }
      } else if (currentHooks && currentHooks.onSpotlight) {
        currentHooks.onSpotlight();
      } else {
        renderPillBar('Try Snip region', null, null, true);
      }
    });
  }

  function initPdfHud(hooks) {
    currentHooks = hooks || {};
    if (dismissed || document.contentType !== 'application/pdf') return;

    const startProbe = () => {
      if (dismissed || (currentHooks.isEnabled && !currentHooks.isEnabled())) return;
      if (document.hidden) {
        const onVis = () => {
          if (!document.hidden) {
            document.removeEventListener('visibilitychange', onVis);
            startProbe();
          }
        };
        document.addEventListener('visibilitychange', onVis);
        return;
      }

      const loadingTimer = setTimeout(() => {
        if (!dismissed && !dockEl) renderPillBar('Scanning PDF…', null, null, true);
      }, 180);

      safeSendMessage({ type: 'SCAN_PDF_TAB', url: location.href, mode: 'auto', dpr: window.devicePixelRatio || 1 }, (res) => {
        clearTimeout(loadingTimer);
        if (dismissed) return;
        if (res && res.ok) {
          if (res.isLarge) {
            renderPillBar(`${res.numPages}p`, 'Scan PDF', runManualScan, true);
          } else if (Array.isArray(res.qrs) && res.qrs.length > 0) {
            renderQrCards(res.qrs, res.numPages || 1);
            if (!res.qrs.some((q) => q && q.screenCorners)) scheduleRelocate(450);
          } else {
            renderPillBar('No auto QR', null, null, true);
          }
          return;
        }
        renderPillBar('', 'Scan View', () => currentHooks.onSpotlight && currentHooks.onSpotlight(), true);
      });
    };

    if (document.body) setTimeout(startProbe, 120);
    else window.addEventListener('DOMContentLoaded', () => setTimeout(startProbe, 120), { once: true });
  }

  function setEnabled(enabled) {
    if (!enabled) destroyHud();
    else if (!dismissed && currentHooks && !dockEl) initPdfHud(currentHooks);
  }

  root.InstantScanPdfHud = { initPdfHud, destroyHud, setEnabled };
})(typeof self !== 'undefined' ? self : globalThis);
