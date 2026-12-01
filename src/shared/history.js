(function (root) {
  'use strict';

  const MAX_HISTORY = 50;

  function buildHistoryEntry(payload, opts) {
    const o = opts || {};
    const now = typeof o.now === 'number' ? o.now : Date.now();
    const prev = o.prev || null;
    const prevVisited = Boolean(prev && (prev.visited === true || prev.status === 'visited'));
    const nowVisited = Boolean(o.visited);
    const visited = prevVisited || nowVisited;

    const prevScanCount = prev
      ? (typeof prev.scanCount === 'number' ? prev.scanCount : 1)
      : 0;
    const prevVisitCount = prev
      ? (typeof prev.visitCount === 'number' ? prev.visitCount : (prevVisited ? 1 : 0))
      : 0;

    const firstSeenAt = (prev && (prev.firstSeenAt || prev.timestamp)) || now;
    const scannedAt = !nowVisited ? now : ((prev && (prev.scannedAt || prev.timestamp)) || now);
    const visitedAt = nowVisited
      ? now
      : ((prev && prev.visitedAt) || (prevVisited ? prev.timestamp : null) || null);

    const prevSource = prev && prev.source ? prev.source : '';
    const incomingSource = o.source ? String(o.source) : '';
    const source = (!prevSource || !nowVisited) ? (incomingSource || prevSource || 'qr') : prevSource;

    const label = payload.kind === 'url'
      ? (payload.host || '') + (payload.path || '')
      : (payload.host || payload.raw);

    return {
      raw: payload.raw,
      url: payload.url || null,
      kind: payload.kind,
      label,
      status: visited ? 'visited' : 'scanned',
      visited,
      source,
      scanCount: prevScanCount + (nowVisited ? 0 : 1),
      visitCount: prevVisitCount + (nowVisited ? 1 : 0),
      firstSeenAt,
      scannedAt,
      visitedAt,
      timestamp: now,
    };
  }

  function isSameHistoryItem(item, payload) {
    if (!item || !payload) return false;
    if (item.raw && item.raw === payload.raw) return true;
    return Boolean(payload.url && item.url && item.url === payload.url);
  }

  function mergeHistoryEntry(prevList, payload, opts) {
    if (!payload || !payload.raw || payload.kind === 'empty') {
      return { entry: null, history: Array.isArray(prevList) ? prevList : [] };
    }
    const list = Array.isArray(prevList) ? prevList : [];
    const existing = list.find((item) => isSameHistoryItem(item, payload)) || null;
    const entry = buildHistoryEntry(payload, { ...(opts || {}), prev: existing });
    const rest = list.filter((item) => item && !isSameHistoryItem(item, payload));
    const maxItems = opts && typeof opts.maxItems === 'number' ? opts.maxItems : MAX_HISTORY;
    return { entry, history: [entry, ...rest].slice(0, maxItems) };
  }

  function isEntryVisited(item) {
    return Boolean(item && (item.visited === true || item.status === 'visited'));
  }

  function filterHistory(list, mode) {
    const items = (Array.isArray(list) ? list : []).filter((it) => it && it.raw);
    if (mode === 'visited') return items.filter(isEntryVisited);
    if (mode === 'scanned') return items.filter((it) => !isEntryVisited(it));
    return items;
  }

  function formatRelativeTime(ts, now) {
    if (typeof ts !== 'number' || !Number.isFinite(ts)) return '';
    const diffSec = Math.max(0, Math.floor(((typeof now === 'number' ? now : Date.now()) - ts) / 1000));
    if (diffSec < 45) return 'Just now';
    if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
    if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
    if (diffSec < 7 * 86400) return `${Math.floor(diffSec / 86400)}d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  const api = {
    MAX_HISTORY,
    buildHistoryEntry,
    mergeHistoryEntry,
    isEntryVisited,
    filterHistory,
    formatRelativeTime,
  };

  root.InstantScanHistory = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : globalThis);
