# InstantScan

A lightweight Manifest V3 browser extension that works like Google Lens for QR codes: hover over any QR code on a webpage to draw its corner outline and preview its link, then click/tap the outline (or press `Enter`) to jump straight to it.

## Features

- **Instant Hover Lens UI**: Draws corner brackets around the exact QR quadrilateral and displays a floating link pill right below it.
- **Tap Outline or `Enter` to Open**: Click the QR outline, click the floating pill, or press `Enter` while hovering to open directly (`Ctrl`/`Cmd`+click or middle-click opens in a background tab).
- **Works Across Any Web QR Format**:
  - `<img>`, `<picture>`, `<input type="image">`, `<canvas>` (including tainted/WebGL via visible-tab crop fallback), inline `<svg>` (with `currentColor` & CSS styles), CSS `background-image`, `<video>`, Shadow DOMs, covered overlay elements, and `<iframe>`s.
  - Cross-origin images without CORS headers (fetched in the MV3 background worker).
  - Multi-QR images, zero-quiet-zone QRs, tiny/rotated/low-contrast QRs, and circular dot-matrix stylized QRs.
- **Safety & Shortener Preview**:
  - Blocks unsafe URI schemes (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`) from navigating.
  - Flags `http://`, punycode (`xn--`), and raw IP URLs with caution tags.
  - Automatically unshortens common short links (`bit.ly`, `tinyurl.com`, `t.co`, `qrco.de`, etc.) on hover to preview the destination domain.
- **Structured Payloads**: Clean action pills for `WIFI:` (copy password), `otpauth://` (masked 2FA secret copy), `BEGIN:VCARD` (download `.vcf` / copy contact), and `mailto:` / `tel:` / `sms:`.
- **Spotlight (`Alt+Q`) & Snip (`Alt+S`)**:
  - `Alt+Q`: Scans the whole viewport and highlights every visible QR code at once.
  - `Alt+S`: Drag-select any region on the page to scan it.
- **Popup Controls**: Global toggle, per-site pause (`Paused on site`), New Tab / Same Tab preference, and recent scan history.

## Install (Load Unpacked)

No build step is required.

1. Clone this repository:
   ```bash
   git clone https://github.com/mayukhband-141/instantscan.git
   ```
2. Open `chrome://extensions` (or `edge://extensions`) in a Chromium browser.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the cloned `instantscan` folder.

## Shortcuts

| Action | Shortcut / Gesture |
| --- | --- |
| Preview QR link | Hover over any QR (or first tap on touch) |
| Open / copy active QR | Click outline, click pill, or press `Enter` |
| Open in background tab | `Ctrl`/`Cmd`+Click, Middle-click, or `Ctrl`/`Cmd`+`Enter` |
| Scan all QRs in viewport | `Alt+Q` |
| Snip region to scan | `Alt+S` |
| Dismiss overlay | `Esc` |

## Project Structure

```text
├── manifest.json
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── src/
│   ├── shared/
│   │   ├── payload.js          # URI safety validation & Wi-Fi / 2FA / vCard parsers
│   │   └── qr-decode.js        # Multi-pass QR decoding, dot-matrix rescue & viewport grid
│   ├── background/
│   │   └── service-worker.js   # Cross-origin fetch, tab capture, shortener resolution & history
│   └── content/
│       ├── geometry.js         # object-fit / background-size mapping & corner brackets
│       ├── scanner.js          # DOM candidate discovery & pixel extraction
│       ├── overlay-styles.js   # Shadow DOM stylesheet & SVG icons
│       ├── overlay-ui.js       # Pill rendering, shortener preview & action dispatch
│       └── main.js             # Hover/touch state machine, Spotlight, Snip & hotkeys
├── tests/
│   └── verify.mjs              # Unit checks
└── vendor/
    ├── jsQR.js                 # jsQR 1.4.0 (Apache-2.0)
    └── LICENSE-jsQR.txt
```

## Development Checks

```bash
node tests/verify.mjs
```

## License

MIT — see [LICENSE](LICENSE). Bundled `vendor/jsQR.js` is licensed under Apache-2.0 ([vendor/LICENSE-jsQR.txt](vendor/LICENSE-jsQR.txt)).
