(function (root) {
  'use strict';

  const { classifyPayload } = root.InstantScanPayload;
  const { filterHistory, formatRelativeTime, isEntryVisited } = root.InstantScanHistory;

  const OPEN_ICON_SVG =
    '<svg class="open-arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg>' +
    '<svg class="open-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>' +
    '<svg class="open-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';

  const SOURCE_LABELS = {
    hover: 'Hover',
    spotlight: 'Spotlight',
    snip: 'Snip',
    pdf: 'PDF',
    capture: 'Page',
    paste: 'Paste',
    context: 'Image',
    preview: 'Preview',
    popup: 'QR',
  };

  function runLaunchAnimation(btn, card, onLaunch) {
    if (!btn || btn.dataset.busy === '1') return;
    btn.dataset.busy = '1';
    btn.classList.add('is-loading');
    if (card) card.classList.add('is-launching');
    const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const spinMs = reduced ? 20 : 210;
    const doneMs = reduced ? 0 : 120;
    const labelEl = btn.querySelector('.open-label');
    const prevLabel = labelEl ? labelEl.textContent : 'Open';
    if (labelEl) labelEl.textContent = 'Opening…';

    setTimeout(() => {
      btn.classList.remove('is-loading');
      btn.classList.add('is-done');
      if (labelEl) labelEl.textContent = 'Opened';
      Promise.resolve(onLaunch()).catch(() => {});
      setTimeout(() => {
        if (btn.isConnected) {
          btn.classList.remove('is-done');
          if (labelEl) labelEl.textContent = prevLabel;
          btn.dataset.busy = '';
        }
        if (card && card.isConnected) card.classList.remove('is-launching');
      }, doneMs);
    }, spinMs);
  }

  function createPrimaryOpenButton(label, title, cardEl, onLaunch) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hist-open-btn';
    btn.title = title;
    const span = document.createElement('span');
    span.className = 'open-label';
    span.textContent = label;
    btn.appendChild(span);
    btn.insertAdjacentHTML('beforeend', OPEN_ICON_SVG);
    btn.addEventListener('click', (e) => runLaunchAnimation(btn, cardEl, () => onLaunch(e)));
    btn.addEventListener('auxclick', (e) => {
      if (e.button === 1) runLaunchAnimation(btn, cardEl, () => onLaunch(e));
    });
    return btn;
  }

  function recordVisit(raw, source) {
    if (!raw) return;
    chrome.runtime.sendMessage({ type: 'RECORD_SCAN', raw, visited: true, source: source || 'popup' });
  }

  function appendUrlActionButtons(secBtns, primarySlot, entry, cardEl) {
    const url = entry.url;
    const raw = entry.raw || url;

    const previewBtn = document.createElement('button');
    previewBtn.type = 'button';
    previewBtn.className = 'hist-btn';
    previewBtn.textContent = 'Preview';
    previewBtn.title = `Open in Isolated Preview: ${url}`;
    previewBtn.addEventListener('click', (e) => {
      if (cardEl) cardEl.classList.add('is-launching');
      const active = !(e.ctrlKey || e.metaKey || e.button === 1);
      recordVisit(raw, 'preview');
      setTimeout(() => {
        if (cardEl && cardEl.isConnected) cardEl.classList.remove('is-launching');
        chrome.tabs.create({
          url: `${chrome.runtime.getURL('viewer/headless-viewer.html')}?url=${encodeURIComponent(url)}&qr=1`,
          active,
        });
      }, 140);
    });
    secBtns.appendChild(previewBtn);

    const openBtn = createPrimaryOpenButton('Open', url, cardEl, (e) => {
      const active = !(e && (e.ctrlKey || e.metaKey || e.button === 1));
      recordVisit(raw, 'popup');
      chrome.tabs.create({ url, active });
    });
    primarySlot.appendChild(openBtn);
  }

  function renderHistoryView(els, state, onFilterReset) {
    const { historyBody, historyCount, historyTabs, clearHistoryBtn } = els;
    const baseItems = state.history.length > 0 ? state.history : state.lastScan ? [state.lastScan] : [];
    const allItems = filterHistory(baseItems, 'all');
    const scannedItems = filterHistory(baseItems, 'scanned');
    const visitedItems = filterHistory(baseItems, 'visited');

    historyBody.textContent = '';

    if (allItems.length === 0) {
      historyBody.className = 'empty';
      historyBody.textContent = 'Hover any QR code on a page to log scans & visits';
      clearHistoryBtn.style.display = 'none';
      if (historyCount) historyCount.style.display = 'none';
      if (historyTabs) historyTabs.style.display = 'none';
      return;
    }

    clearHistoryBtn.style.display = 'inline';
    if (historyCount) {
      historyCount.textContent = String(allItems.length);
      historyCount.style.display = 'inline-block';
    }
    if (historyTabs) {
      historyTabs.style.display = 'grid';
      const counts = { all: allItems.length, scanned: scannedItems.length, visited: visitedItems.length };
      const labels = { all: 'All', scanned: 'Scanned', visited: 'Visited' };
      for (const tabBtn of historyTabs.querySelectorAll('.hist-tab')) {
        const f = tabBtn.dataset.filter;
        tabBtn.classList.toggle('active', f === state.filter);
        tabBtn.textContent = `${labels[f]} (${counts[f] || 0})`;
      }
    }

    const visibleItems = state.filter === 'visited'
      ? visitedItems
      : state.filter === 'scanned'
        ? scannedItems
        : allItems;

    if (visibleItems.length === 0) {
      historyBody.className = 'empty';
      historyBody.textContent = state.filter === 'visited'
        ? 'No visited QRs yet — click Open on any scanned QR'
        : 'All scanned QRs have been visited';
      return;
    }

    historyBody.className = 'history-list';
    for (const item of visibleItems) {
      const visited = isEntryVisited(item);
      const row = document.createElement('div');
      row.className = 'hist-item';

      const top = document.createElement('div');
      top.className = 'hist-top';

      const info = document.createElement('div');
      info.className = 'hist-info';
      const txt = document.createElement('div');
      txt.className = 'hist-text';
      txt.textContent = item.label || item.raw;
      txt.title = item.raw;

      const meta = document.createElement('div');
      meta.className = 'hist-meta';
      const badge = document.createElement('span');
      badge.className = `hist-status ${visited ? 'visited' : 'scanned'}`;
      badge.textContent = visited ? '✓ Visited' : '● Scanned';

      const stampTs = visited && item.visitedAt ? item.visitedAt : (item.scannedAt || item.timestamp);
      const when = formatRelativeTime(stampTs);
      const detail = document.createElement('span');
      detail.textContent = [SOURCE_LABELS[item.source] || 'QR', when].filter(Boolean).join(' · ');
      meta.append(badge, detail);
      info.append(txt, meta);

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'hist-del';
      delBtn.title = 'Remove from history';
      delBtn.setAttribute('aria-label', 'Remove from history');
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => onFilterReset(item));
      top.append(info, delBtn);

      const bottom = document.createElement('div');
      bottom.className = 'hist-bottom';
      const secBtns = document.createElement('div');
      secBtns.className = 'hist-btns';
      const primarySlot = document.createElement('div');

      const parsed = classifyPayload ? classifyPayload(item.raw) : null;
      const copyVal = (parsed && parsed.structured && (parsed.structured.password || parsed.structured.secret)) || item.url || item.raw;

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'hist-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(copyVal);
          copyBtn.textContent = 'Copied';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 900);
        } catch (_) {}
      });
      secBtns.appendChild(copyBtn);

      if (item.kind === 'url' && item.url) {
        appendUrlActionButtons(secBtns, primarySlot, item, row);
      } else if (item.kind === 'action' && item.url) {
        primarySlot.appendChild(createPrimaryOpenButton('Open', item.url, row, () => {
          recordVisit(item.raw, 'popup');
          chrome.tabs.create({ url: item.url, active: true });
        }));
      } else if (item.kind !== 'blocked') {
        const actLabel = item.kind === 'wifi' ? 'Copy Pass' : item.kind === 'otp' ? 'Copy Key' : 'Copy';
        primarySlot.appendChild(createPrimaryOpenButton(actLabel, item.raw, row, async () => {
          try { await navigator.clipboard.writeText(copyVal); } catch (_) {}
          recordVisit(item.raw, 'popup');
        }));
      }

      bottom.append(secBtns, primarySlot);
      row.append(top, bottom);
      historyBody.appendChild(row);
    }
  }

  root.InstantScanPopupHistory = { appendUrlActionButtons, renderHistoryView };
})(typeof self !== 'undefined' ? self : globalThis);
