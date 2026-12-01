(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload || {};
  const { positionPillNearBox } = root.InstantScanGeometry || {};
  const {
    createPillDOM, applyPayloadToPill, maybeResolveShortener, maybeAnalyzeSecurity,
    copyPayloadValue, openHeadlessPayload,
  } = root.InstantScanUI || {};
  const { OVERLAY_CSS } = root.InstantScanStyles || {};

  if (!classifyPayload || !positionPillNearBox || !createPillDOM || !OVERLAY_CSS) return;

  const HOVER_DELAY_MS = 140;
  const HIDE_DELAY_MS = 180;

  let hostEl = null;
  let pillRefs = null;
  let activeEl = null;
  let activePayload = null;
  let activeBox = null;
  let hoverTimer = null;
  let hideTimer = null;

  function resolveRawUrl(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed || trimmed.startsWith('#')) return null;
    const normalized = trimmed.replace(/[\u0000-\u0020]+/g, '');
    if (/^(javascript|data|vbscript|file|blob):/i.test(normalized)) {
      return null;
    }
    try {
      const parsed = new URL(trimmed, location.href);
      return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
    } catch (_) {
      return null;
    }
  }

  function extractFromOnclick(el) {
    const attr = el.getAttribute && el.getAttribute('onclick');
    if (!attr) return null;
    const m = attr.match(/(?:window\.open|location\.href\s*=|location\.assign|location\.replace)\s*\(?\s*['"]([^'"]+)['"]/i);
    return m ? m[1] : null;
  }

  function extractElementEndpoint(target) {
    let el = target && target.nodeType === 1 ? target : target && target.parentElement;
    for (let depth = 0; el && depth < 6; depth++, el = el.parentElement) {
      if (el.id === 'lensqr-overlay-host' || el.id === 'lensqr-link-host') return null;
      const tag = (el.tagName || '').toUpperCase();
      const role = (el.getAttribute && (el.getAttribute('role') || '')).toLowerCase();
      const isInteractive =
        tag === 'A' || tag === 'BUTTON' || tag === 'AREA' ||
        (tag === 'INPUT' && /^(submit|button|image)$/i.test(el.type || '')) ||
        role === 'button' || role === 'link' ||
        (el.hasAttribute && (el.hasAttribute('data-href') || el.hasAttribute('data-url') || el.hasAttribute('data-link')));

      if (!isInteractive) continue;

      let raw = null;
      if (tag === 'A' || tag === 'AREA') raw = el.getAttribute('href');
      if (!raw && el.hasAttribute) {
        raw = el.getAttribute('formaction') || el.getAttribute('data-href') ||
          el.getAttribute('data-url') || el.getAttribute('data-link') || el.getAttribute('data-target');
      }
      if (!raw) raw = extractFromOnclick(el);
      if (!raw && (tag === 'BUTTON' || (tag === 'INPUT' && el.type === 'submit'))) {
        const form = el.form || (el.closest && el.closest('form'));
        if (form && form.getAttribute('action')) raw = form.getAttribute('action');
      }

      const resolved = resolveRawUrl(raw);
      if (resolved) return { el, rawUrl: resolved };
    }
    return null;
  }

  function ensureLinkUI() {
    if (hostEl && hostEl.isConnected && pillRefs) return;
    hostEl = document.createElement('div');
    hostEl.id = 'lensqr-link-host';
    hostEl.setAttribute(
      'style',
      'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483646 !important; pointer-events: none !important;'
    );
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS + '\n.lens-link-wrap { position: fixed; inset: 0; pointer-events: none; opacity: 0; transition: opacity 110ms ease; }\n.lens-link-wrap.visible { opacity: 1; }';

    const wrap = document.createElement('div');
    wrap.className = 'lens-link-wrap';
    pillRefs = createPillDOM();
    wrap.appendChild(pillRefs.pill);
    shadow.append(style, wrap);

    pillRefs.copyBtn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (activePayload) copyPayloadValue(activePayload, pillRefs);
    });
    pillRefs.headlessBtn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (activePayload && activePayload.kind === 'url') {
        openHeadlessPayload(activePayload, e.button === 1 || e.ctrlKey || e.metaKey, wrap, hideLinkOverlay, false);
      }
    });
    const openDirectLink = (e) => {
      if (!activePayload || activePayload.kind !== 'url' || e.button === 2) return;
      e.preventDefault(); e.stopPropagation();
      const targetUrl = (activePayload.resolvedShort && activePayload.resolvedShort.finalUrl) || activePayload.url;
      if (!targetUrl) return;
      const inNewTab = e.button === 1 || e.ctrlKey || e.metaKey;
      wrap.classList.add('launching');
      setTimeout(() => {
        wrap.classList.remove('launching');
        hideLinkOverlay();
        if (inNewTab) window.open(targetUrl, '_blank', 'noopener,noreferrer');
        else window.location.assign(targetUrl);
      }, 175);
    };
    pillRefs.pill.addEventListener('click', openDirectLink);
    pillRefs.pill.addEventListener('auxclick', (e) => { if (e.button === 1) openDirectLink(e); });
    pillRefs.copyBtn.addEventListener('mouseenter', () => { pillRefs.hcAction.textContent = 'Copy endpoint link'; });
    pillRefs.headlessBtn.addEventListener('mouseenter', () => { pillRefs.hcAction.textContent = 'Open endpoint in Isolated Preview'; });
    pillRefs.pill.addEventListener('mouseenter', () => {
      clearTimeout(hideTimer);
      const r = pillRefs.pill.getBoundingClientRect();
      pillRefs.hoverCard.classList.toggle('flip-up', r.bottom + 155 > window.innerHeight);
    });
    pillRefs.pill.addEventListener('mouseleave', () => {
      pillRefs.hcAction.textContent = pillRefs.pill.dataset.defaultHint || 'Endpoint Preview';
      scheduleHide();
    });

    (document.documentElement || document.body).appendChild(hostEl);
    hostEl._wrap = wrap;
  }

  function hideLinkOverlay() {
    clearTimeout(hoverTimer);
    clearTimeout(hideTimer);
    activeEl = null;
    activePayload = null;
    activeBox = null;
    if (hostEl && hostEl._wrap) hostEl._wrap.classList.remove('visible');
  }

  function scheduleHide() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hideLinkOverlay, HIDE_DELAY_MS);
  }

  function isPointerOverLinkUI(x, y) {
    if (!activeEl || !pillRefs || !hostEl || !hostEl._wrap.classList.contains('visible')) return false;
    const pr = pillRefs.pill.getBoundingClientRect();
    if (x >= pr.left - 8 && x <= pr.right + 8 && y >= pr.top - 8 && y <= pr.bottom + 8) return true;
    const hc = pillRefs.hoverCard.getBoundingClientRect();
    if (hc.width > 0 && x >= hc.left - 8 && x <= hc.right + 8 && y >= hc.top - 8 && y <= hc.bottom + 8) return true;
    return false;
  }

  function showForEndpoint(el, rawUrl) {
    ensureLinkUI();
    const cleanTracking = root.__instantScanCleanTracking !== false;
    const payload = classifyPayload(rawUrl, { cleanTracking });
    if (payload.kind !== 'url') { hideLinkOverlay(); return; }

    activeEl = el;
    activePayload = payload;
    const r = el.getBoundingClientRect();
    activeBox = { minX: r.left, minY: r.top, maxX: r.right, maxY: r.bottom };

    const refresh = () => {
      if (activeEl !== el || !pillRefs) return;
      applyPayloadToPill(pillRefs, payload);
      pillRefs.pill.dataset.defaultHint = 'Click to open · Shield for Isolated Preview';
      pillRefs.hcAction.textContent = pillRefs.pill.dataset.defaultHint;
      positionPillNearBox(pillRefs.pill, activeBox);
    };

    refresh();
    hostEl._wrap.classList.add('visible');

    maybeResolveShortener(payload, () => {
      refresh();
      if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(payload, refresh, 'link');
    });
    if (maybeAnalyzeSecurity) maybeAnalyzeSecurity(payload, refresh, 'link');
  }

  function handlePointerMove(e, qrActive) {
    if (root.__instantScanInspectLinks !== true || qrActive) {
      if (activeEl) hideLinkOverlay();
      return;
    }
    if (isPointerOverLinkUI(e.clientX, e.clientY)) {
      clearTimeout(hideTimer);
      return;
    }
    const found = extractElementEndpoint(e.target);
    if (!found) {
      clearTimeout(hoverTimer);
      if (activeEl) scheduleHide();
      return;
    }
    clearTimeout(hideTimer);
    if (found.el === activeEl) return;
    clearTimeout(hoverTimer);
    hoverTimer = setTimeout(() => showForEndpoint(found.el, found.rawUrl), HOVER_DELAY_MS);
  }

  root.InstantScanLinkHover = { handlePointerMove, hideLinkOverlay, extractElementEndpoint };
})(typeof self !== 'undefined' ? self : globalThis);
