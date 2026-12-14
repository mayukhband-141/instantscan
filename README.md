# InstantScan

A lightweight Manifest V3 browser extension that works like Google Lens for QR codes: hover over any QR code on a webpage to draw its corner outline and preview its link, then click/tap the outline (or press `Enter`) to jump straight to it.

![InstantScan hover preview](assets/preview.png)

## Features

- **Instant Hover Lens UI**: Draws corner brackets around the exact QR quadrilateral and displays a floating link pill right below it with site favicon cue.
- **Tap Outline or `Enter` to Open**: Click the QR outline, click the floating pill, or press `Enter` while hovering to open directly (`Ctrl`/`Cmd`+click or middle-click opens in a background tab).
- **Works Across Any Web QR Format**:
  - `<img>`, `<picture>`, `<input type="image">`, `<canvas>` (including tainted/WebGL via visible-tab crop fallback), inline `<svg>` (with `currentColor` & CSS styles), CSS `background-image`, `<video>`, Shadow DOMs, covered overlay elements, and `<iframe>`s.
  - Cross-origin images without CORS headers (fetched in the MV3 background worker).
  - Multi-QR images, zero-quiet-zone QRs, tiny/rotated/low-contrast QRs, and circular dot-matrix stylized QRs.
- **Safety, Unshortening & Tracking Cleaner**:
  - Blocks unsafe URI schemes (`javascript:`, `data:`, `vbscript:`, `file:`, `blob:`) from navigating.
  - Flags `http://`, punycode (`xn--`), and raw IP URLs with caution tags.
  - Automatically unshortens common short links (`bit.ly`, `tinyurl.com`, `t.co`, `qrco.de`, etc.) on hover to preview the destination domain.
  - Strips tracking parameters (`utm_*`, `fbclid`, `gclid`, `igshid`, etc.) before previewing, copying, or opening (`CLEAN` badge; toggleable in popup).
- **Structured Payloads**: Clean action pills for `WIFI:` (copy password), `otpauth://` (masked 2FA secret copy), `BEGIN:VCARD` (download `.vcf` / copy contact), and `mailto:` / `tel:` / `sms:`.
- **Spotlight (`Alt+Q`), Snip (`Alt+S`), Paste (`Ctrl+V`) & Context Menu**:
  - `Alt+Q`: Scans the whole viewport and highlights every visible QR code at once.
  - `Alt+S`: Drag-select any region on the page to scan it.
  - **Paste QR (`Ctrl+V` in popup)**: Decode screenshots copied via `Win+Shift+S` or clipboard from anywhere.
  - **Right-click image**: `Scan QR code in image` context menu fallback.
- **On-Screen PDF QR HUD**:
  - **Small PDFs (`<= 3` pages)**: Automatically renders pages in an MV3 offscreen document via bundled `pdf.js` and surfaces clickable QR result cards (`Open ↗`, `Preview`, `Copy`, safety badge) right over Chrome's PDF viewer — without opening the popup.
  - **Large PDFs (`> 3` pages)**: Displays a subtle bottom-right `PDF · <N>p · Scan PDF · Snip` corner pill to avoid auto-rendering huge documents unless requested.
- **Send Tab to Phone & Popup Controls**: Generate a scannable PNG QR for the current tab or custom text inside the popup, per-site pause (`Paused on site`), New Tab / Same Tab preference, and recent scan/visited QR history.

## Install (Load Unpacked)

No build step is required.

1. Download the latest `instantscan-v*.zip` from [GitHub Releases](https://github.com/mayukhband-141/instantscan/releases) and unzip it — **or** clone this repository:
   ```bash
   git clone https://github.com/mayukhband-141/instantscan.git
   ```
2. Open `chrome://extensions` (or `edge://extensions`) in a Chromium browser.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the unzipped / cloned `instantscan` folder.
5. *(Optional)* Toggle **Allow access to file URLs** on the InstantScan card in `chrome://extensions` if you want automatic on-screen scanning on local `file://` PDFs and images (`http://` and `https://` PDFs work automatically without changing any setting).

## Shortcuts

| Action | Shortcut / Gesture |
| --- | --- |
| Preview QR link | Hover over any QR (or first tap on touch) |
| Open / copy active QR | Click outline, click pill, or press `Enter` |
| Open in background tab | `Ctrl`/`Cmd`+Click, Middle-click, or `Ctrl`/`Cmd`+`Enter` |
| Scan all QRs in viewport | `Alt+Q` |
| Snip region to scan | `Alt+S` |
| Scan pasted screenshot | Open popup and press `Ctrl+V` (or click **Paste QR**) |
| Dismiss overlay | `Esc` |

## Project Structure

```text
├── .github/workflows/ci.yml  # Manifest, <=500-line & unit test checks
├── manifest.json
├── popup/
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── scripts/
│   └── package.mjs           # Builds dist/instantscan-v<version>.zip
├── src/
│   ├── shared/
│   │   ├── payload.js        # URI safety validation, tracker stripping & Wi-Fi/2FA/vCard parsers
│   │   └── qr-decode.js      # Multi-pass QR decoding, dot-matrix rescue & viewport grid
│   ├── background/
│   │   └── service-worker.js # Cross-origin fetch, tab capture, context menu, favicon & history
│   └── content/
│       ├── geometry.js       # object-fit / background-size mapping & corner brackets
│       ├── scanner.js        # DOM candidate discovery & pixel extraction
│       ├── overlay-styles.js # Shadow DOM stylesheet & SVG icons
│       ├── overlay-ui.js     # Pill rendering, shortener/favicon preview & action dispatch
│       ├── modes.js          # Spotlight, Snip & context menu result controllers
│       └── main.js           # Hover/touch state machine, settings sync & hotkeys
├── tests/
│   └── verify.mjs            # Unit assertions
└── vendor/
    ├── jsQR.js               # jsQR 1.4.0 (Apache-2.0)
    └── qr-creator.min.js     # qr-creator 1.0.0 (MIT)
```

## Development Checks & Packaging

```bash
node tests/verify.mjs
node scripts/package.mjs
```

## License

MIT — see [LICENSE](LICENSE). Bundled `vendor/jsQR.js` is licensed under Apache-2.0 ([vendor/LICENSE-jsQR.txt](vendor/LICENSE-jsQR.txt)) and `vendor/qr-creator.min.js` under MIT ([vendor/LICENSE-qr-creator.txt](vendor/LICENSE-qr-creator.txt)).
