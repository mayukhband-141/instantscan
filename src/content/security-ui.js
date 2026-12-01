(function (root) {
  'use strict';

  const { safeSendMessage } = root.InstantScanScanner || {};
  const securityMemo = new Map();

  function formatAgeShort(ageDays) {
    if (ageDays == null) return '';
    if (ageDays < 30) return `${ageDays}d old`;
    if (ageDays < 365) return `${Math.floor(ageDays / 30)}mo old`;
    return `${Math.floor(ageDays / 365)}y old`;
  }

  function renderSecuritySummary(refs, payload, effectiveBlocked) {
    refs.hcSec.textContent = '';
    const sec = payload.securityReport;
    if (effectiveBlocked) {
      refs.secTag.style.display = 'inline-block';
      refs.secTag.className = 'lens-sec-tag sec-danger';
      refs.secTag.textContent = 'BLOCKED';
      return;
    }
    if (payload.kind !== 'url' || root.__instantScanSecurityCheck === false) {
      refs.secTag.style.display = 'none';
      return;
    }
    if (!sec) {
      refs.secTag.style.display = 'inline-block';
      refs.secTag.className = 'lens-sec-tag sec-pending';
      refs.secTag.textContent = 'SCAN';
      const chip = document.createElement('span');
      chip.className = 'lens-hc-chip';
      chip.textContent = 'Checking URL & domain…';
      refs.hcSec.appendChild(chip);
      return;
    }
    const cls = sec.verdict === 'danger' ? 'sec-danger' : sec.verdict === 'caution' ? 'sec-caution' : 'sec-safe';
    refs.secTag.style.display = 'inline-block';
    refs.secTag.className = `lens-sec-tag ${cls}`;
    refs.secTag.textContent = sec.verdict === 'danger' ? 'RISK' : sec.verdict === 'caution' ? 'CAUTION' : 'SAFE';

    const addChip = (text, tone) => {
      const s = document.createElement('span');
      s.className = `lens-hc-chip ${tone || ''}`;
      s.textContent = text;
      refs.hcSec.appendChild(s);
    };
    addChip(`${sec.label} (${sec.score}/100)`, sec.verdict === 'danger' ? 'danger' : sec.verdict === 'caution' ? 'warn' : 'ok');
    addChip(`Risk ${sec.dlPercent}%`, sec.dlPercent >= 60 ? 'danger' : sec.dlPercent >= 35 ? 'warn' : 'ok');
    if (sec.rdap && sec.rdap.available) {
      const regTxt = [sec.rdap.registrar, formatAgeShort(sec.rdap.ageDays)].filter(Boolean).join(' · ');
      if (regTxt) addChip(regTxt, sec.rdap.ageDays != null && sec.rdap.ageDays <= 30 ? 'danger' : 'ok');
    }
    for (const f of (sec.factors || []).slice(0, 3)) {
      if (f.level === 'danger' || f.level === 'warn') addChip(f.text, f.level);
    }
  }

  function maybeAnalyzeSecurity(payload, onAnalyzed, source) {
    if (!payload || payload.kind !== 'url' || !payload.url || root.__instantScanSecurityCheck === false) return;
    if (payload.isShortener && !payload.resolvedShort) return;
    const targetUrl = (payload.resolvedShort && payload.resolvedShort.finalUrl) || payload.url;
    const src = source === 'link' ? 'link' : 'qr';
    const memoKey = `${src}:${targetUrl}`;
    if (payload.securityReport && payload._secTarget === memoKey) return;
    const cached = securityMemo.get(memoKey);
    if (cached) {
      payload.securityReport = cached;
      payload._secTarget = memoKey;
      onAnalyzed();
      return;
    }
    if (payload._secChecking === memoKey) return;
    payload._secChecking = memoKey;
    safeSendMessage({ type: 'CHECK_LINK_SECURITY', url: targetUrl, source: src }, (res) => {
      payload._secChecking = null;
      if (res && res.ok && res.report) {
        if (securityMemo.size > 150) securityMemo.clear();
        securityMemo.set(memoKey, res.report);
        payload.securityReport = res.report;
        payload._secTarget = memoKey;
        onAnalyzed();
      }
    });
  }

  root.InstantScanSecurityUI = { renderSecuritySummary, maybeAnalyzeSecurity };
})(typeof self !== 'undefined' ? self : globalThis);
