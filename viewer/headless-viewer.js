'use strict';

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
let headlessEndpoint = '';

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
  scoreSub.textContent = `${report.label} (DL: ${report.dlPercent}%)`;

  metaGrid.textContent = '';
  addMeta('DL Model', `${report.dlPercent}% risk`);
  if (report.rdap && report.rdap.available) {
    addMeta('Registrar', report.rdap.registrar || 'Unknown');
    addMeta('Domain Age', report.rdap.ageDays != null ? `${report.rdap.ageDays} days` : 'Unknown');
  } else {
    addMeta('RDAP', 'Unavailable');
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

function injectBaseTag(html, baseUrl) {
  const safeBase = baseUrl.replace(/"/g, '&quot;');
  const baseTag = `<base href="${safeBase}" target="_blank">`;
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head[^>]*>/i, (m) => `${m}\n${baseTag}`);
  }
  return `${baseTag}\n${html}`;
}

async function init() {
  if (!/^https?:\/\//i.test(targetUrl)) {
    urlBar.textContent = 'Invalid or blocked URL';
    telemetryBox.textContent = 'Only http/https URLs can be inspected.';
    return;
  }
  urlBar.textContent = targetUrl;
  urlBar.title = targetUrl;

  const stored = await chrome.storage.local.get({ headlessEndpoint: '' });
  headlessEndpoint = (stored.headlessEndpoint || '').trim();
  if (headlessEndpoint) btnRemote.style.display = 'inline-block';

  chrome.runtime.sendMessage({ type: 'CHECK_LINK_SECURITY', url: targetUrl }, (res) => {
    if (res && res.ok && res.report) renderSecurityReport(res.report);
  });

  chrome.runtime.sendMessage({ type: 'FETCH_HEADLESS_PREVIEW', url: targetUrl }, (res) => {
    if (!res || !res.ok) {
      telemetryBox.textContent = `Fetch failed: ${(res && res.error) || 'network error'}`;
      sandboxFrame.srcdoc = `<body style="font-family:sans-serif;padding:24px;"><h3>Could not fetch preview</h3><p>${(res && res.error) || 'Network error'}</p></body>`;
      return;
    }

    const html = res.html || '';
    const scriptCount = (html.match(/<script\b/gi) || []).length;
    const formCount = (html.match(/<form\b/gi) || []).length;
    const iframeCount = (html.match(/<iframe\b/gi) || []).length;
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim() : '(none)';

    telemetryBox.textContent =
      `HTTP ${res.status} ${res.statusText} · Type: ${res.contentType}\n` +
      `Title: ${pageTitle}\n` +
      `Final URL: ${res.finalUrl}${res.redirected ? ' (redirected)' : ''}\n` +
      `Blocked elements in sandbox: ${scriptCount} scripts, ${formCount} forms, ${iframeCount} iframes.`;

    sourceView.textContent = html || '(empty response)';
    if (/html/i.test(res.contentType)) {
      sandboxFrame.srcdoc = injectBaseTag(html, res.finalUrl || targetUrl);
    } else {
      sandboxFrame.srcdoc = `<pre style="font-family:monospace;padding:16px;white-space:pre-wrap;">${html.replace(/</g, '&lt;')}</pre>`;
    }
  });
}

tabPreview.addEventListener('click', () => setActiveTab('preview'));
tabSource.addEventListener('click', () => setActiveTab('source'));
btnRemote.addEventListener('click', async () => {
  setActiveTab('remote');
  if (!headlessEndpoint) return;
  remoteView.textContent = `Requesting remote headless render from ${headlessEndpoint}…`;
  try {
    const res = await fetch(headlessEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: targetUrl }),
    });
    const data = await res.json();
    remoteView.textContent = '';
    if (data && data.screenshotBase64) {
      const img = document.createElement('img');
      img.src = `data:image/png;base64,${data.screenshotBase64}`;
      remoteView.appendChild(img);
    } else {
      remoteView.textContent = JSON.stringify(data, null, 2);
    }
  } catch (err) {
    remoteView.textContent = `Remote headless error: ${err && err.message ? err.message : err}`;
  }
});

btnOpenLive.addEventListener('click', () => {
  if (currentVerdict === 'danger' && !confirm('InstantScan flagged this link as High Risk. Open in a live browser tab anyway?')) {
    return;
  }
  chrome.tabs.create({ url: targetUrl, active: true });
});

init();
