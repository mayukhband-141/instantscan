(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload || {};
  const { safeSendMessage } = root.InstantScanScanner || {};
  const { copyPayloadValue, activatePayload, openHeadlessPayload, maybeAnalyzeSecurity } = root.InstantScanUI || {};

  if (!classifyPayload || !safeSendMessage || !activatePayload) return;

  const HUD_CSS = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
    }
    .pdf-hud-dock {
      position: fixed;
      right: 22px;
      bottom: 22px;
      z-index: 2147483647;
      pointer-events: auto;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 8px;
      max-width: min(360px, calc(100vw - 32px));
      color: #f1f3f4;
      animation: hudIn 180ms cubic-bezier(0.2, 0.8, 0.2, 1);
    }
    .pdf-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px 6px 11px;
      border-radius: 999px;
      background: rgba(24, 26, 30, 0.94);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 8px 26px rgba(0, 0, 0, 0.42);
      font-size: 12px;
    }
    .pdf-tag {
      font-size: 10px; font-weight: 700; color: #8ab4f8;
      background: rgba(138, 180, 248, 0.16); padding: 2px 6px; border-radius: 999px;
    }
    .pdf-btn {
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      color: #e8eaed; border-radius: 999px;
      padding: 4px 10px; font-size: 11.5px; font-weight: 600; cursor: pointer;
      transition: background 140ms ease, transform 140ms ease;
    }
    .pdf-btn:hover { background: rgba(255, 255, 255, 0.16); }
    .pdf-btn.primary {
      position: relative; overflow: hidden;
      background: linear-gradient(135deg, #8ab4f8, #669df6);
      border-color: #8ab4f8; color: #111317; font-weight: 700;
    }
    .pdf-btn.primary:hover { transform: translateY(-1px); box-shadow: 0 3px 10px rgba(138, 180, 248, 0.35); }
    .pdf-btn.is-loading { pointer-events: none; opacity: 0.85; }
    .pdf-close {
      border: none; background: transparent; color: #9aa0a6;
      width: 22px; height: 22px; border-radius: 999px;
      display: grid; place-items: center; font-size: 14px; cursor: pointer;
    }
    .pdf-close:hover { background: rgba(242, 139, 130, 0.2); color: #f28b82; }
    .pdf-panel {
      width: 340px;
      background: rgba(20, 22, 26, 0.96);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 13px;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
      padding: 10px;
      display: flex;
      flex-direction: column;
      gap: 8px;
    }
    .pdf-hdr { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .pdf-title { font-size: 12px; font-weight: 700; color: #f1f3f4; display: flex; align-items: center; gap: 6px; }
    .pdf-hdr-actions { display: flex; align-items: center; gap: 4px; }
    .pdf-list { display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow-y: auto; }
    .pdf-card {
      background: rgba(255, 255, 255, 0.05);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 9px; padding: 8px 9px;
      display: flex; flex-direction: column; gap: 6px;
    }
    .pdf-card-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .pdf-card-url { font-size: 12px; font-weight: 600; color: #ffffff; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
    .pdf-chip { font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; flex-shrink: 0; background: rgba(255, 255, 255, 0.1); color: #bdc1c6; }
    .pdf-chip.safe { background: rgba(129, 201, 149, 0.16); color: #81c995; }
    .pdf-chip.caution { background: rgba(253, 214, 99, 0.18); color: #fdd663; }
    .pdf-chip.danger { background: rgba(242, 139, 130, 0.2); color: #f28b82; }
    .pdf-card-actions { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
    .pdf-card-left { display: flex; gap: 5px; }
    @keyframes hudIn { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: translateY(0); } }
  `;

  let hostEl = null;
  let dockEl = null;
  let dismissed = false;
  let currentHooks = null;

  function ensureHudDom() {
    if (hostEl && hostEl.isConnected && dockEl) return dockEl;
    hostEl = document.createElement('div');
    hostEl.id = 'lensqr-pdf-hud-host';
    hostEl.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; pointer-events: none !important;';
    const shadow = hostEl.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = HUD_CSS;
    dockEl = document.createElement('div');
    dockEl.className = 'pdf-hud-dock';
    shadow.append(style, dockEl);
    (document.body || document.documentElement).appendChild(hostEl);
    return dockEl;
  }

  function destroyHud() {
    if (hostEl && hostEl.isConnected) hostEl.remove();
    hostEl = null;
    dockEl = null;
  }

  function renderPillBar(label, primaryText, onPrimary, showSnip) {
    if (dismissed) return;
    const dock = ensureHudDom();
    dock.textContent = '';

    const pill = document.createElement('div');
    pill.className = 'pdf-pill';

    const tag = document.createElement('span');
    tag.className = 'pdf-tag';
    tag.textContent = 'PDF';
    pill.appendChild(tag);

    if (label) {
      const txt = document.createElement('span');
      txt.textContent = label;
      pill.appendChild(txt);
    }

    if (primaryText && onPrimary) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'pdf-btn primary';
      pBtn.textContent = primaryText;
      pBtn.addEventListener('click', () => onPrimary(pBtn));
      pill.appendChild(pBtn);
    }

    if (showSnip && currentHooks && currentHooks.onSnip) {
      const sBtn = document.createElement('button');
      sBtn.type = 'button';
      sBtn.className = 'pdf-btn';
      sBtn.textContent = 'Snip';
      sBtn.addEventListener('click', () => currentHooks.onSnip());
      pill.appendChild(sBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pdf-close';
    closeBtn.title = 'Dismiss';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      dismissed = true;
      destroyHud();
    });
    pill.appendChild(closeBtn);
    dock.appendChild(pill);
  }

  function renderQrCards(qrs, numPages) {
    if (dismissed) return;
    const dock = ensureHudDom();
    dock.textContent = '';

    const panel = document.createElement('div');
    panel.className = 'pdf-panel';

    const hdr = document.createElement('div');
    hdr.className = 'pdf-hdr';
    const title = document.createElement('div');
    title.className = 'pdf-title';
    const tag = document.createElement('span');
    tag.className = 'pdf-tag';
    tag.textContent = 'PDF';
    const countTxt = document.createElement('span');
    countTxt.textContent = `${qrs.length} QR code${qrs.length === 1 ? '' : 's'} found`;
    title.append(tag, countTxt);

    const hdrActions = document.createElement('div');
    hdrActions.className = 'pdf-hdr-actions';
    if (currentHooks && currentHooks.onSnip) {
      const snipBtn = document.createElement('button');
      snipBtn.type = 'button';
      snipBtn.className = 'pdf-btn';
      snipBtn.textContent = 'Snip';
      snipBtn.addEventListener('click', () => currentHooks.onSnip());
      hdrActions.appendChild(snipBtn);
    }
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'pdf-close';
    closeBtn.title = 'Dismiss';
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      dismissed = true;
      destroyHud();
    });
    hdrActions.appendChild(closeBtn);
    hdr.append(title, hdrActions);

    const list = document.createElement('div');
    list.className = 'pdf-list';
    const cleanTracking = root.__instantScanCleanTracking !== false;

    for (const item of qrs.slice(0, 6)) {
      const payload = classifyPayload(item.data, { cleanTracking });
      const card = document.createElement('div');
      card.className = 'pdf-card';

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
        prevBtn.addEventListener('click', (e) => {
          openHeadlessPayload(payload, e.ctrlKey || e.metaKey, card, null, true);
        });
        left.appendChild(prevBtn);
      }

      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'pdf-btn primary';
      const defaultLabel = payload.kind === 'url' || payload.kind === 'action' ? 'Open ↗' : 'Copy';
      openBtn.textContent = defaultLabel;
      openBtn.addEventListener('click', (e) => {
        openBtn.classList.add('is-loading');
        openBtn.textContent = 'Opening…';
        const resetBtn = (doneText) => {
          if (!openBtn.isConnected) return;
          openBtn.classList.remove('is-loading');
          openBtn.textContent = doneText;
          setTimeout(() => { if (openBtn.isConnected) openBtn.textContent = defaultLabel; }, 800);
        };
        if (payload.kind === 'url' || payload.kind === 'action' || payload.kind === 'vcard') {
          activatePayload(payload, e.button === 1 || e.ctrlKey || e.metaKey, card, null, () => resetBtn('Opened ✓'));
        } else {
          activatePayload(payload, false, card, null);
          setTimeout(() => resetBtn('Copied ✓'), 200);
        }
      });

      actions.append(left, openBtn);
      card.append(top, actions);
      list.appendChild(card);
    }

    panel.append(hdr, list);
    dock.appendChild(panel);
  }

  function runManualScan(btn) {
    if (btn) {
      btn.classList.add('is-loading');
      btn.textContent = 'Scanning…';
    }
    safeSendMessage({ type: 'SCAN_PDF_TAB', url: location.href, mode: 'manual' }, (res) => {
      if (dismissed) return;
      if (res && res.ok && Array.isArray(res.qrs)) {
        if (res.qrs.length > 0) renderQrCards(res.qrs, res.numPages || 1);
        else renderPillBar('No QR in first 12p', null, null, true);
      } else if (currentHooks && currentHooks.onSpotlight) {
        currentHooks.onSpotlight();
      } else {
        renderPillBar('Try Snip region', null, null, true);
      }
    });
  }

  function initPdfHud(hooks) {
    currentHooks = hooks || {};
    if (dismissed) return;
    if (document.contentType !== 'application/pdf') return;

    const startProbe = () => {
      if (currentHooks.isEnabled && !currentHooks.isEnabled()) return;
      const loadingTimer = setTimeout(() => {
        if (!dismissed && !dockEl) renderPillBar('Scanning PDF…', null, null, true);
      }, 180);

      safeSendMessage({ type: 'SCAN_PDF_TAB', url: location.href, mode: 'auto' }, (res) => {
        clearTimeout(loadingTimer);
        if (dismissed) return;
        if (res && res.ok) {
          if (res.isLarge) {
            renderPillBar(`${res.numPages}p`, 'Scan PDF', runManualScan, true);
          } else if (Array.isArray(res.qrs) && res.qrs.length > 0) {
            renderQrCards(res.qrs, res.numPages || 1);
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
