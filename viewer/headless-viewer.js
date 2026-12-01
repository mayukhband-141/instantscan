'use strict';

const STRICT_PREVIEW_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none';";

function escapeHtml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isHttpUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function buildSandboxErrorDoc(message) {
  const safe = escapeHtml(message || 'Network error');
  return `<meta http-equiv="Content-Security-Policy" content="${STRICT_PREVIEW_CSP}"><body style="font-family:sans-serif;padding:24px;"><h3>Could not fetch preview</h3><p>${safe}</p></body>`;
}

function buildSandboxTextDoc(text) {
  return `<meta http-equiv="Content-Security-Policy" content="${STRICT_PREVIEW_CSP}"><pre style="font-family:monospace;padding:16px;white-space:pre-wrap;word-break:break-word;">${escapeHtml(text)}</pre>`;
}

function buildStaticPreviewDoc(html, baseUrl) {
  const safeBase = isHttpUrl(baseUrl) ? escapeHtml(baseUrl) : '';
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${STRICT_PREVIEW_CSP}">`;
  const baseTag = safeBase ? `<base href="${safeBase}" target="_blank">` : '';
  const headInject = baseTag ? `${cspMeta}\n${baseTag}` : cspMeta;

  const cleaned = String(html || '')
    .replace(/<meta\b[^>]*http-equiv\s*=\s*(['"]?)(?:content-security-policy|refresh)\1[^>]*>/gi, '')
    .replace(/<base\b[^>]*>/gi, '');

  const prefixRe = /^(\s*(?:<!--[\s\S]*?-->\s*)*(?:<!doctype[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<html\b[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<head\b[^>]*>)?)/i;
  return cleaned.replace(prefixRe, (m) => (m ? `${m}\n${headInject}\n` : `${headInject}\n`));
}

function extractPreviewStats(html) {
  const src = String(html || '');
  const titleMatch = src.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return {
    scriptCount: (src.match(/<script\b/gi) || []).length,
    formCount: (src.match(/<form\b/gi) || []).length,
    iframeCount: (src.match(/<iframe\b/gi) || []).length,
    pageTitle: titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '(none)',
  };
}

function initViewer() {
  const params = new URLSearchParams(location.search);
  const targetUrl = params.get('url') || '';

  const urlBar = document.getElementById('urlBar');
  const verdictBadge = document.getElementById('verdictBadge');
  const scoreNum = document.getElementById('scoreNum');
  const scoreSub = document.getElementById('scoreSub');
  const metaGrid = document.getElementById('metaGrid');
  const factorsList = document.getElementById('factorsList');
  const telemetryBox = document.getElementById('telemetryBox');
  const sandboxFrame = document.getElementById('sandboxFrame');
  const sourceView = document.getElementById('sourceView');
  const remoteView = document.getElementById('remoteView');
  const tabPreview = document.getElementById('tabPreview');
  const tabSource = document.getElementById('tabSource');
  const btnRemote = document.getElementById('btnRemote');
  const btnOpenLive = document.getElementById('btnOpenLive');

  let currentVerdict = 'safe';
  let resolvedLiveUrl = targetUrl;
  let headlessEndpoint = '';
  const isFromQr = params.get('qr') === '1';

  function setActiveTab(tab) {
    tabPreview.classList.toggle('active', tab === 'preview');
    tabSource.classList.toggle('active', tab === 'source');
    btnRemote.classList.toggle('active', tab === 'remote');
    sandboxFrame.style.display = tab === 'preview' ? 'block' : 'none';
    sourceView.style.display = tab === 'source' ? 'block' : 'none';
    remoteView.style.display = tab === 'remote' ? 'block' : 'none';
  }

  function addMeta(label, value) {
    const div = document.createElement('div');
    div.className = 'meta-item';
    const b = document.createElement('b');
    b.textContent = label;
    const span = document.createElement('span');
    span.textContent = value;
    div.append(b, span);
    metaGrid.appendChild(div);
  }

  function renderSecurityReport(report) {
    if (!report) return;
    currentVerdict = report.verdict;
    verdictBadge.className = `verdict-badge ${report.verdict}`;
    verdictBadge.textContent = `${report.label} · ${report.score}/100`;
    scoreNum.textContent = `${report.score}/100`;
    scoreSub.textContent = `${report.label} (URL Heuristic: ${report.dlPercent}%)`;

    metaGrid.textContent = '';
    addMeta('URL Heuristic', `${report.dlPercent}% risk`);
    if (report.rdap && report.rdap.available) {
      addMeta('Registrar', report.rdap.registrar || 'Unknown');
      addMeta('Domain Age', report.rdap.ageDays != null ? `${report.rdap.ageDays} days` : 'Unknown');
    } else {
      addMeta('RDAP', report.rdap && report.rdap.skipped ? 'Skipped (local/private)' : 'Unavailable');
    }
    if (report.dns && report.dns.available) {
      addMeta('DNS (DoH)', report.dns.nxdomain ? 'NXDOMAIN' : report.dns.resolved ? 'Resolved' : 'No A record');
    }

    factorsList.textContent = '';
    for (const f of report.factors || []) {
      const li = document.createElement('li');
      li.className = f.level || 'info';
      li.textContent = f.text;
      factorsList.appendChild(li);
    }
  }

  async function boot() {
    if (!isHttpUrl(targetUrl)) {
      urlBar.textContent = 'Invalid or blocked URL';
      telemetryBox.textContent = 'Only http/https URLs can be inspected.';
      return;
    }
    urlBar.textContent = targetUrl;
    urlBar.title = targetUrl;

    const stored = await chrome.storage.local.get({ headlessEndpoint: '' });
    const candidateEndpoint = (stored.headlessEndpoint || '').trim();
    if (isHttpUrl(candidateEndpoint)) {
      headlessEndpoint = candidateEndpoint;
      btnRemote.style.display = 'inline-block';
      btnRemote.title = `Send URL to remote headless endpoint: ${headlessEndpoint}`;
    }

    chrome.runtime.sendMessage({ type: 'CHECK_LINK_SECURITY', url: targetUrl, source: 'viewer' }, (res) => {
      if (res && res.ok && res.report) renderSecurityReport(res.report);
    });

    chrome.runtime.sendMessage({ type: 'FETCH_HEADLESS_PREVIEW', url: targetUrl }, (res) => {
      if (!res || !res.ok) {
        const errText = (res && res.error) || 'Network error';
        telemetryBox.textContent = `Fetch failed: ${errText}`;
        sandboxFrame.srcdoc = buildSandboxErrorDoc(errText);
        sandboxFrame.classList.add('ready');
        return;
      }

      if (res.finalUrl && isHttpUrl(res.finalUrl)) resolvedLiveUrl = res.finalUrl;
      const hdrs = res.headers || {};
      const headerSummary = [
        hdrs.server ? `Server: ${hdrs.server}` : '',
        hdrs.xfo ? `XFO: ${hdrs.xfo}` : '',
        hdrs.csp ? 'CSP: present' : '',
      ].filter(Boolean).join(' · ');

      if (res.isBinary) {
        const kb = Math.max(1, Math.round((res.byteLength || 0) / 1024));
        const info = `Binary/non-HTML payload (${res.contentType}, ${res.byteLength ? `~${kb} KB` : 'size unknown'}) — skipped preview to prevent corrupted rendering.`;
        telemetryBox.textContent =
          `HTTP ${res.status} ${res.statusText} · Type: ${res.contentType}\n` +
          `Final URL: ${res.finalUrl}${res.redirected ? ' (redirected)' : ''}` +
          (headerSummary ? `\n${headerSummary}` : '');
        sourceView.textContent = info;
        sandboxFrame.srcdoc = buildSandboxTextDoc(info);
        sandboxFrame.classList.add('ready');
        return;
      }

      const html = res.html || '';
      const stats = extractPreviewStats(html);
      telemetryBox.textContent =
        `HTTP ${res.status} ${res.statusText} · Type: ${res.contentType}\n` +
        `Title: ${stats.pageTitle}\n` +
        `Final URL: ${res.finalUrl}${res.redirected ? ' (redirected)' : ''}\n` +
        `Blocked in preview: ${stats.scriptCount} scripts, ${stats.formCount} forms, ${stats.iframeCount} frames (+ strict CSP blocks external subresources).` +
        (headerSummary ? `\n${headerSummary}` : '');

      sourceView.textContent = html || '(empty response)';
      if (/html|xhtml/i.test(res.contentType)) {
        sandboxFrame.srcdoc = buildStaticPreviewDoc(html, res.finalUrl || targetUrl);
      } else {
        sandboxFrame.srcdoc = buildSandboxTextDoc(html);
      }
      sandboxFrame.classList.add('ready');
    });
  }

  tabPreview.addEventListener('click', () => setActiveTab('preview'));
  tabSource.addEventListener('click', () => setActiveTab('source'));
  btnRemote.addEventListener('click', async () => {
    setActiveTab('remote');
    if (!isHttpUrl(headlessEndpoint)) return;
    remoteView.textContent = `Requesting remote headless render from ${headlessEndpoint}…`;
    try {
      const res = await fetch(headlessEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'omit',
        body: JSON.stringify({ url: targetUrl }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`.trim());
      const data = await res.json();
      remoteView.textContent = '';
      if (data && typeof data.screenshotBase64 === 'string' && /^[A-Za-z0-9+/=\r\n]+$/.test(data.screenshotBase64.trim())) {
        const img = document.createElement('img');
        img.src = `data:image/png;base64,${data.screenshotBase64.trim()}`;
        remoteView.appendChild(img);
      } else {
        remoteView.textContent = JSON.stringify(data, null, 2);
      }
    } catch (err) {
      remoteView.textContent = `Remote headless error: ${err && err.message ? err.message : err}`;
    }
  });

  btnOpenLive.addEventListener('click', () => {
    if (!isHttpUrl(resolvedLiveUrl) || btnOpenLive.dataset.busy === '1') return;
    if (currentVerdict === 'danger' && !confirm('InstantScan flagged this link as High Risk. Open in a live browser tab anyway?')) {
      return;
    }
    btnOpenLive.dataset.busy = '1';
    btnOpenLive.classList.add('is-loading');
    const prevTxt = btnOpenLive.textContent;
    btnOpenLive.textContent = 'Opening…';
    if (isFromQr) {
      chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw: targetUrl, visited: true, source: 'preview' });
    }
    setTimeout(() => {
      btnOpenLive.classList.remove('is-loading');
      btnOpenLive.textContent = prevTxt;
      btnOpenLive.dataset.busy = '';
      chrome.tabs.create({ url: resolvedLiveUrl, active: true });
    }, 185);
  });

  boot();
}

if (typeof module === 'object' && module.exports) {
  module.exports = {
    STRICT_PREVIEW_CSP,
    escapeHtml,
    isHttpUrl,
    buildSandboxErrorDoc,
    buildSandboxTextDoc,
    buildStaticPreviewDoc,
    extractPreviewStats,
  };
} else if (typeof document !== 'undefined') {
  initViewer();
}
