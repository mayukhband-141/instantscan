import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.jsQR = require('../vendor/jsQR.js');
const { classifyPayload } = require('../src/shared/payload.js');
const { cornersBounds } = require('../src/shared/qr-decode.js');
const { scoreUrlWithDL, getRegistrableDomain } = require('../src/shared/url-dl-model.js');
globalThis.InstantScanDL = { scoreUrlWithDL, getRegistrableDomain };
const { computeSecurityReport } = require('../src/background/security-analyzer.js');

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

const safeDl = scoreUrlWithDL('https://github.com/trending');
assert.ok(safeDl.probability < 0.35, `Expected low risk for github.com, got ${safeDl.probability}`);
assert.equal(safeDl.label, 'benign');

const phishDl = scoreUrlWithDL('http://paypal-secure-login.verify-account.xyz/auth/signin?id=123');
assert.ok(phishDl.probability >= 0.65, `Expected high risk for phishing URL, got ${phishDl.probability}`);
assert.equal(phishDl.label, 'high_risk');
assert.equal(phishDl.signals.brandImpersonation, true);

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

console.log('verify.mjs: all assertions passed');
