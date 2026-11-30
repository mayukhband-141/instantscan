(function (root) {
  'use strict';

  const { OVERLAY_CSS, ICONS } = root.InstantScanStyles || {};
  const { safeSendMessage } = root.InstantScanScanner || {};
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const LAUNCH_ANIM_MS = 115;

  const shortUrlMemo = new Map();
  const faviconMemo = new Map();
  let ui = null;
  let toastTimer = null;

  function createPillDOM() {
    const pill = document.createElement('div');
    pill.className = 'lens-pill';

    const badge = document.createElement('span');
    badge.className = 'lens-badge';
    badge.innerHTML = ICONS.url;

    const textWrap = document.createElement('span');
    textWrap.className = 'lens-text';
    const hostSpan = document.createElement('span');
    hostSpan.className = 'lens-host';
    const pathSpan = document.createElement('span');
    pathSpan.className = 'lens-path';
    textWrap.append(hostSpan, pathSpan);

    const warnTag = document.createElement('span');
    warnTag.className = 'lens-warn-tag';
    warnTag.style.display = 'none';

    const cleanTag = document.createElement('span');
    cleanTag.className = 'lens-clean-tag';
    cleanTag.style.display = 'none';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'lens-copy-btn';
    copyBtn.title = 'Copy';
    copyBtn.setAttribute('aria-label', 'Copy QR content');
    copyBtn.innerHTML = ICONS.copy;

    const launchIcon = document.createElement('span');
    launchIcon.className = 'lens-launch-icon';
    launchIcon.innerHTML = ICONS.launch;

    pill.append(badge, textWrap, cleanTag, warnTag, copyBtn, launchIcon);
    return { pill, badge, textWrap, hostSpan, pathSpan, cleanTag, warnTag, copyBtn, launchIcon };
  }

  function createOverlayOutline() {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'lens-svg');
    const poly = document.createElementNS(SVG_NS, 'polygon');
    poly.setAttribute('class', 'lens-poly');
    const brackets = document.createElementNS(SVG_NS, 'path');
    brackets.setAttribute('class', 'lens-brackets');
    const hitPoly = document.createElementNS(SVG_NS, 'polygon');
    hitPoly.setAttribute('class', 'lens-hit');
    svg.append(poly, brackets, hitPoly);
    return { svg, poly, brackets, hitPoly };
  }

  function ensureUI(handlers) {
    if (ui && ui.host.isConnected) return ui;

    const host = document.createElement('div');
    host.id = 'lensqr-overlay-host';
    host.setAttribute(
      'style',
      'all: initial !important; position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; z-index: 2147483647 !important; pointer-events: none !important; contain: layout style !important;'
    );

    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_CSS;

    const rootEl = document.createElement('div');
    rootEl.className = 'lens-root';
    const { svg, poly, brackets, hitPoly } = createOverlayOutline();
    const pillRefs = createPillDOM();
    rootEl.append(svg, pillRefs.pill);

    const spotlight = document.createElement('div');
    spotlight.className = 'lens-spotlight';
    const spotBackdrop = document.createElement('div');
    spotBackdrop.className = 'lens-spotlight-backdrop';
    const spotItemsLayer = document.createElement('div');
    const spotHud = document.createElement('div');
    spotHud.className = 'lens-hud';
    spotlight.append(spotBackdrop, spotItemsLayer, spotHud);

    const snip = document.createElement('div');
    snip.className = 'lens-snip';
    const snipBox = document.createElement('div');
    snipBox.className = 'lens-snip-box';
    const snipHud = document.createElement('div');
    snipHud.className = 'lens-hud';
    snipHud.textContent = 'Drag over any QR code · Esc to cancel';
    snip.append(snipBox, snipHud);

    const toast = document.createElement('div');
    toast.className = 'lens-toast';
    shadow.append(style, rootEl, spotlight, snip, toast);

    hitPoly.addEventListener('mousedown', (e) => {
      if (e.button === 2) {
        hitPoly.style.pointerEvents = 'none';
        setTimeout(() => { if (hitPoly.isConnected) hitPoly.style.pointerEvents = 'auto'; }, 50);
      }
    });

    hitPoly.addEventListener('click', (e) => handlers.onHoverTap(e));
    hitPoly.addEventListener('auxclick', (e) => { if (e.button === 1) handlers.onHoverTap(e); });
    pillRefs.pill.addEventListener('click', (e) => handlers.onHoverTap(e));
    pillRefs.pill.addEventListener('auxclick', (e) => { if (e.button === 1) handlers.onHoverTap(e); });
    pillRefs.copyBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlers.onHoverCopy();
    });
    spotBackdrop.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlers.onCloseSpotlight();
    });

    (document.documentElement || document.body).appendChild(host);
    ui = {
      host, shadow, root: rootEl, svg, poly, brackets, hitPoly, pillRefs,
      spotlight, spotItemsLayer, spotHud, snip, snipBox, toast,
    };
    return ui;
  }

  function getUI() {
    return ui;
  }

  function showToast(msg, handlers) {
    const inst = ensureUI(handlers);
    inst.toast.textContent = msg;
    inst.toast.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { if (ui) ui.toast.classList.remove('visible'); }, 1800);
  }

  async function withCleanScreenshot(fn) {
    const prevDisplay = ui ? ui.host.style.display : '';
    if (ui) {
      ui.host.style.display = 'none';
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    try {
      return await fn();
    } finally {
      if (ui) ui.host.style.display = prevDisplay;
    }
  }

  function getCopyTarget(payload) {
    if (payload.kind === 'wifi' && payload.structured && payload.structured.password) {
      return { value: payload.structured.password, feedback: 'Password copied' };
    }
    if (payload.kind === 'otp' && payload.structured && payload.structured.secret) {
      return { value: payload.structured.secret, feedback: 'Secret copied' };
    }
    if (payload.kind === 'vcard' && payload.structured) {
      return { value: payload.structured.tel || payload.structured.email || payload.raw, feedback: 'Contact copied' };
    }
    return { value: payload.raw, feedback: 'Copied to clipboard' };
  }

  function fallbackCopy(text, cb) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;';
      document.documentElement.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      cb();
    } catch (_) {}
  }

  function copyPayloadValue(payload, refs) {
    const { value, feedback } = getCopyTarget(payload);
    if (!value) return;
    safeSendMessage({ type: 'RECORD_SCAN', raw: payload.raw });

    const showCopied = () => {
      if (!refs || !refs.hostSpan.isConnected) return;
      refs.hostSpan.textContent = feedback;
      refs.pathSpan.textContent = '';
      refs.hostSpan.classList.add('lens-status');
      setTimeout(() => {
        if (refs.hostSpan.isConnected) {
          refs.hostSpan.classList.remove('lens-status');
          applyPayloadToPill(refs, payload);
        }
      }, 1100);
    };

    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(value).then(showCopied).catch(() => fallbackCopy(value, showCopied));
    } else {
      fallbackCopy(value, showCopied);
    }
  }

  function downloadVCard(payload) {
    try {
      const vcf = (payload.structured && payload.structured.vcf) || payload.raw;
      const baseName = ((payload.structured && payload.structured.name) || 'contact')
        .replace(/[^a-z0-9_-]+/gi, '_').replace(/^_+|_+$/g, '') || 'contact';
      const url = URL.createObjectURL(new Blob([vcf], { type: 'text/vcard;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${baseName}.vcf`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (_) {}
  }

  function maybeAttachFavicon(refs, url) {
    let origin;
    try {
      const u = new URL(url);
      if (u.protocol !== 'https:') return;
      origin = u.origin;
    } catch (_) {
      return;
    }
    const setIcon = (dataUrl) => {
      if (!refs.badge.isConnected || refs.pill.dataset.favOrigin !== origin) return;
      const img = document.createElement('img');
      img.className = 'lens-favicon';
      img.alt = '';
      img.onload = () => {
        if (refs.badge.isConnected && refs.pill.dataset.favOrigin === origin) {
          refs.badge.textContent = '';
          refs.badge.appendChild(img);
        }
      };
      img.src = dataUrl;
    };
    refs.pill.dataset.favOrigin = origin;
    if (faviconMemo.has(origin)) {
      const cached = faviconMemo.get(origin);
      if (cached) setIcon(cached);
      return;
    }
    safeSendMessage({ type: 'GET_FAVICON', url }, (res) => {
      const val = res && res.ok && res.dataUrl ? res.dataUrl : null;
      if (faviconMemo.size > 100) faviconMemo.clear();
      faviconMemo.set(origin, val);
      if (val) setIcon(val);
    });
  }

  function applyPayloadToPill(refs, payload) {
    const resolved = payload.resolvedShort;
    const effectiveBlocked = payload.kind === 'blocked' || (resolved && resolved.blocked);
    const warnings = (resolved && !resolved.blocked ? resolved.warnings : payload.warnings) || [];
    const hasCaution = !effectiveBlocked && warnings.length > 0;

    refs.pill.className = 'lens-pill';
    refs.pill.dataset.favOrigin = '';
    refs.hostSpan.classList.remove('lens-status');

    if (effectiveBlocked) {
      refs.pill.classList.add('kind-blocked');
      refs.badge.innerHTML = ICONS.blocked;
      refs.hostSpan.textContent = resolved && resolved.blocked ? 'Blocked redirect: ' : 'Blocked: ';
      refs.pathSpan.textContent = payload.raw;
      refs.pill.title = 'Unsafe URI scheme blocked';
      refs.cleanTag.style.display = 'none';
      refs.warnTag.style.display = 'none';
      refs.launchIcon.style.display = 'none';
      return;
    }

    if (payload.kind === 'url') {
      refs.pill.classList.add(hasCaution ? 'kind-caution' : 'kind-url');
      refs.badge.innerHTML = hasCaution ? ICONS.caution : ICONS.url;
      if (resolved && resolved.changed && resolved.finalHost) {
        refs.hostSpan.textContent = `${payload.host} → ${resolved.finalHost}`;
        refs.pathSpan.textContent = resolved.finalPath || '';
        refs.pill.title = `${payload.url} → ${resolved.finalUrl} — Click to open`;
        if (!hasCaution) maybeAttachFavicon(refs, resolved.finalUrl || payload.url);
      } else {
        refs.hostSpan.textContent = payload.host;
        refs.pathSpan.textContent = payload.path;
        refs.pill.title = `${payload.url} — Click to open${payload.wasCleaned ? ` (cleaned ${payload.cleanedCount} tracker${payload.cleanedCount === 1 ? '' : 's'})` : ''}`;
        if (!hasCaution) maybeAttachFavicon(refs, payload.url);
      }
      refs.cleanTag.textContent = payload.wasCleaned ? 'CLEAN' : '';
      refs.cleanTag.style.display = payload.wasCleaned ? 'inline-block' : 'none';
      const labelMap = { punycode: 'IDN', ip_address: 'IP', insecure_http: 'HTTP' };
      refs.warnTag.textContent = hasCaution ? labelMap[warnings[0]] || 'WARN' : '';
      refs.warnTag.style.display = hasCaution ? 'inline-block' : 'none';
      refs.launchIcon.style.display = 'grid';
      return;
    }

    refs.cleanTag.style.display = 'none';
    refs.warnTag.style.display = 'none';
    const meta = {
      wifi: ['kind-wifi', ICONS.wifi, 'Click to copy Wi-Fi password', 'none'],
      otp: ['kind-otp', ICONS.otp, '2FA secret masked — Click to copy secret', 'none'],
      vcard: ['kind-vcard', ICONS.vcard, 'Click to save .vcf contact', 'grid'],
      action: ['kind-url', ICONS.url, `${payload.url} — Click to open`, 'grid'],
    }[payload.kind];

    if (meta) {
      refs.pill.classList.add(meta[0]);
      refs.badge.innerHTML = meta[1];
      refs.hostSpan.textContent = payload.host;
      refs.pathSpan.textContent = payload.path || '';
      refs.pill.title = meta[2];
      refs.launchIcon.style.display = meta[3];
    } else {
      refs.pill.classList.add('kind-text');
      refs.badge.innerHTML = ICONS.text;
      refs.hostSpan.textContent = payload.raw;
      refs.pathSpan.textContent = '';
      refs.pill.title = `${payload.raw} — Click to copy`;
      refs.launchIcon.style.display = 'none';
    }
  }

  function maybeResolveShortener(payload, onResolved) {
    if (!payload || payload.kind !== 'url' || !payload.isShortener || payload.resolvedShort || !payload.url) return;
    const cached = shortUrlMemo.get(payload.url);
    if (cached) {
      payload.resolvedShort = cached;
      onResolved();
      return;
    }
    if (payload._resolving) return;
    payload._resolving = true;
    safeSendMessage({ type: 'RESOLVE_SHORT_URL', url: payload.url }, (res) => {
      payload._resolving = false;
      if (res && res.ok) {
        shortUrlMemo.set(payload.url, res);
        payload.resolvedShort = res;
        onResolved();
      }
    });
  }

  function activatePayload(payload, backgroundTab, animTarget, refs, onFinish) {
    const blocked = payload.kind === 'blocked' || (payload.resolvedShort && payload.resolvedShort.blocked);
    if (blocked) {
      if (refs) { refs.hostSpan.textContent = 'Unsafe link blocked'; refs.pathSpan.textContent = ''; }
      return;
    }

    if (payload.kind === 'wifi' || payload.kind === 'otp' || payload.kind === 'text' || payload.kind === 'empty') {
      if (animTarget) animTarget.classList.add('launching');
      copyPayloadValue(payload, refs);
      setTimeout(() => { if (animTarget) animTarget.classList.remove('launching'); }, 180);
      return;
    }

    if (animTarget) animTarget.classList.add('launching');
    setTimeout(() => {
      if (payload.kind === 'vcard') {
        safeSendMessage({ type: 'RECORD_SCAN', raw: payload.raw });
        downloadVCard(payload);
      } else if (payload.kind === 'action' && payload.url) {
        safeSendMessage({ type: 'RECORD_SCAN', raw: payload.raw });
        try {
          const a = document.createElement('a');
          a.href = payload.url;
          a.rel = 'noopener noreferrer';
          a.click();
        } catch (_) {}
      } else if (payload.kind === 'url' && payload.url) {
        safeSendMessage({ type: 'OPEN_QR_LINK', raw: payload.raw, backgroundTab }, (res) => {
          if (!res || !res.ok) {
            if (backgroundTab) window.open(payload.url, '_blank', 'noopener,noreferrer');
            else window.location.assign(payload.url);
          }
        });
      }
      if (animTarget) animTarget.classList.remove('launching');
      if (onFinish) onFinish();
    }, LAUNCH_ANIM_MS);
  }

  root.InstantScanUI = {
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
  };
})(typeof self !== 'undefined' ? self : globalThis);
