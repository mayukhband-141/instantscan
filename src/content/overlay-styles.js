(function (root) {
  'use strict';

  const OVERLAY_CSS = `
    :host {
      all: initial;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
    }
    .lens-root, .lens-spotlight, .lens-snip {
      position: fixed;
      inset: 0;
      pointer-events: none;
    }
    .lens-root {
      opacity: 0;
      transition: opacity 120ms ease;
    }
    .lens-root.visible { opacity: 1; }
    .lens-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      overflow: visible;
      pointer-events: none;
    }
    .lens-poly {
      fill: rgba(138, 180, 248, 0.14);
      stroke: rgba(255, 255, 255, 0.55);
      stroke-width: 1.5;
      transition: fill 110ms ease, stroke 110ms ease;
    }
    .lens-root.hint-only .lens-poly {
      fill: rgba(138, 180, 248, 0.06);
      stroke: rgba(255, 255, 255, 0.28);
    }
    .lens-root.launching .lens-poly, .lens-spot-item.launching .lens-poly {
      fill: rgba(138, 180, 248, 0.34);
      stroke: #8ab4f8;
      stroke-width: 2.5;
    }
    .lens-hit {
      fill: transparent;
      pointer-events: auto;
      cursor: pointer;
    }
    .lens-brackets {
      fill: none;
      stroke: #ffffff;
      stroke-width: 3.5;
      stroke-linecap: round;
      stroke-linejoin: round;
      filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.72));
      transition: stroke 110ms ease, stroke-width 110ms ease, opacity 120ms ease;
    }
    .lens-root.hint-only .lens-brackets { stroke-width: 2.5; opacity: 0.65; }
    .lens-root.launching .lens-brackets, .lens-spot-item.launching .lens-brackets {
      stroke: #8ab4f8;
      stroke-width: 4.5;
    }
    .lens-pill {
      position: fixed;
      top: 0;
      left: 0;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      max-width: min(390px, calc(100vw - 24px));
      padding: 7px 10px 7px 9px;
      border-radius: 999px;
      background: rgba(24, 26, 30, 0.94);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 8px 26px rgba(0, 0, 0, 0.38), 0 1px 3px rgba(0, 0, 0, 0.25);
      color: #f1f3f4;
      font-size: 13px;
      line-height: 1.25;
      pointer-events: auto;
      cursor: pointer;
      user-select: none;
      transform-origin: center top;
      transition: transform 110ms cubic-bezier(0.2, 0.8, 0.2, 1), background-color 110ms ease, border-color 110ms ease, opacity 110ms ease;
    }
    .lens-pill:hover {
      background: rgba(34, 37, 43, 0.98);
      border-color: rgba(138, 180, 248, 0.55);
    }
    .lens-root.launching .lens-pill, .lens-spot-item.launching .lens-pill, .lens-link-wrap.launching .lens-pill {
      transform: scale(0.97);
      border-color: #8ab4f8;
      box-shadow: 0 8px 28px rgba(138, 180, 248, 0.28);
    }
    .lens-root.hint-only .lens-pill { display: none; }
    .lens-badge {
      flex: 0 0 auto;
      width: 22px;
      height: 22px;
      border-radius: 999px;
      display: grid;
      place-items: center;
      overflow: hidden;
      background: rgba(138, 180, 248, 0.18);
      color: #8ab4f8;
    }
    .lens-favicon { width: 15px; height: 15px; border-radius: 3px; display: block; object-fit: contain; }
    .lens-pill.kind-blocked .lens-badge { background: rgba(242, 139, 130, 0.2); color: #f28b82; }
    .lens-pill.kind-caution .lens-badge { background: rgba(253, 214, 99, 0.2); color: #fdd663; }
    .lens-pill.kind-wifi .lens-badge,
    .lens-pill.kind-text .lens-badge,
    .lens-pill.kind-vcard .lens-badge { background: rgba(129, 201, 149, 0.18); color: #81c995; }
    .lens-pill.kind-otp .lens-badge { background: rgba(197, 138, 249, 0.2); color: #c58af9; }
    .lens-text {
      min-width: 0;
      flex: 1 1 auto;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-weight: 500;
      letter-spacing: -0.01em;
    }
    .lens-host { color: #ffffff; font-weight: 600; }
    .lens-path { color: #bdc1c6; font-weight: 400; }
    .lens-status { color: #81c995; font-weight: 600; }
    .lens-warn-tag, .lens-clean-tag, .lens-sec-tag {
      flex: 0 0 auto;
      font-size: 10px;
      font-weight: 700;
      letter-spacing: 0.03em;
      padding: 2px 6px;
      border-radius: 999px;
      white-space: nowrap;
    }
    .lens-sec-tag.sec-safe {
      background: rgba(129, 201, 149, 0.16);
      color: #81c995;
      border: 1px solid rgba(129, 201, 149, 0.35);
    }
    .lens-sec-tag.sec-caution {
      background: rgba(253, 214, 99, 0.18);
      color: #fdd663;
      border: 1px solid rgba(253, 214, 99, 0.38);
    }
    .lens-sec-tag.sec-danger {
      background: rgba(242, 139, 130, 0.2);
      color: #f28b82;
      border: 1px solid rgba(242, 139, 130, 0.45);
    }
    .lens-sec-tag.sec-pending {
      background: rgba(138, 180, 248, 0.14);
      color: #8ab4f8;
      border: 1px solid rgba(138, 180, 248, 0.3);
    }
    .lens-warn-tag {
      background: rgba(253, 214, 99, 0.18);
      color: #fdd663;
      border: 1px solid rgba(253, 214, 99, 0.35);
    }
    .lens-clean-tag {
      background: rgba(129, 201, 149, 0.14);
      color: #81c995;
      border: 1px solid rgba(129, 201, 149, 0.3);
    }
    .lens-copy-btn, .lens-headless-btn {
      flex: 0 0 auto;
      width: 24px;
      height: 24px;
      border: none;
      padding: 0;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: #dadce0;
      display: grid;
      place-items: center;
      cursor: pointer;
      transition: background-color 100ms ease, color 100ms ease;
    }
    .lens-copy-btn:hover, .lens-headless-btn:hover { background: rgba(255, 255, 255, 0.2); color: #ffffff; }
    .lens-headless-btn { color: #8ab4f8; }
    .lens-headless-btn:hover { background: rgba(138, 180, 248, 0.24); color: #aecbfa; }
    .lens-hover-card {
      position: absolute;
      left: 0;
      top: calc(100% + 8px);
      width: min(390px, calc(100vw - 24px));
      padding: 10px 12px;
      border-radius: 12px;
      background: rgba(20, 22, 26, 0.97);
      backdrop-filter: blur(14px);
      -webkit-backdrop-filter: blur(14px);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.48);
      color: #e8eaed;
      font-size: 12px;
      line-height: 1.4;
      display: none;
      flex-direction: column;
      gap: 6px;
      z-index: 10;
      cursor: default;
    }
    .lens-pill:hover .lens-hover-card,
    .lens-hover-card.visible { display: flex; }
    .lens-hover-card.flip-up { top: auto; bottom: calc(100% + 8px); }
    .lens-hc-action {
      font-size: 11px;
      font-weight: 600;
      color: #8ab4f8;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .lens-hc-url {
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-size: 11px;
      color: #ffffff;
      background: rgba(255, 255, 255, 0.06);
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 7px;
      padding: 6px 8px;
      word-break: break-all;
      max-height: 82px;
      overflow-y: auto;
    }
    .lens-hc-sec {
      display: flex;
      flex-wrap: wrap;
      gap: 5px;
      align-items: center;
      font-size: 11px;
      color: #bdc1c6;
    }
    .lens-hc-chip {
      padding: 2px 7px;
      border-radius: 999px;
      font-size: 10px;
      font-weight: 600;
      background: rgba(255, 255, 255, 0.08);
      color: #e8eaed;
    }
    .lens-hc-chip.ok { background: rgba(129, 201, 149, 0.14); color: #81c995; }
    .lens-hc-chip.warn { background: rgba(253, 214, 99, 0.16); color: #fdd663; }
    .lens-hc-chip.danger { background: rgba(242, 139, 130, 0.18); color: #f28b82; }
    .lens-launch-icon {
      position: relative;
      overflow: hidden;
      flex: 0 0 auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      padding: 3px 9px;
      border-radius: 999px;
      background: linear-gradient(135deg, #8ab4f8, #669df6);
      color: #111317;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: -0.01em;
      box-shadow: 0 2px 8px rgba(138, 180, 248, 0.24);
      transition: transform 150ms cubic-bezier(0.2, 0.8, 0.2, 1), box-shadow 150ms ease, background 150ms ease;
    }
    .lens-pill:hover .lens-launch-icon {
      transform: translateY(-0.5px);
      box-shadow: 0 4px 12px rgba(138, 180, 248, 0.38);
    }
    .lens-launch-arrow { transition: transform 150ms ease; }
    .lens-pill:hover .lens-launch-arrow { transform: translate(1px, -1px); }
    .lens-launch-spin { display: none; }
    .lens-root.launching .lens-launch-icon,
    .lens-spot-item.launching .lens-launch-icon,
    .lens-link-wrap.launching .lens-launch-icon { background: #aecbfa; }
    .lens-root.launching .lens-launch-icon::after,
    .lens-spot-item.launching .lens-launch-icon::after,
    .lens-link-wrap.launching .lens-launch-icon::after {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.6), transparent);
      animation: lensSweep 420ms ease-in-out infinite;
    }
    .lens-root.launching .lens-launch-arrow,
    .lens-spot-item.launching .lens-launch-arrow,
    .lens-link-wrap.launching .lens-launch-arrow { display: none; }
    .lens-root.launching .lens-launch-spin,
    .lens-spot-item.launching .lens-launch-spin,
    .lens-link-wrap.launching .lens-launch-spin {
      display: block;
      animation: lensSpin 520ms linear infinite;
    }
    @keyframes lensSpin { to { transform: rotate(360deg); } }
    @keyframes lensSweep { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
    .lens-spotlight { display: none; }
    .lens-spotlight.active { display: block; }
    .lens-spotlight-backdrop {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.28);
      pointer-events: auto;
    }
    .lens-hud {
      position: fixed;
      top: 16px;
      left: 50%;
      transform: translateX(-50%);
      padding: 7px 14px;
      border-radius: 999px;
      background: rgba(24, 26, 30, 0.94);
      border: 1px solid rgba(255, 255, 255, 0.16);
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
      color: #f1f3f4;
      font-size: 12px;
      font-weight: 500;
      pointer-events: auto;
      white-space: nowrap;
      z-index: 5;
    }
    .lens-toast {
      position: fixed;
      top: 18px;
      left: 50%;
      transform: translateX(-50%);
      padding: 8px 16px;
      border-radius: 999px;
      background: rgba(24, 26, 30, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f1f3f4;
      font-size: 13px;
      font-weight: 500;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease;
    }
    .lens-toast.visible { opacity: 1; }
    .lens-snip {
      display: none;
      cursor: crosshair;
      pointer-events: auto;
      background: rgba(0, 0, 0, 0.25);
    }
    .lens-snip.active { display: block; }
    .lens-snip-box {
      position: fixed;
      display: none;
      border: 2px solid #8ab4f8;
      border-radius: 8px;
      box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.42);
      pointer-events: none;
    }
  `;

  const ICONS = {
    url: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>',
    caution: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
    blocked: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>',
    wifi: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M1.42 9a16 16 0 0 1 21.16 0"/><path d="M8.53 16.11a6 6 0 0 1 6.95 0"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>',
    otp: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
    vcard: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    text: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="17" y1="10" x2="3" y2="10"/><line x1="21" y1="6" x2="3" y2="6"/><line x1="21" y1="14" x2="3" y2="14"/><line x1="17" y1="18" x2="3" y2="18"/></svg>',
    copy: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    headless: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/></svg>',
    launch: '<span>Open</span><svg class="lens-launch-arrow" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17L17 7"/><path d="M7 7h10v10"/></svg><svg class="lens-launch-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>',
  };

  root.InstantScanStyles = { OVERLAY_CSS, ICONS };
})(typeof self !== 'undefined' ? self : globalThis);
