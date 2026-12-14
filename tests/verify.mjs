import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.jsQR = require('../vendor/jsQR.js');
const payloadMod = require('../src/shared/payload.js');
globalThis.InstantScanPayload = payloadMod;
const { classifyPayload, isPrivateOrLocalHost } = payloadMod;
const historyMod = require('../src/shared/history.js');
globalThis.InstantScanHistory = historyMod;
const { mergeHistoryEntry, filterHistory, formatRelativeTime, isEntryVisited } = historyMod;
const decodeMod = require('../src/shared/qr-decode.js');
globalThis.InstantScanDecode = decodeMod;
const { cornersBounds } = decodeMod;
const { SMALL_PDF_MAX_PAGES, loadPdfDocument, renderPdfPageCanvas, scanPdfSource } = require('../src/shared/pdf-scan.js');
const dlMod = require('../src/shared/url-dl-model.js');
const { scoreUrlWithDL, getRegistrableDomain } = dlMod;
globalThis.InstantScanDL = dlMod;
const { computeSecurityReport, isLocalOrIpHost } = require('../src/background/security-analyzer.js');
const {
  STRICT_PREVIEW_CSP,
  escapeHtml,
  isHttpUrl,
  buildSandboxErrorDoc,
  buildSandboxTextDoc,
  buildStaticPreviewDoc,
  extractPreviewStats,
} = require('../viewer/headless-viewer.js');

const httpsRes = classifyPayload('  https://example.com/a/b?x=1#h  ');
assert.equal(httpsRes.kind, 'url');
assert.equal(httpsRes.url, 'https://example.com/a/b?x=1#h');
assert.equal(httpsRes.host, 'example.com');
assert.equal(httpsRes.path, '/a/b?x=1#h');
assert.deepEqual(httpsRes.warnings, []);
assert.equal(httpsRes.isShortener, false);
assert.equal(httpsRes.wasCleaned, false);

// Tracking parameter stripping preserves functional params
const tracked = classifyPayload('https://shop.example.com/item?id=42&utm_source=qr&utm_medium=flyer&fbclid=abc123&gclid=xyz');
assert.equal(tracked.url, 'https://shop.example.com/item?id=42');
assert.equal(tracked.wasCleaned, true);
assert.equal(tracked.cleanedCount, 4);

const uncleaned = classifyPayload('https://shop.example.com/item?id=42&utm_source=qr', { cleanTracking: false });
assert.equal(uncleaned.url, 'https://shop.example.com/item?id=42&utm_source=qr');
assert.equal(uncleaned.wasCleaned, false);

assert.equal(classifyPayload('http://localhost:3000').warnings.length, 0);
assert.equal(classifyPayload('www.github.com/trending').url, 'https://www.github.com/trending');

assert.ok(classifyPayload('http://example.com/login').warnings.includes('insecure_http'));
assert.ok(classifyPayload('https://xn--pple-43d.com/').warnings.includes('punycode'));
assert.ok(classifyPayload('https://203.0.113.5/pay').warnings.includes('ip_address'));
assert.equal(classifyPayload('https://bit.ly/3xyz').isShortener, true);

assert.equal(classifyPayload('mailto:hi@example.com').kind, 'action');
assert.equal(classifyPayload('mailto:hi@example.com').host, 'Email · hi@example.com');
assert.equal(classifyPayload('tel:+15551234').kind, 'action');

const wifi = classifyPayload('WIFI:S:Cafe\\;Net;T:WPA;P:s3cr3t\\:pw;;');
assert.equal(wifi.kind, 'wifi');
assert.equal(wifi.host, 'Wi-Fi · Cafe;Net');
assert.equal(wifi.structured.password, 's3cr3t:pw');

const otp = classifyPayload('otpauth://totp/GitHub:alice?secret=JBSWY3DPEHPK3PXP&issuer=GitHub');
assert.equal(otp.kind, 'otp');
assert.equal(otp.host, '2FA · GitHub (alice)');
assert.equal(otp.structured.secret, 'JBSWY3DPEHPK3PXP');
assert.ok(!otp.host.includes('JBSWY3DPEHPK3PXP'));

const vcard = classifyPayload('BEGIN:VCARD\nVERSION:3.0\nFN:Jane Doe\nTEL:+15550199\nEMAIL:jane@example.com\nEND:VCARD');
assert.equal(vcard.kind, 'vcard');
assert.equal(vcard.host, 'Contact · Jane Doe');
assert.equal(vcard.structured.tel, '+15550199');

for (const bad of [
  'javascript:alert(1)',
  '  java\tscript:alert(1)',
  'JaVaScRiPt:void(0)',
  'data:text/html,<script>alert(1)</script>',
  'vbscript:msgbox(1)',
  'file:///C:/Windows/System32/calc.exe',
]) {
  const res = classifyPayload(bad);
  assert.equal(res.kind, 'blocked', `Expected blocked for: ${bad}`);
  assert.equal(res.url, null);
}

assert.equal(classifyPayload('readme.md').kind, 'text');
assert.equal(classifyPayload('').kind, 'empty');

const b = cornersBounds({
  topLeft: { x: 10, y: 20 },
  topRight: { x: 110, y: 25 },
  bottomRight: { x: 105, y: 120 },
  bottomLeft: { x: 5, y: 115 },
});
assert.deepEqual(b, { minX: 5, minY: 20, maxX: 110, maxY: 120, width: 105, height: 100 });

// DL URL model & registrable domain checks
assert.equal(getRegistrableDomain('www.github.com'), 'github.com');
assert.equal(getRegistrableDomain('portal.bank.co.uk'), 'bank.co.uk');
assert.equal(getRegistrableDomain('service.gov.uk'), 'service.gov.uk');
assert.equal(getRegistrableDomain('alice.github.io'), 'alice.github.io');
assert.equal(getRegistrableDomain('sub.example.com.mx'), 'example.com.mx');

// Local / private hostname guards (never leak to RDAP/DNS)
for (const h of ['localhost', 'app.localhost', '127.0.0.1', '127.0.1.2', '[::1]', 'intranet', 'router.local', 'db.internal', '192.168.1.5', '10.2.3.4', '172.16.4.2']) {
  assert.equal(isPrivateOrLocalHost(h), true, `Expected private/local host: ${h}`);
  assert.equal(isLocalOrIpHost(h), true, `Expected skipped RDAP/DNS host: ${h}`);
}
assert.equal(isPrivateOrLocalHost('github.com'), false);
assert.equal(isLocalOrIpHost('github.com'), false);
assert.equal(isLocalOrIpHost('8.8.8.8'), true);

// False-positive protection on brand impersonation
for (const benignUrl of [
  'https://github.com/trending',
  'https://www.bbc.com/news/apple',
  'https://reddit.com/r/steam',
  'https://team.notion.so/docs',
  'https://apply.harvard.edu/',
  'https://purchase-portal.example.com/',
  'https://docs.my-startup.io/pricing',
  'https://google.co.in/search?q=test',
]) {
  const res = scoreUrlWithDL(benignUrl);
  assert.equal(res.signals.brandImpersonation, false, `Unexpected brand flag for ${benignUrl}`);
  assert.ok(res.probability < 0.35, `Expected benign score for ${benignUrl}, got ${res.probability}`);
}

const safeDl = scoreUrlWithDL('https://github.com/trending');
assert.equal(safeDl.label, 'benign');

for (const badBrandUrl of [
  'http://paypal-secure-login.verify-account.xyz/auth/signin?id=123',
  'https://paypa1verify.xyz/login',
  'https://g00gle-support.top/recover',
]) {
  const res = scoreUrlWithDL(badBrandUrl);
  assert.equal(res.signals.brandImpersonation, true, `Expected brand flag for ${badBrandUrl}`);
}

const phishDl = scoreUrlWithDL('http://paypal-secure-login.verify-account.xyz/auth/signin?id=123');
assert.ok(phishDl.probability >= 0.65, `Expected high risk for phishing URL, got ${phishDl.probability}`);
assert.equal(phishDl.label, 'high_risk');

// Isolated preview sanitization helpers
assert.equal(isHttpUrl('https://example.com/a'), true);
assert.equal(isHttpUrl('javascript:alert(1)'), false);
assert.equal(escapeHtml('<script>"\'&'), '&lt;script&gt;&quot;&#39;&amp;');
const errDoc = buildSandboxErrorDoc('<img src=http://evil.com/p>');
assert.ok(errDoc.includes(STRICT_PREVIEW_CSP));
assert.ok(!errDoc.includes('<img src='));
assert.ok(buildSandboxTextDoc('<b>hi</b>').includes('&lt;b&gt;hi&lt;/b&gt;'));

const rawPreviewHtml = '<!doctype html><html><head><meta http-equiv="refresh" content="0;url=http://evil.com"><base href="http://old.example"><title>Demo</title></head><body><script>var h="<head>";</script></body></html>';
const sanitizedPreview = buildStaticPreviewDoc(rawPreviewHtml, 'https://example.com/page"x');
assert.ok(sanitizedPreview.includes(STRICT_PREVIEW_CSP));
assert.ok(!/http-equiv=["']?refresh/i.test(sanitizedPreview));
assert.ok(!sanitizedPreview.includes('http://old.example'));
assert.ok(sanitizedPreview.includes('href="https://example.com/page&quot;x"'));
assert.ok(sanitizedPreview.startsWith('<!doctype html><html><head>\n<meta http-equiv="Content-Security-Policy"'));
assert.equal(extractPreviewStats(rawPreviewHtml).scriptCount, 1);

const ipExecDl = scoreUrlWithDL('https://198.51.100.42/login/payload.exe');
assert.ok(ipExecDl.probability >= 0.6, `Expected high risk for IP+exe URL, got ${ipExecDl.probability}`);

// Composite security report (DL + RDAP + DNS + other factors)
const safeReport = computeSecurityReport({
  url: 'https://github.com/trending',
  warnings: [],
  isShortener: false,
  dlResult: safeDl,
  rdap: { available: true, domain: 'github.com', registrar: 'MarkMonitor', ageDays: 5000, statuses: [] },
  dns: { available: true, resolved: true, nxdomain: false },
});
assert.equal(safeReport.verdict, 'safe');
assert.ok(safeReport.score < 30);

const riskyReport = computeSecurityReport({
  url: 'http://paypal-secure-login.verify-account.xyz/auth/signin',
  warnings: ['insecure_http'],
  isShortener: false,
  dlResult: phishDl,
  rdap: { available: true, domain: 'verify-account.xyz', registrar: 'CheapReg', ageDays: 4, statuses: [] },
  dns: { available: true, resolved: false, nxdomain: true },
});
assert.equal(riskyReport.verdict, 'danger');
assert.ok(riskyReport.score >= 65);

// Scanned & Visited QR history lifecycle
const qr1 = classifyPayload('https://example.org/qr-a');
const qr2 = classifyPayload('https://example.org/qr-b');
let hist = [];
({ history: hist } = mergeHistoryEntry(hist, qr1, { visited: false, source: 'hover', now: 1000 }));
({ history: hist } = mergeHistoryEntry(hist, qr2, { visited: false, source: 'snip', now: 2000 }));
assert.equal(hist.length, 2);
assert.equal(filterHistory(hist, 'scanned').length, 2);
assert.equal(filterHistory(hist, 'visited').length, 0);

({ history: hist } = mergeHistoryEntry(hist, qr1, { visited: true, source: 'popup', now: 3000 }));
assert.equal(hist[0].raw, qr1.raw);
assert.equal(hist[0].status, 'visited');
assert.equal(isEntryVisited(hist[0]), true);
assert.equal(hist[0].visitCount, 1);
assert.equal(filterHistory(hist, 'scanned').length, 1);
assert.equal(filterHistory(hist, 'visited').length, 1);

({ history: hist } = mergeHistoryEntry(hist, qr1, { visited: false, source: 'hover', now: 4000 }));
assert.equal(hist[0].status, 'visited');
assert.equal(hist[0].visitedAt, 3000);
assert.equal(hist[0].scanCount, 2);
assert.equal(formatRelativeTime(10000, 20000), 'Just now');
assert.equal(formatRelativeTime(10000, 310000), '5m ago');
assert.equal(formatRelativeTime(0, 7200000), '2h ago');

assert.equal(SMALL_PDF_MAX_PAGES, 3);
assert.equal(typeof loadPdfDocument, 'function');
assert.equal(typeof renderPdfPageCanvas, 'function');
assert.equal(typeof scanPdfSource, 'function');

console.log('verify.mjs: all assertions passed');
