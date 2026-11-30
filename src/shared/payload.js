(function (root) {
  'use strict';

  const SHORTENER_HOSTS = new Set([
    'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'buff.ly',
    'is.gd', 'v.gd', 'rb.gy', 'cutt.ly', 'shorturl.at', 'qrco.de',
    'qr.codes', 'me-qr.com', 'lnkd.in', 'aka.ms', 's.id', 'rebrand.ly', 'tiny.cc',
  ]);

  const TRACKING_EXACT = new Set([
    'fbclid', 'gclid', 'dclid', 'gbraid', 'wbraid', 'msclkid',
    'mc_cid', 'mc_eid', 'igshid', 'igsh', '_hsenc', '_hsmi',
    'mkt_tok', 'vero_id', 'wickedid', 'oly_enc_id', 'oly_anon_id',
    'yclid', 'rb_clickid', 's_kwcid', 'si', 'spm', 'ref_src', 'ref_url', 'feature',
  ]);

  const TRACKING_PREFIXES = ['utm_', 'hsa_'];

  function isTrackingKey(key) {
    const k = key.toLowerCase();
    return TRACKING_EXACT.has(k) || TRACKING_PREFIXES.some((p) => k.startsWith(p));
  }

  function stripTrackingParams(urlObj) {
    const cloned = new URL(urlObj.href);
    const toDelete = [];
    for (const key of cloned.searchParams.keys()) {
      if (isTrackingKey(key)) toDelete.push(key);
    }
    if (toDelete.length === 0) return { urlObj: cloned, strippedCount: 0 };
    for (const key of toDelete) cloned.searchParams.delete(key);
    return { urlObj: cloned, strippedCount: toDelete.length };
  }

  function unescapeWifiValue(val) {
    return val.replace(/\\([\\;,:"])/g, '$1');
  }

  function parseWifiPayload(raw) {
    const body = raw.slice(5);
    const fields = {};
    let key = '', val = '', readingKey = true;

    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (ch === '\\' && i + 1 < body.length) {
        if (readingKey) key += ch + body[++i];
        else val += ch + body[++i];
        continue;
      }
      if (readingKey && ch === ':') { readingKey = false; continue; }
      if (!readingKey && ch === ';') {
        if (key) fields[key.toUpperCase()] = unescapeWifiValue(val);
        key = ''; val = ''; readingKey = true;
        continue;
      }
      if (readingKey) key += ch; else val += ch;
    }
    if (key) fields[key.toUpperCase()] = unescapeWifiValue(val);

    const ssid = fields.S || '';
    const password = fields.P || '';
    const auth = fields.T || (password ? 'WPA' : 'Open');
    return {
      kind: 'wifi', raw, url: null,
      host: ssid ? `Wi-Fi · ${ssid}` : 'Wi-Fi Network',
      path: password ? ' · Tap to copy password' : ' · Open network',
      warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0,
      structured: { ssid, password, auth, hidden: fields.H === 'true' },
    };
  }

  function parseOtpAuthPayload(raw) {
    try {
      const u = new URL(raw);
      const otpType = (u.hostname || 'totp').toUpperCase();
      const rawLabel = decodeURIComponent((u.pathname || '').replace(/^\/+/, ''));
      const issuerParam = u.searchParams.get('issuer') || '';
      const secret = u.searchParams.get('secret') || '';

      let issuer = issuerParam, account = rawLabel;
      if (rawLabel.includes(':')) {
        const idx = rawLabel.indexOf(':');
        if (!issuer) issuer = rawLabel.slice(0, idx).trim();
        account = rawLabel.slice(idx + 1).trim();
      }
      const title = issuer && account ? `${issuer} (${account})` : issuer || account || otpType;
      return {
        kind: 'otp', raw, url: null,
        host: `2FA · ${title}`,
        path: secret ? ' · Copy secret' : '',
        warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0,
        structured: { otpType, issuer, account, secret },
      };
    } catch (_) {
      return null;
    }
  }

  function parseVCardPayload(raw) {
    let name = '', tel = '', email = '';
    for (const line of raw.split(/\r?\n/)) {
      const idx = line.indexOf(':');
      if (idx === -1) continue;
      const prop = line.slice(0, idx).toUpperCase();
      const val = line.slice(idx + 1).trim();
      if (!val) continue;
      if (!name && (prop === 'FN' || prop.startsWith('FN;'))) name = val;
      else if (!tel && (prop === 'TEL' || prop.startsWith('TEL;'))) tel = val;
      else if (!email && (prop === 'EMAIL' || prop.startsWith('EMAIL;'))) email = val;
    }
    const detail = [tel, email].filter(Boolean).join(' · ');
    return {
      kind: 'vcard', raw, url: null,
      host: `Contact · ${name || email || tel || 'vCard'}`,
      path: detail ? ` · ${detail}` : ' · Tap to save .vcf',
      warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0,
      structured: { name, tel, email, vcf: raw },
    };
  }

  function analyzeUrlSafety(parsed) {
    const warnings = [];
    const host = (parsed.hostname || '').toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';

    if (parsed.protocol === 'http:' && !isLocal) warnings.push('insecure_http');
    if (host.split('.').some((lbl) => lbl.startsWith('xn--'))) warnings.push('punycode');
    if (!isLocal && (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.startsWith('['))) warnings.push('ip_address');

    const cleanHost = host.replace(/^www\./, '');
    return { warnings, isShortener: SHORTENER_HOSTS.has(cleanHost) };
  }

  function buildUrlResult(raw, parsed, cleanTracking) {
    const { warnings, isShortener } = analyzeUrlSafety(parsed);
    let finalParsed = parsed;
    let cleanedCount = 0;

    if (cleanTracking !== false) {
      const stripped = stripTrackingParams(parsed);
      finalParsed = stripped.urlObj;
      cleanedCount = stripped.strippedCount;
    }

    const path =
      finalParsed.pathname === '/' && !finalParsed.search && !finalParsed.hash
        ? ''
        : finalParsed.pathname + finalParsed.search + finalParsed.hash;
    return {
      kind: 'url',
      raw,
      rawUrl: parsed.href,
      url: finalParsed.href,
      host: finalParsed.hostname,
      path,
      warnings,
      isShortener,
      wasCleaned: cleanedCount > 0,
      cleanedCount,
    };
  }

  function classifyPayload(raw, options) {
    const cleanTracking = !options || options.cleanTracking !== false;
    const trimmed = String(raw == null ? '' : raw).trim();
    if (!trimmed) {
      return { kind: 'empty', raw: '', url: null, host: '', path: '', warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0 };
    }

    const schemeNormalized = trimmed.replace(/[\u0000-\u0020]+/g, '');
    if (/^(javascript|data|vbscript|file|blob):/i.test(schemeNormalized)) {
      return { kind: 'blocked', raw: trimmed, url: null, host: trimmed, path: '', warnings: ['blocked'], isShortener: false, wasCleaned: false, cleanedCount: 0 };
    }

    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname) {
          return buildUrlResult(trimmed, parsed, cleanTracking);
        }
      } catch (_) {}
    }

    if (/^www\.[a-z0-9-]+(\.[a-z0-9-]+)+([/?#].*)?$/i.test(trimmed)) {
      try {
        return buildUrlResult(trimmed, new URL('https://' + trimmed), cleanTracking);
      } catch (_) {}
    }

    if (/^(mailto|tel|sms):/i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        const target = decodeURIComponent(parsed.pathname || '').replace(/^\/+/, '') || trimmed;
        const prefix = parsed.protocol === 'mailto:' ? 'Email' : parsed.protocol === 'tel:' ? 'Call' : 'SMS';
        return { kind: 'action', raw: trimmed, url: parsed.href, host: `${prefix} · ${target}`, path: '', warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0 };
      } catch (_) {}
    }

    if (/^WIFI:/i.test(trimmed)) return parseWifiPayload(trimmed);
    if (/^otpauth:\/\/(totp|hotp)\//i.test(trimmed)) {
      const otp = parseOtpAuthPayload(trimmed);
      if (otp) return otp;
    }
    if (/^BEGIN:VCARD/i.test(trimmed)) return parseVCardPayload(trimmed);

    return { kind: 'text', raw: trimmed, url: null, host: trimmed, path: '', warnings: [], isShortener: false, wasCleaned: false, cleanedCount: 0 };
  }

  const api = { classifyPayload, stripTrackingParams };
  root.InstantScanPayload = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
