(function (root) {
  'use strict';

  const SUSPICIOUS_TLDS = new Set([
    'tk', 'ml', 'ga', 'cf', 'gq', 'xyz', 'top', 'click', 'loan', 'work',
    'zip', 'mov', 'cam', 'rest', 'icu', 'buzz', 'fit', 'monster', 'surf',
  ]);
  const MEDIUM_TLDS = new Set(['info', 'biz', 'club', 'online', 'site', 'live', 'space', 'fun']);

  const PHISH_KEYWORDS = [
    'login', 'signin', 'verify', 'update', 'secure', 'account', 'banking',
    'wallet', 'confirm', 'billing', 'suspend', 'unlock', 'password',
    'credential', 'webscr', 'auth', 'recover', 'claim', 'airdrop', 'kyc',
  ];

  const BRANDS = [
    'paypal', 'google', 'apple', 'microsoft', 'amazon', 'netflix', 'facebook',
    'instagram', 'binance', 'coinbase', 'metamask', 'chase', 'wellsfargo',
    'github', 'dropbox', 'docusign', 'adobe', 'whatsapp', 'telegram', 'steam',
  ];

  const OFFICIAL_BRAND_DOMAINS = new Set([
    'paypal.com', 'google.com', 'apple.com', 'microsoft.com', 'amazon.com',
    'netflix.com', 'facebook.com', 'instagram.com', 'binance.com', 'coinbase.com',
    'metamask.io', 'chase.com', 'wellsfargo.com', 'github.com', 'dropbox.com',
    'docusign.com', 'adobe.com', 'whatsapp.com', 'telegram.org', 'steampowered.com',
    'wikipedia.org', 'mozilla.org', 'cloudflare.com', 'youtube.com', 'linkedin.com',
  ]);

  const SHORTENER_HOSTS = new Set([
    'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'buff.ly',
    'is.gd', 'v.gd', 'rb.gy', 'cutt.ly', 'shorturl.at', 'qrco.de',
    'qr.codes', 'me-qr.com', 'lnkd.in', 'aka.ms', 's.id', 'rebrand.ly', 'tiny.cc',
  ]);

  const EXEC_EXT_RE = /\.(exe|apk|scr|bat|cmd|msi|ps1|vbs|hta|iso|dmg|jar|sh)$/i;

  function shannonEntropy(str) {
    if (!str) return 0;
    const freq = Object.create(null);
    for (let i = 0; i < str.length; i++) {
      const c = str[i];
      freq[c] = (freq[c] || 0) + 1;
    }
    let ent = 0;
    const len = str.length;
    for (const k in freq) {
      const p = freq[k] / len;
      ent -= p * Math.log2(p);
    }
    return ent;
  }

  function editDistanceAtMostOne(a, b) {
    if (a === b) return true;
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, j = 0, diffs = 0;
    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) { i++; j++; continue; }
      if (++diffs > 1) return false;
      if (a.length > b.length) i++;
      else if (b.length > a.length) j++;
      else { i++; j++; }
    }
    if (i < a.length || j < b.length) diffs++;
    return diffs <= 1;
  }

  function getRegistrableDomain(hostname) {
    const clean = (hostname || '').toLowerCase().replace(/^www\./, '');
    const parts = clean.split('.').filter(Boolean);
    if (parts.length <= 2) return clean;
    const twoPartTlds = new Set(['co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.jp', 'co.in', 'com.br']);
    const lastTwo = parts.slice(-2).join('.');
    if (twoPartTlds.has(lastTwo) && parts.length >= 3) {
      return parts.slice(-3).join('.');
    }
    return lastTwo;
  }

  function detectBrandImpersonation(host, pathAndQuery, regDomain) {
    if (OFFICIAL_BRAND_DOMAINS.has(regDomain)) return 0;
    const hostLower = host.toLowerCase();
    const pathLower = pathAndQuery.toLowerCase();
    const labels = hostLower.split('.');
    for (const brand of BRANDS) {
      if (hostLower.includes(brand) || pathLower.includes('/' + brand)) return 1;
      for (const lbl of labels) {
        const normalized = lbl.replace(/0/g, 'o').replace(/1/g, 'l').replace(/3/g, 'e').replace(/5/g, 's');
        if (lbl.length >= 4 && (normalized === brand || editDistanceAtMostOne(normalized, brand))) {
          return 1;
        }
      }
    }
    return 0;
  }

  function extractUrlFeatures(urlStr) {
    const parsed = new URL(urlStr);
    const host = (parsed.hostname || '').toLowerCase();
    const path = parsed.pathname || '/';
    const search = parsed.search || '';
    const pathAndQuery = path + search;
    const labels = host.split('.').filter(Boolean);
    const tld = labels.length > 1 ? labels[labels.length - 1] : '';
    const regDomain = getRegistrableDomain(host);
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    const isIp = !isLocal && (/^(\d{1,3}\.){3}\d{1,3}$/.test(host) || host.startsWith('['));
    const isPunycode = labels.some((l) => l.startsWith('xn--')) ? 1 : 0;

    const hostDigits = (host.match(/\d/g) || []).length;
    const pathDigits = (pathAndQuery.match(/\d/g) || []).length;
    const hostHyphens = (host.match(/-/g) || []).length;
    const specialCount = (urlStr.match(/[@%=&~$!]/g) || []).length;

    const lowerFull = (host + pathAndQuery).toLowerCase();
    let kwHits = 0;
    for (const kw of PHISH_KEYWORDS) {
      if (lowerFull.includes(kw)) kwHits++;
    }

    const tldRisk = SUSPICIOUS_TLDS.has(tld) ? 1 : MEDIUM_TLDS.has(tld) ? 0.5 : 0;
    const brandImp = detectBrandImpersonation(host, pathAndQuery, regDomain);
    const cleanHost = host.replace(/^www\./, '');

    return [
      Math.min(1, urlStr.length / 180),                                 // 0: urlLenNorm
      Math.min(1, host.length / 60),                                    // 1: hostLenNorm
      Math.min(1, path.length / 100),                                   // 2: pathLenNorm
      Math.min(1, search.length / 100),                                 // 3: queryLenNorm
      Math.min(1, Math.max(0, labels.length - 2) / 4),                  // 4: subdomainNorm
      Math.min(1, (host.match(/\./g) || []).length / 6),                // 5: dotCountNorm
      Math.min(1, hostHyphens / 4),                                     // 6: hyphenCountHostNorm
      hostDigits / Math.max(1, host.length),                            // 7: digitRatioHost
      pathDigits / Math.max(1, pathAndQuery.length),                    // 8: digitRatioPath
      Math.min(1, specialCount / 8),                                    // 9: specialCharNorm
      urlStr.includes('@') ? 1 : 0,                                     // 10: hasAtSign
      path.includes('//') ? 1 : 0,                                      // 11: hasDoubleSlashPath
      parsed.protocol === 'http:' && !isLocal ? 1 : 0,                  // 12: isHttp
      isIp ? 1 : 0,                                                     // 13: isIpHost
      isPunycode,                                                       // 14: isPunycode
      parsed.port && parsed.port !== '80' && parsed.port !== '443' ? 1 : 0, // 15: nonStdPort
      Math.min(1, shannonEntropy(host) / 4.5),                          // 16: hostEntropyNorm
      Math.min(1, shannonEntropy(pathAndQuery) / 5.0),                  // 17: pathEntropyNorm
      tldRisk,                                                          // 18: suspiciousTld
      Math.min(1, kwHits / 3),                                          // 19: phishKeywordRatio
      brandImp,                                                         // 20: brandImpersonation
      SHORTENER_HOSTS.has(cleanHost) ? 1 : 0,                           // 21: isShortener
      OFFICIAL_BRAND_DOMAINS.has(regDomain) ? 1 : 0,                    // 22: isTrustedWellKnown
      EXEC_EXT_RE.test(path) ? 1 : 0,                                   // 23: hasExecutableExt
    ];
  }

  // Calibrated 24 -> 12 -> 6 -> 1 MLP weights for phishing & malicious URL classification
  const W1 = [
    // N0: Brand impersonation + keyword harvesting
    [0.2, 0.3, 0.1, 0.1, 0.6, 0.3, 0.5, 0.2, 0.1, 0.2, 0.8, 0.3, 0.5, 0.4, 0.9, 0.2, 0.2, 0.1, 0.8, 1.5, 2.6, 0.1, -2.5, 0.3],
    // N1: Insecure HTTP + credential / form lures
    [0.2, 0.1, 0.2, 0.2, 0.2, 0.1, 0.2, 0.3, 0.2, 0.3, 0.7, 0.2, 2.2, 1.1, 0.6, 0.8, 0.1, 0.1, 0.6, 1.4, 0.9, 0.2, -1.8, 0.7],
    // N2: Raw IP / non-standard port / executable payload
    [0.1, 0.0, 0.3, 0.1, 0.0, 0.2, 0.0, 0.9, 0.2, 0.2, 0.5, 0.4, 0.9, 2.5, 0.3, 1.5, 0.1, 0.2, 0.4, 0.8, 0.3, 0.0, -2.0, 2.2],
    // N3: Punycode / IDN homograph + suspicious TLD
    [0.1, 0.3, 0.1, 0.1, 0.3, 0.2, 0.3, 0.2, 0.1, 0.2, 0.4, 0.2, 0.4, 0.2, 2.6, 0.3, 0.5, 0.1, 1.4, 0.9, 1.2, 0.0, -2.2, 0.3],
    // N4: High entropy / obfuscated long URL
    [0.9, 0.7, 0.8, 0.7, 0.8, 0.6, 0.7, 0.8, 0.7, 0.9, 1.2, 0.8, 0.3, 0.4, 0.4, 0.3, 0.9, 0.8, 0.7, 0.7, 0.5, 0.2, -1.6, 0.5],
    // N5: Malware / executable download lure
    [0.2, 0.1, 0.5, 0.2, 0.2, 0.1, 0.2, 0.4, 0.3, 0.3, 0.3, 0.4, 0.8, 1.2, 0.3, 0.9, 0.3, 0.3, 0.8, 0.4, 0.4, 0.3, -1.8, 2.8],
    // N6: Subdomain + hyphen spoofing
    [0.3, 0.6, 0.1, 0.1, 1.6, 1.1, 1.5, 0.5, 0.1, 0.2, 0.5, 0.2, 0.4, 0.1, 0.5, 0.2, 0.4, 0.1, 0.9, 0.9, 1.3, 0.1, -2.0, 0.2],
    // N7: Shortener / redirect uncertainty
    [0.0, 0.0, 0.1, 0.1, 0.0, 0.0, 0.0, 0.1, 0.2, 0.1, 0.3, 0.2, 0.4, 0.2, 0.2, 0.1, 0.1, 0.1, 0.4, 0.3, 0.2, 1.5, -1.2, 0.3],
    // N8: Benign well-known HTTPS dampening neuron
    [-0.4, -0.3, -0.2, -0.2, -0.5, -0.3, -0.4, -0.5, -0.2, -0.4, -1.0, -0.5, -1.5, -1.5, -1.5, -1.0, -0.3, -0.2, -1.2, -0.8, -1.8, -0.3, 2.8, -1.5],
    // N9: Clean standard HTTPS dampening neuron
    [-0.3, -0.2, -0.2, -0.1, -0.3, -0.2, -0.3, -0.4, -0.2, -0.3, -0.8, -0.4, -1.2, -1.2, -1.2, -0.8, -0.2, -0.2, -0.9, -0.9, -1.4, -0.2, 1.2, -1.2],
    // N10: @ credential trick + double slash redirect
    [0.3, 0.2, 0.3, 0.2, 0.3, 0.2, 0.2, 0.2, 0.2, 0.8, 2.5, 1.8, 0.6, 0.5, 0.4, 0.4, 0.2, 0.2, 0.5, 0.8, 0.7, 0.1, -1.5, 0.4],
    // N11: Suspicious TLD + phishing keywords
    [0.2, 0.3, 0.2, 0.2, 0.5, 0.3, 0.4, 0.4, 0.2, 0.3, 0.4, 0.2, 0.5, 0.2, 0.6, 0.3, 0.4, 0.2, 2.1, 1.7, 1.1, 0.1, -2.0, 0.6],
  ];
  const B1 = [-1.1, -0.9, -1.2, -1.1, -1.4, -1.2, -1.1, -0.7, 0.6, 0.8, -1.1, -1.0];

  const W2 = [
    [1.4, 0.9, 0.5, 0.7, 0.6, 0.4, 1.1, 0.2, -1.2, -0.9, 0.8, 1.3],
    [0.6, 1.3, 1.4, 0.5, 0.5, 1.4, 0.4, 0.3, -1.0, -0.8, 0.9, 0.7],
    [1.1, 0.7, 0.9, 1.5, 0.8, 0.6, 0.9, 0.2, -1.1, -0.8, 0.7, 1.2],
    [0.3, 0.4, 0.2, 0.3, 1.2, 0.5, 0.6, 1.1, -0.8, -0.6, 0.6, 0.5],
    [-0.9, -0.8, -1.0, -0.9, -0.7, -1.0, -0.8, -0.4, 1.6, 1.4, -0.9, -1.0],
    [0.8, 0.8, 1.1, 0.7, 0.7, 1.2, 0.5, 0.4, -0.9, -0.7, 1.1, 0.9],
  ];
  const B2 = [-0.4, -0.4, -0.4, -0.5, 0.2, -0.5];

  const W3 = [1.35, 1.25, 1.30, 0.75, -1.75, 1.15];
  const B3 = -1.15;

  const relu = (x) => (x > 0 ? x : 0);
  const sigmoid = (x) => 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, x))));

  function forwardMLP(features) {
    const h1 = new Array(B1.length);
    for (let i = 0; i < B1.length; i++) {
      let sum = B1[i];
      const row = W1[i];
      for (let j = 0; j < features.length; j++) sum += row[j] * features[j];
      h1[i] = relu(sum);
    }

    const h2 = new Array(B2.length);
    for (let i = 0; i < B2.length; i++) {
      let sum = B2[i];
      const row = W2[i];
      for (let j = 0; j < h1.length; j++) sum += row[j] * h1[j];
      h2[i] = relu(sum);
    }

    let out = B3;
    for (let i = 0; i < W3.length; i++) out += W3[i] * h2[i];
    return sigmoid(out);
  }

  function scoreUrlWithDL(urlStr) {
    try {
      const features = extractUrlFeatures(urlStr);
      const probability = forwardMLP(features);
      const percent = Math.round(probability * 100);
      return {
        probability,
        percent,
        label: probability >= 0.65 ? 'high_risk' : probability >= 0.35 ? 'suspicious' : 'benign',
        signals: {
          brandImpersonation: features[20] > 0.5,
          suspiciousTld: features[18] > 0.5,
          phishKeywords: features[19] > 0.3,
          highEntropy: features[16] > 0.78 || features[17] > 0.82,
          isTrustedDomain: features[22] > 0.5,
          hasExecutableExt: features[23] > 0.5,
          hasAtSign: features[10] > 0.5,
        },
      };
    } catch (_) {
      return { probability: 0.5, percent: 50, label: 'suspicious', signals: {} };
    }
  }

  const api = { scoreUrlWithDL, extractUrlFeatures, getRegistrableDomain };
  root.InstantScanDL = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
