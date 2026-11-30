(function (root) {
  'use strict';

  const { cornersBounds } = root.InstantScanDecode || {};

  function parseObjectPosToken(token, freeSpace) {
    if (!token) return freeSpace * 0.5;
    if (token.endsWith('%')) return freeSpace * (parseFloat(token) / 100);
    if (token.endsWith('px')) return parseFloat(token);
    if (token === 'left' || token === 'top') return 0;
    if (token === 'right' || token === 'bottom') return freeSpace;
    return freeSpace * 0.5;
  }

  function getContentBox(el) {
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const scaleX = el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1;
    const scaleY = el.offsetHeight > 0 ? rect.height / el.offsetHeight : 1;

    const padL = ((parseFloat(cs.borderLeftWidth) || 0) + (parseFloat(cs.paddingLeft) || 0)) * scaleX;
    const padR = ((parseFloat(cs.borderRightWidth) || 0) + (parseFloat(cs.paddingRight) || 0)) * scaleX;
    const padT = ((parseFloat(cs.borderTopWidth) || 0) + (parseFloat(cs.paddingTop) || 0)) * scaleY;
    const padB = ((parseFloat(cs.borderBottomWidth) || 0) + (parseFloat(cs.paddingBottom) || 0)) * scaleY;

    return {
      rect,
      cs,
      left: rect.left + padL,
      top: rect.top + padT,
      width: Math.max(1, rect.width - padL - padR),
      height: Math.max(1, rect.height - padT - padB),
    };
  }

  function computeMediaDrawRect(el, srcW, srcH, isBackground) {
    const box = getContentBox(el);
    const cW = box.width;
    const cH = box.height;

    if (isBackground) {
      const bgSize = (box.cs.backgroundSize || 'auto').trim();
      let drawW = srcW;
      let drawH = srcH;
      if (bgSize === 'contain') {
        const r = Math.min(cW / srcW, cH / srcH);
        drawW = srcW * r;
        drawH = srcH * r;
      } else if (bgSize === 'cover') {
        const r = Math.max(cW / srcW, cH / srcH);
        drawW = srcW * r;
        drawH = srcH * r;
      } else if (bgSize === '100% 100%' || bgSize === '100%') {
        drawW = cW;
        drawH = cH;
      } else {
        const parts = bgSize.split(/\s+/);
        if (parts[0] && parts[0].endsWith('%')) drawW = (cW * parseFloat(parts[0])) / 100;
        else if (parts[0] && parts[0].endsWith('px')) drawW = parseFloat(parts[0]);
        if (parts[1] && parts[1].endsWith('%')) drawH = (cH * parseFloat(parts[1])) / 100;
        else if (parts[1] && parts[1].endsWith('px')) drawH = parseFloat(parts[1]);
        else if (parts[0] && parts[0] !== 'auto') drawH = drawW * (srcH / srcW);
        if ((!parts[0] || parts[0] === 'auto') && parts[1] && parts[1] !== 'auto') {
          drawW = drawH * (srcW / srcH);
        }
      }
      const posParts = (box.cs.backgroundPosition || '50% 50%').trim().split(/\s+/);
      const offX = parseObjectPosToken(posParts[0], cW - drawW);
      const offY = parseObjectPosToken(posParts[1] || posParts[0], cH - drawH);
      return { left: box.left + offX, top: box.top + offY, width: drawW, height: drawH, clipBox: box };
    }

    let fit = box.cs.objectFit || 'fill';
    if (fit === 'scale-down') fit = srcW <= cW && srcH <= cH ? 'none' : 'contain';

    let drawW = cW;
    let drawH = cH;
    if (fit === 'contain') {
      const r = Math.min(cW / srcW, cH / srcH);
      drawW = srcW * r;
      drawH = srcH * r;
    } else if (fit === 'cover') {
      const r = Math.max(cW / srcW, cH / srcH);
      drawW = srcW * r;
      drawH = srcH * r;
    } else if (fit === 'none') {
      drawW = srcW;
      drawH = srcH;
    }

    const posParts = (box.cs.objectPosition || '50% 50%').trim().split(/\s+/);
    const offX = parseObjectPosToken(posParts[0], cW - drawW);
    const offY = parseObjectPosToken(posParts[1] || posParts[0], cH - drawH);
    return { left: box.left + offX, top: box.top + offY, width: drawW, height: drawH, clipBox: box };
  }

  function mapSourceCornersToViewport(corners, drawRect, srcW, srcH) {
    const mapPt = (p) => ({
      x: drawRect.left + (p.x / srcW) * drawRect.width,
      y: drawRect.top + (p.y / srcH) * drawRect.height,
    });
    return {
      topLeft: mapPt(corners.topLeft),
      topRight: mapPt(corners.topRight),
      bottomRight: mapPt(corners.bottomRight),
      bottomLeft: mapPt(corners.bottomLeft),
    };
  }

  function cornersToPointsAttr(c) {
    return `${c.topLeft.x.toFixed(1)},${c.topLeft.y.toFixed(1)} ${c.topRight.x.toFixed(1)},${c.topRight.y.toFixed(1)} ${c.bottomRight.x.toFixed(1)},${c.bottomRight.y.toFixed(1)} ${c.bottomLeft.x.toFixed(1)},${c.bottomLeft.y.toFixed(1)}`;
  }

  function buildCornerBracketsPath(c) {
    const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const sides = [dist(pts[0], pts[1]), dist(pts[1], pts[2]), dist(pts[2], pts[3]), dist(pts[3], pts[0])];
    const minSide = Math.min(...sides);
    const arm = Math.min(22, Math.max(7, minSide * 0.22));
    const pad = Math.min(5, Math.max(2, minSide * 0.03));

    const unit = (from, to) => {
      const d = dist(from, to) || 1;
      return { x: (to.x - from.x) / d, y: (to.y - from.y) / d };
    };

    const cmds = [];
    for (let i = 0; i < 4; i++) {
      const curr = pts[i];
      const uPrev = unit(curr, pts[(i + 3) % 4]);
      const uNext = unit(curr, pts[(i + 1) % 4]);
      const corner = {
        x: curr.x - (uPrev.x + uNext.x) * pad,
        y: curr.y - (uPrev.y + uNext.y) * pad,
      };
      const p1 = { x: corner.x + uPrev.x * arm, y: corner.y + uPrev.y * arm };
      const p2 = { x: corner.x + uNext.x * arm, y: corner.y + uNext.y * arm };
      cmds.push(`M${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L${corner.x.toFixed(1)} ${corner.y.toFixed(1)} L${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`);
    }
    return cmds.join(' ');
  }

  function pointInPolygon(x, y, polyPts) {
    let inside = false;
    for (let i = 0, j = polyPts.length - 1; i < polyPts.length; j = i++) {
      const xi = polyPts[i].x, yi = polyPts[i].y;
      const xj = polyPts[j].x, yj = polyPts[j].y;
      const intersect = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInCorners(x, y, c, margin) {
    const pts = [c.topLeft, c.topRight, c.bottomRight, c.bottomLeft];
    if (pointInPolygon(x, y, pts)) return true;
    if (!margin) return false;
    const b = cornersBounds(c);
    return x >= b.minX - margin && x <= b.maxX + margin && y >= b.minY - margin && y <= b.maxY + margin;
  }

  function positionPillNearBox(pillEl, box, avoidRects) {
    pillEl.style.transform = 'translate3d(0,0,0)';
    const pillRect = pillEl.getBoundingClientRect();
    const pillW = pillRect.width || 180;
    const pillH = pillRect.height || 36;
    const gap = 10;

    let pillX = (box.minX + box.maxX) / 2 - pillW / 2;
    pillX = Math.max(12, Math.min(window.innerWidth - pillW - 12, pillX));

    let pillY = box.maxY + gap;
    if (pillY + pillH > window.innerHeight - 12) {
      const aboveY = box.minY - pillH - gap;
      pillY = aboveY >= 12 ? aboveY : Math.max(12, Math.min(window.innerHeight - pillH - 12, box.maxY - pillH - 12));
    }

    if (avoidRects && avoidRects.length > 0) {
      for (let attempt = 0; attempt < 4; attempt++) {
        const hit = avoidRects.find(
          (r) => pillX < r.maxX + 6 && pillX + pillW > r.minX - 6 && pillY < r.maxY + 6 && pillY + pillH > r.minY - 6
        );
        if (!hit) break;
        const shifted = hit.maxY + 8;
        if (shifted + pillH <= window.innerHeight - 12) {
          pillY = shifted;
        } else if (box.minY - pillH - gap >= 12) {
          pillY = box.minY - pillH - gap;
          break;
        } else {
          break;
        }
      }
    }

    pillEl.style.left = `${Math.round(pillX)}px`;
    pillEl.style.top = `${Math.round(pillY)}px`;
    return { minX: pillX, maxX: pillX + pillW, minY: pillY, maxY: pillY + pillH };
  }

  function computeViewportCorners(state, qr) {
    if (qr.mode === 'viewport_fixed') {
      const dx = (qr.scrollXAtCapture || 0) - window.scrollX;
      const dy = (qr.scrollYAtCapture || 0) - window.scrollY;
      return {
        topLeft: { x: qr.corners.topLeft.x + dx, y: qr.corners.topLeft.y + dy },
        topRight: { x: qr.corners.topRight.x + dx, y: qr.corners.topRight.y + dy },
        bottomRight: { x: qr.corners.bottomRight.x + dx, y: qr.corners.bottomRight.y + dy },
        bottomLeft: { x: qr.corners.bottomLeft.x + dx, y: qr.corners.bottomLeft.y + dy },
      };
    }
    if (qr.mode === 'svg') {
      return mapSourceCornersToViewport(qr.corners, getContentBox(state.el), state.srcW, state.srcH);
    }
    const drawRect = computeMediaDrawRect(state.el, state.srcW, state.srcH, state.type === 'bg');
    return mapSourceCornersToViewport(qr.corners, drawRect, state.srcW, state.srcH);
  }

  root.InstantScanGeometry = {
    getContentBox,
    computeMediaDrawRect,
    cornersToPointsAttr,
    buildCornerBracketsPath,
    pointInCorners,
    positionPillNearBox,
    computeViewportCorners,
  };
})(typeof self !== 'undefined' ? self : globalThis);
