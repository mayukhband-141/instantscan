(function (root) {
  'use strict';

  const MAX_FULL_DIM = 1200;
  const MIN_UPSCALE_DIM = 280;
  const DEFAULT_MAX_RESULTS = 6;

  function createCanvas(w, h) {
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(w, h);
    }
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  function cloneCorners(loc) {
    return {
      topLeft: { x: loc.topLeftCorner.x, y: loc.topLeftCorner.y },
      topRight: { x: loc.topRightCorner.x, y: loc.topRightCorner.y },
      bottomRight: { x: loc.bottomRightCorner.x, y: loc.bottomRightCorner.y },
      bottomLeft: { x: loc.bottomLeftCorner.x, y: loc.bottomLeftCorner.y },
    };
  }

  function cornersBounds(corners) {
    const xs = [corners.topLeft.x, corners.topRight.x, corners.bottomRight.x, corners.bottomLeft.x];
    const ys = [corners.topLeft.y, corners.topRight.y, corners.bottomRight.y, corners.bottomLeft.y];
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
  }

  function boxesOverlapHigh(a, b) {
    const ix = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
    const iy = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
    const inter = ix * iy;
    const minArea = Math.min(a.width * a.height, b.width * b.height);
    return minArea > 0 && inter / minArea > 0.4;
  }

  function mapCorners(loc, transformFn) {
    const c = cloneCorners(loc);
    return {
      topLeft: transformFn(c.topLeft),
      topRight: transformFn(c.topRight),
      bottomRight: transformFn(c.bottomRight),
      bottomLeft: transformFn(c.bottomLeft),
    };
  }

  function maskPolygonOnContext(ctx, loc, fillColor) {
    const c = cloneCorners(loc);
    const cx = (c.topLeft.x + c.topRight.x + c.bottomRight.x + c.bottomLeft.x) / 4;
    const cy = (c.topLeft.y + c.topRight.y + c.bottomRight.y + c.bottomLeft.y) / 4;
    const expand = 1.08;
    const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft].map((p) => ({
      x: cx + (p.x - cx) * expand,
      y: cy + (p.y - cy) * expand,
    }));
    ctx.save();
    ctx.fillStyle = fillColor;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function getJsQR() {
    return root.jsQR || (typeof jsQR !== 'undefined' ? jsQR : null);
  }

  function scanCanvasMulti(canvas, ctx, bgColor, transformFn, maxResults) {
    const qrFn = getJsQR();
    if (!qrFn) return [];

    const results = [];
    const seenBoxes = [];
    const w = canvas.width;
    const h = canvas.height;

    for (let i = 0; i < maxResults; i++) {
      const imgData = ctx.getImageData(0, 0, w, h);
      if (i === 0) {
        const d = imgData.data;
        let minL = 255, maxL = 0;
        for (let p = 0; p < d.length; p += 32) {
          const lum = (d[p] * 77 + d[p + 1] * 150 + d[p + 2] * 29) >> 8;
          if (lum < minL) minL = lum;
          if (lum > maxL) maxL = lum;
          if (maxL - minL >= 18) break;
        }
        if (maxL - minL < 18) break;
      }
      const hit = qrFn(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
      if (!hit || !hit.data) break;

      const mapped = mapCorners(hit.location, transformFn);
      const box = cornersBounds(mapped);
      if (box.width < 4 || box.height < 4) break;

      const duplicate = seenBoxes.some((prev, idx) => results[idx].data === hit.data && boxesOverlapHigh(prev, box));
      if (duplicate) break;

      seenBoxes.push(box);
      results.push({ data: hit.data, corners: mapped });

      if (maxResults === 1) break;
      maskPolygonOnContext(ctx, hit.location, bgColor);
    }

    return results;
  }

  function renderPadded(source, sx, sy, sw, sh, scale, bgColor, pad, crisp) {
    const drawW = Math.max(1, Math.round(sw * scale));
    const drawH = Math.max(1, Math.round(sh * scale));
    const canvas = createCanvas(drawW + pad * 2, drawH + pad * 2);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = !crisp;
    ctx.drawImage(source, sx, sy, sw, sh, pad, pad, drawW, drawH);
    return { canvas, ctx, drawW, drawH };
  }

  function dilateDotsData(rgba, w, h, rad, darkDots) {
    const n = w * h;
    const gray = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      gray[i] = (rgba[idx] * 77 + rgba[idx + 1] * 150 + rgba[idx + 2] * 29) >> 8;
    }

    const tmp = new Uint8Array(n);
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        let best = darkDots ? 255 : 0;
        const x0 = Math.max(0, x - rad);
        const x1 = Math.min(w - 1, x + rad);
        for (let xx = x0; xx <= x1; xx++) {
          const v = gray[rowOff + xx];
          if (darkDots ? v < best : v > best) best = v;
        }
        tmp[rowOff + x] = best;
      }
    }

    const out = new Uint8ClampedArray(n * 4);
    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - rad);
      const y1 = Math.min(h - 1, y + rad);
      for (let x = 0; x < w; x++) {
        let best = darkDots ? 255 : 0;
        for (let yy = y0; yy <= y1; yy++) {
          const v = tmp[yy * w + x];
          if (darkDots ? v < best : v > best) best = v;
        }
        const o = (y * w + x) * 4;
        out[o] = best;
        out[o + 1] = best;
        out[o + 2] = best;
        out[o + 3] = 255;
      }
    }
    return out;
  }

  function buildChannelStretchedData(rgba, length) {
    let minR = 255, maxR = 0;
    let minG = 255, maxG = 0;
    let minB = 255, maxB = 0;
    for (let i = 0; i < length; i += 4) {
      const r = rgba[i];
      const g = rgba[i + 1];
      const b = rgba[i + 2];
      if (r < minR) minR = r; if (r > maxR) maxR = r;
      if (g < minG) minG = g; if (g > maxG) maxG = g;
      if (b < minB) minB = b; if (b > maxB) maxB = b;
    }

    const spanR = maxR - minR;
    const spanG = maxG - minG;
    const spanB = maxB - minB;
    const bestSpan = Math.max(spanR, spanG, spanB);
    if (bestSpan < 8) return null;

    let chOffset = 0;
    let chMin = minR;
    let chSpan = spanR;
    if (spanG > chSpan) { chOffset = 1; chMin = minG; chSpan = spanG; }
    if (spanB > chSpan) { chOffset = 2; chMin = minB; chSpan = spanB; }

    const out = new Uint8ClampedArray(length);
    const factor = 255 / chSpan;
    for (let i = 0; i < length; i += 4) {
      const v = Math.round((rgba[i + chOffset] - chMin) * factor);
      out[i] = v;
      out[i + 1] = v;
      out[i + 2] = v;
      out[i + 3] = 255;
    }
    return out;
  }

  function pointNearBox(x, y, box, margin) {
    return (
      x >= box.minX - margin &&
      x <= box.maxX + margin &&
      y >= box.minY - margin &&
      y <= box.maxY + margin
    );
  }

  function dedupeMerge(target, incoming) {
    for (const item of incoming) {
      const box = cornersBounds(item.corners);
      const exists = target.some(
        (existing) => existing.data === item.data && boxesOverlapHigh(cornersBounds(existing.corners), box)
      );
      if (!exists) target.push(item);
    }
  }

  function decodeQRsFromSource(source, srcW, srcH, options) {
    const opts = options || {};
    const maxResults = opts.maxResults || DEFAULT_MAX_RESULTS;
    const mayHaveAlpha = opts.mayHaveAlpha !== false;
    const hasCursor = typeof opts.cursorX === 'number' && typeof opts.cursorY === 'number';

    if (!source || !srcW || !srcH || srcW < 16 || srcH < 16) return [];

    const maxDim = Math.max(srcW, srcH);
    let scale = 1;
    let crisp = false;
    if (maxDim < MIN_UPSCALE_DIM) {
      scale = Math.min(4, Math.ceil(320 / maxDim));
      crisp = true;
    } else if (maxDim > MAX_FULL_DIM) {
      scale = MAX_FULL_DIM / maxDim;
    }

    const pad = Math.min(64, Math.max(24, Math.round(Math.min(srcW, srcH) * scale * 0.08)));
    const toSrc = (p) => ({ x: (p.x - pad) / scale, y: (p.y - pad) / scale });

    // Pass 1: White background + quiet-zone padding
    const pass1 = renderPadded(source, 0, 0, srcW, srcH, scale, '#ffffff', pad, crisp);
    const pass1Snapshot = pass1.ctx.getImageData(0, 0, pass1.canvas.width, pass1.canvas.height);
    const results = scanCanvasMulti(pass1.canvas, pass1.ctx, '#ffffff', toSrc, maxResults);

    // Progressive native-resolution cursor crops (multi-QR images and tiny QRs in large images)
    const cursorNearFound =
      hasCursor &&
      results.some((r) => pointNearBox(opts.cursorX, opts.cursorY, cornersBounds(r.corners), 36));

    if ((results.length === 0 || !cursorNearFound) && hasCursor && maxDim > 260) {
      for (const size of [260, 440, 760]) {
        const targetW = srcW <= size * 1.15 ? srcW : size;
        const targetH = srcH <= size * 1.15 ? srcH : size;
        if (targetW >= srcW * 0.96 && targetH >= srcH * 0.96) continue;

        const cx = Math.max(0, Math.min(srcW - targetW, Math.round(opts.cursorX - targetW / 2)));
        const cy = Math.max(0, Math.min(srcH - targetH, Math.round(opts.cursorY - targetH / 2)));
        const cw = Math.min(targetW, srcW - cx);
        const ch = Math.min(targetH, srcH - cy);
        if (cw < 24 || ch < 24) continue;

        const cropPad = 28;
        const cropScale = Math.min(cw, ch) < 220 ? 2 : 1;
        const cropWork = renderPadded(source, cx, cy, cw, ch, cropScale, '#ffffff', cropPad, cropScale > 1);
        const cropToSrc = (p) => ({
          x: cx + (p.x - cropPad) / cropScale,
          y: cy + (p.y - cropPad) / cropScale,
        });
        const cropHits = scanCanvasMulti(cropWork.canvas, cropWork.ctx, '#ffffff', cropToSrc, 3);
        if (cropHits.length > 0) {
          dedupeMerge(results, cropHits);
          break;
        }
      }
    }

    if (results.length > 0) return results;

    // Pass 2: Dark background composite for transparent white-module QRs
    if (mayHaveAlpha) {
      const pass2 = renderPadded(source, 0, 0, srcW, srcH, scale, '#000000', pad, crisp);
      const darkHits = scanCanvasMulti(pass2.canvas, pass2.ctx, '#000000', toSrc, maxResults);
      if (darkHits.length > 0) return darkHits;
    }

    // Pass 3: Widest-channel contrast stretch for colored / low-contrast QRs
    const qrFn = getJsQR();
    if (qrFn) {
      const stretched = buildChannelStretchedData(pass1Snapshot.data, pass1Snapshot.data.length);
      if (stretched) {
        const hit = qrFn(stretched, pass1.canvas.width, pass1.canvas.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (hit && hit.data) {
          return [{ data: hit.data, corners: mapCorners(hit.location, toSrc) }];
        }
      }
    }

    // Pass 4: Crisp 2x nearest-neighbor upscale for medium-small blurry QRs
    if (maxDim >= MIN_UPSCALE_DIM && maxDim <= 540) {
      const upScale = 2;
      const upPad = 32;
      const upWork = renderPadded(source, 0, 0, srcW, srcH, upScale, '#ffffff', upPad, true);
      const upHits = scanCanvasMulti(
        upWork.canvas,
        upWork.ctx,
        '#ffffff',
        (p) => ({ x: (p.x - upPad) / upScale, y: (p.y - upPad) / upScale }),
        maxResults
      );
      if (upHits.length > 0) return upHits;
    }

    // Pass 5: Morphological dilation rescue for circular dot-matrix QRs
    if (qrFn) {
      const dotScale = maxDim > 300 ? 280 / maxDim : scale;
      const dotPad = 24;
      const dotWork = renderPadded(source, 0, 0, srcW, srcH, dotScale, '#ffffff', dotPad, false);
      const dotRgba = dotWork.ctx.getImageData(0, 0, dotWork.canvas.width, dotWork.canvas.height).data;
      const dotToSrc = (p) => ({ x: (p.x - dotPad) / dotScale, y: (p.y - dotPad) / dotScale });
      for (const [rad, darkDots] of [[1, true], [2, true], [1, false], [2, false]]) {
        const dilated = dilateDotsData(dotRgba, dotWork.canvas.width, dotWork.canvas.height, rad, darkDots);
        const hit = qrFn(dilated, dotWork.canvas.width, dotWork.canvas.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (hit && hit.data) {
          return [{ data: hit.data, corners: mapCorners(hit.location, dotToSrc) }];
        }
      }
    }

    return [];
  }

  async function decodeQRsAsync(source, srcW, srcH, options) {
    const hits = decodeQRsFromSource(source, srcW, srcH, options);
    if (hits.length > 0) return hits;

    if (typeof BarcodeDetector !== 'undefined') {
      try {
        const detector = new BarcodeDetector({ formats: ['qr_code'] });
        const detected = await detector.detect(source);
        if (Array.isArray(detected) && detected.length > 0) {
          return detected
            .filter((d) => d && d.rawValue && Array.isArray(d.cornerPoints) && d.cornerPoints.length >= 4)
            .map((d) => ({
              data: d.rawValue,
              corners: {
                topLeft: { x: d.cornerPoints[0].x, y: d.cornerPoints[0].y },
                topRight: { x: d.cornerPoints[1].x, y: d.cornerPoints[1].y },
                bottomRight: { x: d.cornerPoints[2].x, y: d.cornerPoints[2].y },
                bottomLeft: { x: d.cornerPoints[3].x, y: d.cornerPoints[3].y },
              },
            }));
        }
      } catch (_) {}
    }
    return [];
  }

  async function runGridPass(source, srcW, srcH, tileSize, tileScale, crisp, target) {
    const tileW = Math.min(srcW, tileSize);
    const tileH = Math.min(srcH, tileSize);
    const stepX = Math.max(110, Math.round(tileW * 0.58));
    const stepY = Math.max(110, Math.round(tileH * 0.58));

    const xs = [];
    for (let x = 0; x < srcW; x += stepX) {
      xs.push(Math.min(x, Math.max(0, srcW - tileW)));
      if (x + tileW >= srcW) break;
    }
    const ys = [];
    for (let y = 0; y < srcH; y += stepY) {
      ys.push(Math.min(y, Math.max(0, srcH - tileH)));
      if (y + tileH >= srcH) break;
    }

    for (const ty of ys) {
      for (const tx of xs) {
        const cw = Math.min(tileW, srcW - tx);
        const ch = Math.min(tileH, srcH - ty);
        if (cw < 32 || ch < 32) continue;
        const tilePad = 24;
        const effScale = tileScale || (Math.max(cw, ch) > 800 ? 800 / Math.max(cw, ch) : 1);
        const work = renderPadded(source, tx, ty, cw, ch, effScale, '#ffffff', tilePad, Boolean(crisp));
        const tileHits = scanCanvasMulti(
          work.canvas,
          work.ctx,
          '#ffffff',
          (p) => ({ x: tx + (p.x - tilePad) / effScale, y: ty + (p.y - tilePad) / effScale }),
          4
        );
        if (tileHits.length > 0) dedupeMerge(target, tileHits);
      }
    }
  }

  async function scanViewportGrid(source, srcW, srcH) {
    const all = await decodeQRsAsync(source, srcW, srcH, { mayHaveAlpha: false, maxResults: 8 });
    const maxDim = Math.max(srcW, srcH);

    await runGridPass(source, srcW, srcH, Math.max(320, Math.round(maxDim * 0.45)), 0, false, all);
    await runGridPass(source, srcW, srcH, Math.max(240, Math.round(maxDim * 0.26)), 0, false, all);

    // Rescue pass for small/dense QRs on posters or zoomed-out PDFs
    if (all.length === 0) {
      const fineSize = Math.max(150, Math.round(maxDim * 0.16));
      await runGridPass(source, srcW, srcH, fineSize, 2, true, all);
    }

    return all;
  }

  const api = {
    decodeQRsFromSource,
    decodeQRsAsync,
    scanViewportGrid,
    cornersBounds,
  };

  root.InstantScanDecode = api;
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
})(typeof self !== 'undefined' ? self : globalThis);
