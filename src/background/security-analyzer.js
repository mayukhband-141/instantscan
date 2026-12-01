(function (root) {
  'use strict';

  const { scoreUrlWithDL, getRegistrableDomain } = root.InstantScanDL || {};
  const payloadApi = root.InstantScanPayload || {};
  const isPrivateOrLocalHost = payloadApi.isPrivateOrLocalHost || ((h) => !h || h === 'localhost' || h === '127.0.0.1' || h === '[::1]');
  const isIpHost = payloadApi.isIpHost || ((h) => /^(\d{1,3}\.){3}\d{1,3}$/.test(h) || h.startsWith('['));

  const RDAP_TTL_MS = 30 * 60 * 1000;
  const DNS_TTL_MS = 10 * 60 * 1000;
  const rdapCache = new Map();
  const dnsCache = new Map();

  function isLocalOrIpHost(host) {
    const h = (host || '').toLowerCase();
    return !h || isPrivateOrLocalHost(h) || isIpHost(h);
  }

  function extractRegistrarFromEntity(entities) {
    if (!Array.isArray(entities)) return '';
    for (const ent of entities) {
      const roles = Array.isArray(ent.roles) ? ent.roles : [];
      if (roles.includes('registrar') && Array.isArray(ent.vcardArray) && Array.isArray(ent.vcardArray[1])) {
        for (const prop of ent.vcardArray[1]) {
          if (Array.isArray(prop) && prop[0] === 'fn' && typeof prop[3] === 'string') {
            return prop[3].trim();
          }
        }
      }
      if (Array.isArray(ent.entities)) {
        const nested = extractRegistrarFromEntity(ent.entities);
        if (nested) return nested;
      }
    }
    return '';
  }

  async function fetchJsonWithTimeout(url, headers, timeoutMs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: headers || {},
        credentials: 'omit',
        signal: controller.signal,
      });
      if (!res.ok) return { ok: false, status: res.status, data: null };
      return { ok: true, status: res.status, data: await res.json() };
    } catch (_) {
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timer);
    }
  }

  async function lookupRdap(hostname) {
    if (!hostname || isLocalOrIpHost(hostname)) {
      return { available: false, skipped: true, domain: hostname || '' };
    }
    const domain = getRegistrableDomain ? getRegistrableDomain(hostname) : hostname.toLowerCase();
    const cached = rdapCache.get(domain);
    if (cached && Date.now() - cached.ts < RDAP_TTL_MS) return cached.data;

    const res = await fetchJsonWithTimeout(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { Accept: 'application/rdap+json, application/json' }, 2600);
    let out = { available: false, domain, registrar: '', createdDate: null, expiresDate: null, ageDays: null, statuses: [] };

    if (res.ok && res.data) {
      const events = Array.isArray(res.data.events) ? res.data.events : [];
      let createdDate = null;
      let expiresDate = null;
      for (const ev of events) {
        if (!ev || !ev.eventDate) continue;
        if (ev.eventAction === 'registration' && !createdDate) createdDate = ev.eventDate;
        if (ev.eventAction === 'expiration' && !expiresDate) expiresDate = ev.eventDate;
      }
      const createdMs = createdDate ? Date.parse(createdDate) : NaN;
      const ageDays = Number.isFinite(createdMs) ? Math.max(0, Math.floor((Date.now() - createdMs) / 86400000)) : null;

      out = {
        available: true,
        domain,
        registrar: extractRegistrarFromEntity(res.data.entities),
        createdDate,
        expiresDate,
        ageDays,
        statuses: Array.isArray(res.data.status) ? res.data.status.slice(0, 4) : [],
      };
    }

    if (rdapCache.size >= 150) rdapCache.clear();
    rdapCache.set(domain, { ts: Date.now(), data: out });
    return out;
  }

  async function lookupDns(hostname) {
    if (!hostname || isLocalOrIpHost(hostname)) {
      return { available: false, skipped: true, resolved: true, nxdomain: false };
    }
    const host = hostname.toLowerCase();
    const cached = dnsCache.get(host);
    if (cached && Date.now() - cached.ts < DNS_TTL_MS) return cached.data;

    const res = await fetchJsonWithTimeout(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=A`,
      { Accept: 'application/dns-json' },
      2000
    );

    let out = { available: false, resolved: false, nxdomain: false, recordCount: 0 };
    if (res.ok && res.data) {
      const answers = Array.isArray(res.data.Answer) ? res.data.Answer : [];
      out = {
        available: true,
        resolved: res.data.Status === 0 && answers.length > 0,
        nxdomain: res.data.Status === 3,
        recordCount: answers.length,
      };
    }

    if (dnsCache.size >= 150) dnsCache.clear();
    dnsCache.set(host, { ts: Date.now(), data: out });
    return out;
  }

  function formatDomainAge(ageDays) {
    if (ageDays == null) return 'Unknown age';
    if (ageDays < 1) return '< 1 day old';
    if (ageDays < 30) return `${ageDays}d old`;
    if (ageDays < 365) return `${Math.floor(ageDays / 30)}mo old`;
    const yrs = (ageDays / 365).toFixed(1).replace(/\.0$/, '');
    return `${yrs}y old`;
  }

  function computeSecurityReport({ url, warnings = [], isShortener = false, dlResult, rdap, dns }) {
    const dl = dlResult || (scoreUrlWithDL ? scoreUrlWithDL(url) : { probability: 0.1, percent: 10, label: 'benign', signals: {} });
    let risk = Math.round(dl.probability * 58);
    const factors = [];

    if (dl.percent >= 60) {
      factors.push({ level: 'danger', text: `Heuristic scorer flagged high phishing risk (${dl.percent}%)` });
    } else if (dl.percent >= 35) {
      factors.push({ level: 'warn', text: `Heuristic scorer flagged suspicious URL pattern (${dl.percent}%)` });
    } else {
      factors.push({ level: 'ok', text: `Heuristic risk score low (${dl.percent}% risk)` });
    }

    if (dl.signals && dl.signals.brandImpersonation) {
      risk += 18;
      factors.push({ level: 'danger', text: 'Possible brand impersonation / lookalike domain' });
    }
    if (dl.signals && dl.signals.hasExecutableExt) {
      risk += 20;
      factors.push({ level: 'danger', text: 'Direct executable/archive download link' });
    }
    if (dl.signals && dl.signals.hasAtSign) {
      risk += 14;
      factors.push({ level: 'danger', text: 'Contains @ credential obfuscation' });
    }

    if (warnings.includes('insecure_http')) {
      risk += 16;
      factors.push({ level: 'warn', text: 'Unencrypted HTTP connection' });
    } else if (/^https:\/\//i.test(url)) {
      factors.push({ level: 'ok', text: 'HTTPS encrypted transport' });
    }
    if (warnings.includes('punycode')) {
      risk += 18;
      factors.push({ level: 'danger', text: 'Internationalized (punycode) domain' });
    }
    if (warnings.includes('ip_address')) {
      risk += 20;
      factors.push({ level: 'danger', text: 'Raw IP address instead of domain' });
    }
    if (isShortener) {
      risk += 6;
      factors.push({ level: 'warn', text: 'Shortened URL (obscures destination)' });
    }

    if (rdap && rdap.available) {
      if (rdap.ageDays !== null) {
        if (rdap.ageDays <= 14) {
          risk += 26;
          factors.push({ level: 'danger', text: `Newly registered domain (${formatDomainAge(rdap.ageDays)})` });
        } else if (rdap.ageDays <= 90) {
          risk += 14;
          factors.push({ level: 'warn', text: `Young domain (${formatDomainAge(rdap.ageDays)})` });
        } else {
          risk = Math.max(0, risk - 6);
          factors.push({ level: 'ok', text: `Established domain (${formatDomainAge(rdap.ageDays)})` });
        }
      }
      if (rdap.registrar) {
        factors.push({ level: 'info', text: `Registrar: ${rdap.registrar}` });
      }
      if (Array.isArray(rdap.statuses) && rdap.statuses.some((s) => /hold/i.test(s))) {
        risk += 18;
        factors.push({ level: 'danger', text: 'Domain has registry Hold status' });
      }
    } else if (rdap && !rdap.skipped) {
      factors.push({ level: 'info', text: 'RDAP registration info unavailable' });
    }

    if (dns && dns.available) {
      if (dns.nxdomain) {
        risk += 18;
        factors.push({ level: 'danger', text: 'Domain does not resolve (NXDOMAIN)' });
      } else if (dns.resolved) {
        factors.push({ level: 'ok', text: 'Valid DNS A record' });
      }
    }

    const score = Math.max(0, Math.min(100, Math.round(risk)));
    const verdict = score >= 65 ? 'danger' : score >= 30 ? 'caution' : 'safe';
    const label = verdict === 'danger' ? 'High Risk' : verdict === 'caution' ? 'Caution' : 'Safe';

    return {
      score,
      verdict,
      label,
      dlPercent: dl.percent,
      dlLabel: dl.label,
      rdap: rdap || null,
      dns: dns || null,
      factors,
      checkedAt: Date.now(),
    };
  }

  async function analyzeUrlSecurity(url, payloadMeta, options) {
    let hostname = '';
    try {
      hostname = new URL(url).hostname;
    } catch (_) {
      return null;
    }
    const dlResult = scoreUrlWithDL ? scoreUrlWithDL(url) : null;
    const warnings = (payloadMeta && payloadMeta.warnings) || [];
    const source = (options && options.source) || 'viewer';
    const allowRemote =
      source === 'viewer' ||
      source === 'qr' ||
      Boolean(dlResult && dlResult.probability >= 0.35) ||
      warnings.length > 0;

    const skippedRemote = isLocalOrIpHost(hostname) || !allowRemote;
    const [rdap, dns] = skippedRemote
      ? [
          { available: false, skipped: true, domain: hostname },
          { available: false, skipped: true, resolved: true, nxdomain: false },
        ]
      : await Promise.all([lookupRdap(hostname), lookupDns(hostname)]);

    return computeSecurityReport({
      url,
      warnings,
      isShortener: Boolean(payloadMeta && payloadMeta.isShortener),
      dlResult,
      rdap,
      dns,
    });
  }

  const api = { analyzeUrlSecurity, computeSecurityReport, lookupRdap, lookupDns, formatDomainAge, isLocalOrIpHost };
  root.InstantScanSecurity = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
