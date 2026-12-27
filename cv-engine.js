/**
 * UkurPresisi — Pure JS Computer Vision & Perspective Photogrammetry Engine
 * Works 100% offline in the browser with zero external dependencies.
 */
(function (global) {
  'use strict';

  function solveLinearSystem(A, b) {
    const n = b.length;
    const M = A.map((row, i) => [...row, b[i]]);

    for (let col = 0; col < n; col++) {
      let maxRow = col;
      let maxVal = Math.abs(M[col][col]);
      for (let row = col + 1; row < n; row++) {
        const val = Math.abs(M[row][col]);
        if (val > maxVal) {
          maxVal = val;
          maxRow = row;
        }
      }
      if (maxVal < 1e-12) return null;
      if (maxRow !== col) {
        const tmp = M[col];
        M[col] = M[maxRow];
        M[maxRow] = tmp;
      }

      const pivot = M[col][col];
      for (let j = col; j <= n; j++) M[col][j] /= pivot;

      for (let row = 0; row < n; row++) {
        if (row === col) continue;
        const factor = M[row][col];
        for (let j = col; j <= n; j++) {
          M[row][j] -= factor * M[col][j];
        }
      }
    }
    return M.map((row) => row[n]);
  }

  /**
   * Computes 3x3 Homography matrix H mapping srcPts[i] -> dstPts[i].
   * H is returned as a flat 9-element row-major array with H[8] = 1.
   */
  function computeHomography(srcPts, dstPts) {
    if (srcPts.length !== 4 || dstPts.length !== 4) return null;
    const A = [];
    const b = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = srcPts[i];
      const { x: u, y: v } = dstPts[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      b.push(v);
    }
    const h = solveLinearSystem(A, b);
    if (!h) return null;
    return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
  }

  function invertHomography(H) {
    const [a, b, c, d, e, f, g, h, i] = H;
    const A = e * i - f * h;
    const B = -(d * i - f * g);
    const C = d * h - e * g;
    const D = -(b * i - c * h);
    const E = a * i - c * g;
    const F = -(a * h - b * g);
    const G = b * f - c * e;
    const I = -(a * f - c * d);
    const J = a * e - b * d;
    const det = a * A + b * B + c * C;
    if (Math.abs(det) < 1e-12) return null;
    return [A / det, D / det, G / det, B / det, E / det, I / det, C / det, F / det, J / det];
  }

  function applyHomography(H, x, y) {
    const w = H[6] * x + H[7] * y + H[8];
    if (Math.abs(w) < 1e-9) return { x: NaN, y: NaN, w: 0 };
    return {
      x: (H[0] * x + H[1] * y + H[2]) / w,
      y: (H[3] * x + H[4] * y + H[5]) / w,
      w
    };
  }

  /**
   * Orders 4 arbitrary points into [Top-Left, Top-Right, Bottom-Right, Bottom-Left].
   */
  function orderQuad(pts) {
    const cx = pts.reduce((s, p) => s + p.x, 0) / 4;
    const cy = pts.reduce((s, p) => s + p.y, 0) / 4;
    const sorted = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    // Find top-left (smallest x + y)
    let tlIdx = 0;
    let minSum = Infinity;
    for (let i = 0; i < 4; i++) {
      const s = sorted[i].x + sorted[i].y;
      if (s < minSum) {
        minSum = s;
        tlIdx = i;
      }
    }
    const ordered = [];
    for (let i = 0; i < 4; i++) {
      ordered.push(sorted[(tlIdx + i) % 4]);
    }
    return ordered;
  }

  function dist(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  }

  /**
   * Checks whether reference quad is portrait or landscape relative to expected dims,
   * and returns matched [refWidthMm, refHeightMm] so orientation matches photo.
   */
  function resolveRefOrientation(orderedQuad, wMm, hMm) {
    const topLen = dist(orderedQuad[0], orderedQuad[1]);
    const botLen = dist(orderedQuad[3], orderedQuad[2]);
    const leftLen = dist(orderedQuad[0], orderedQuad[3]);
    const rightLen = dist(orderedQuad[1], orderedQuad[2]);
    const avgHoriz = (topLen + botLen) * 0.5;
    const avgVert = (leftLen + rightLen) * 0.5;
    const longMm = Math.max(wMm, hMm);
    const shortMm = Math.min(wMm, hMm);
    if (avgHoriz >= avgVert) {
      return { widthMm: longMm, heightMm: shortMm };
    }
    return { widthMm: shortMm, heightMm: longMm };
  }

  /**
   * Estimates perspective skew level from opposite edge ratios.
   */
  function estimatePerspectiveTilt(quad) {
    const top = dist(quad[0], quad[1]);
    const bot = dist(quad[3], quad[2]);
    const left = dist(quad[0], quad[3]);
    const right = dist(quad[1], quad[2]);
    const rH = Math.max(top, bot) / Math.max(1, Math.min(top, bot));
    const rV = Math.max(left, right) / Math.max(1, Math.min(left, right));
    const skew = Math.max(rH, rV) - 1;
    // Approximate tilt severity
    let label = 'Sangat Rata';
    let level = 'good';
    if (skew > 0.35) {
      label = 'Terlalu Miring';
      level = 'bad';
    } else if (skew > 0.16) {
      label = 'Agak Miring';
      level = 'warn';
    }
    return { skew, label, level };
  }

  function isConvexQuad(q) {
    let sign = 0;
    for (let i = 0; i < 4; i++) {
      const a = q[i];
      const b = q[(i + 1) % 4];
      const c = q[(i + 2) % 4];
      const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
      if (Math.abs(cross) < 1e-3) return false;
      const s = cross > 0 ? 1 : -1;
      if (sign === 0) sign = s;
      else if (sign !== s) return false;
    }
    return true;
  }

  /**
   * Builds a rectified top-down orthographic canvas where pixels map linearly to millimeters.
   */
  function buildRectifiedPlane(sourceCanvas, rawQuad, refWMm, refHMm, maxOutputDim = 1280) {
    const quad = orderQuad(rawQuad);
    if (!isConvexQuad(quad)) {
      throw new Error('Keempat sudut kartu acuan harus membentuk segi empat cembung (tidak saling menyilang).');
    }
    const { widthMm, heightMm } = resolveRefOrientation(quad, refWMm, refHMm);
    const refDstMm = [
      { x: 0, y: 0 },
      { x: widthMm, y: 0 },
      { x: widthMm, y: heightMm },
      { x: 0, y: heightMm }
    ];

    const H_srcToMm = computeHomography(quad, refDstMm);
    const H_mmToSrc = computeHomography(refDstMm, quad);
    if (!H_srcToMm || !H_mmToSrc) {
      throw new Error('Gagal menghitung kalibrasi perspektif. Pastikan keempat sudut acuan tidak segaris.');
    }

    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;

    // Project source image corners to millimeter plane
    const srcCorners = [
      { x: 0, y: 0 },
      { x: srcW, y: 0 },
      { x: srcW, y: srcH },
      { x: 0, y: srcH }
    ];

    // Clamp extreme horizon projections so canvas stays safe
    const refAvgPx = (dist(quad[0], quad[1]) + dist(quad[3], quad[2])) * 0.5;
    const approxPxPerMm = Math.max(0.5, refAvgPx / widthMm);
    const maxReachX = Math.max(widthMm * 6, (srcW / approxPxPerMm) * 1.45);
    const maxReachY = Math.max(heightMm * 6, (srcH / approxPxPerMm) * 1.45);

    let minX = 0;
    let maxX = widthMm;
    let minY = 0;
    let maxY = heightMm;

    for (const sc of srcCorners) {
      const p = applyHomography(H_srcToMm, sc.x, sc.y);
      if (p.w <= 0.05 || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const cx = Math.max(-maxReachX, Math.min(maxReachX + widthMm, p.x));
      const cy = Math.max(-maxReachY, Math.min(maxReachY + heightMm, p.y));
      minX = Math.min(minX, cx);
      maxX = Math.max(maxX, cx);
      minY = Math.min(minY, cy);
      maxY = Math.max(maxY, cy);
    }

    // Add tiny padding around edges
    const padMm = 2;
    minX -= padMm;
    maxX += padMm;
    minY -= padMm;
    maxY += padMm;

    const totalW_mm = Math.max(widthMm, maxX - minX);
    const totalH_mm = Math.max(heightMm, maxY - minY);

    const scale = Math.min(maxOutputDim / totalW_mm, maxOutputDim / totalH_mm);
    const outW = Math.max(64, Math.round(totalW_mm * scale));
    const outH = Math.max(64, Math.round(totalH_mm * scale));
    const pxPerMm = outW / totalW_mm;

    const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
    const srcImg = srcCtx.getImageData(0, 0, srcW, srcH);
    const sd = srcImg.data;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = outW;
    outCanvas.height = outH;
    const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
    const outImg = outCtx.createImageData(outW, outH);
    const od = outImg.data;

    // Bilinear warp from source -> rectified mm space
    const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = H_mmToSrc;
    const invPxPerMm = 1 / pxPerMm;

    for (let y = 0; y < outH; y++) {
      const ym = minY + (y + 0.5) * invPxPerMm;
      const rowOffset = y * outW * 4;
      const hy1 = h1 * ym + h2;
      const hy4 = h4 * ym + h5;
      const hy7 = h7 * ym + h8;

      for (let x = 0; x < outW; x++) {
        const xm = minX + (x + 0.5) * invPxPerMm;
        const w = h6 * xm + hy7;
        if (w <= 1e-6) continue;
        const sx = (h0 * xm + hy1) / w;
        const sy = (h3 * xm + hy4) / w;

        const outIdx = rowOffset + x * 4;
        if (sx >= 0 && sx < srcW - 1 && sy >= 0 && sy < srcH - 1) {
          const x0 = sx | 0;
          const y0 = sy | 0;
          const dx = sx - x0;
          const dy = sy - y0;
          const w00 = (1 - dx) * (1 - dy);
          const w10 = dx * (1 - dy);
          const w01 = (1 - dx) * dy;
          const w11 = dx * dy;

          const i00 = (y0 * srcW + x0) * 4;
          const i10 = i00 + 4;
          const i01 = i00 + srcW * 4;
          const i11 = i01 + 4;

          od[outIdx] = sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11;
          od[outIdx + 1] = sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11;
          od[outIdx + 2] = sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11;
          od[outIdx + 3] = 255;
        } else {
          od[outIdx] = 10;
          od[outIdx + 1] = 16;
          od[outIdx + 2] = 28;
          od[outIdx + 3] = 255;
        }
      }
    }

    outCtx.putImageData(outImg, 0, 0);

    return {
      canvas: outCanvas,
      H_srcToMm,
      H_mmToSrc,
      pxPerMm,
      mmPerPx: 1 / pxPerMm,
      nativePxPerMm: approxPxPerMm,
      mmBounds: { minX, minY, widthMm: totalW_mm, heightMm: totalH_mm },
      refRectMm: { x: 0, y: 0, w: widthMm, h: heightMm },
      orderedQuad: quad,
      tilt: estimatePerspectiveTilt(quad)
    };
  }

  /**
   * Convex Hull (Andrew's monotone chain)
   */
  function convexHull(points) {
    if (points.length <= 3) return points.slice();
    const pts = points.slice().sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
    const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
        lower.pop();
      }
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
        upper.pop();
      }
      upper.push(p);
    }
    lower.pop();
    upper.pop();
    return lower.concat(upper);
  }

  /**
   * Minimum-area oriented bounding box from convex hull vertices.
   */
  function minAreaRect(hull) {
    const n = hull.length;
    if (n === 0) return null;
    if (n === 1) {
      return {
        corners: [hull[0], hull[0], hull[0], hull[0]],
        width: 0,
        height: 0,
        angle: 0,
        area: 0
      };
    }

    let bestArea = Infinity;
    let bestRect = null;

    for (let i = 0; i < n; i++) {
      const p1 = hull[i];
      const p2 = hull[(i + 1) % n];
      const ex = p2.x - p1.x;
      const ey = p2.y - p1.y;
      const elen = Math.hypot(ex, ey);
      if (elen < 1e-9) continue;

      const ux = ex / elen;
      const uy = ey / elen;
      const vx = -uy;
      const vy = ux;

      let minU = Infinity, maxU = -Infinity;
      let minV = Infinity, maxV = -Infinity;

      for (let j = 0; j < n; j++) {
        const px = hull[j].x;
        const py = hull[j].y;
        const u = px * ux + py * uy;
        const v = px * vx + py * vy;
        if (u < minU) minU = u;
        if (u > maxU) maxU = u;
        if (v < minV) minV = v;
        if (v > maxV) maxV = v;
      }

      const w = maxU - minU;
      const h = maxV - minV;
      const area = w * h;
      if (area < bestArea) {
        bestArea = area;
        const c0 = { x: minU * ux + minV * vx, y: minU * uy + minV * vy };
        const c1 = { x: maxU * ux + minV * vx, y: maxU * uy + minV * vy };
        const c2 = { x: maxU * ux + maxV * vx, y: maxU * uy + maxV * vy };
        const c3 = { x: minU * ux + maxV * vx, y: minU * uy + maxV * vy };
        bestRect = {
          corners: [c0, c1, c2, c3],
          width: w,
          height: h,
          angle: Math.atan2(uy, ux),
          area
        };
      }
    }
    return bestRect;
  }

  function otsuThreshold(hist, total) {
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0;
    let wB = 0;
    let varMax = -1;
    let threshold = 64;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > varMax) {
        varMax = between;
        threshold = t;
      }
    }
    return threshold;
  }

  function morphDilate(mask, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const r = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = r + x;
        if (
          mask[i] || mask[i - 1] || mask[i + 1] ||
          mask[i - w] || mask[i + w] ||
          mask[i - w - 1] || mask[i - w + 1] ||
          mask[i + w - 1] || mask[i + w + 1]
        ) {
          out[i] = 1;
        }
      }
    }
    return out;
  }

  function morphErode(mask, w, h) {
    const out = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      const r = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = r + x;
        if (
          mask[i] && mask[i - 1] && mask[i + 1] &&
          mask[i - w] && mask[i + w] &&
          mask[i - w - 1] && mask[i - w + 1] &&
          mask[i + w - 1] && mask[i + w + 1]
        ) {
          out[i] = 1;
        }
      }
    }
    return out;
  }

  function medianOf(arr) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    return s[s.length >> 1];
  }

  /**
   * Automatically detects objects on the rectified plane, excluding the reference card.
   * Returns list of measured objects sorted by area (largest first).
   */
  function autoDetectObjects(rectified, options = {}) {
    const {
      sensitivity = 0.5, // 0.0 (strict) .. 1.0 (sensitive)
      minSizeMm = 8,
      maxAreaRatio = 0.55
    } = options;

    const { canvas, pxPerMm, mmBounds, refRectMm } = rectified;
    const maxDim = 480;
    const ds = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(64, Math.round(canvas.width * ds));
    const h = Math.max(64, Math.round(canvas.height * ds));
    const dPxPerMm = pxPerMm * ds;

    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    tctx.drawImage(canvas, 0, 0, w, h);
    const data = tctx.getImageData(0, 0, w, h).data;

    // Build valid-pixel mask (exclude out-of-frame dark fill #0a101c)
    // and sample background RGB using median of non-ref interior points
    const valid = new Uint8Array(w * h);
    const bgR = [];
    const bgG = [];
    const bgB = [];
    const padRef = 4; // mm margin around reference card

    const stride = 3;
    for (let y = 0; y < h; y++) {
      const ym = mmBounds.minY + (y + 0.5) / dPxPerMm;
      for (let x = 0; x < w; x++) {
        const xm = mmBounds.minX + (x + 0.5) / dPxPerMm;
        const i = (y * w + x) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const isVoid = r <= 12 && g <= 18 && b <= 30;
        if (!isVoid) valid[y * w + x] = 1;

        if (!isVoid && (x % stride === 0) && (y % stride === 0)) {
          const inRef =
            xm >= refRectMm.x - padRef && xm <= refRectMm.x + refRectMm.w + padRef &&
            ym >= refRectMm.y - padRef && ym <= refRectMm.y + refRectMm.h + padRef;
          if (!inRef) {
            bgR.push(r);
            bgG.push(g);
            bgB.push(b);
          }
        }
      }
    }

    const baseR = medianOf(bgR);
    const baseG = medianOf(bgG);
    const baseB = medianOf(bgB);

    // Compute perceptual color distance from dominant desk/surface background
    const distMap = new Uint8Array(w * h);
    const hist = new Uint32Array(256);
    let validCount = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!valid[p]) continue;
        const i = p * 4;
        const dr = data[i] - baseR;
        const dg = data[i + 1] - baseG;
        const db = data[i + 2] - baseB;
        // Weighted Euclidean distance (human-eye sensitivity)
        const d = Math.min(255, Math.round(Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.9));
        distMap[p] = d;
        hist[d]++;
        validCount++;
      }
    }

    // Automatic Otsu threshold adjusted slightly by sensitivity slider
    let thr = otsuThreshold(hist, Math.max(1, validCount));
    // Blend with sensitivity (higher sensitivity -> lower threshold)
    const bias = (0.5 - sensitivity) * 48;
    thr = Math.max(20, Math.min(180, Math.round(thr + bias)));

    let mask = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
      if (valid[p] && distMap[p] >= thr) {
        // Explicitly suppress reference card pixels so it doesn't merge with nearby objects
        const y = (p / w) | 0;
        const x = p - y * w;
        const xm = mmBounds.minX + (x + 0.5) / dPxPerMm;
        const ym = mmBounds.minY + (y + 0.5) / dPxPerMm;
        const inRef =
          xm >= refRectMm.x - 1.5 && xm <= refRectMm.x + refRectMm.w + 1.5 &&
          ym >= refRectMm.y - 1.5 && ym <= refRectMm.y + refRectMm.h + 1.5;
        if (!inRef) mask[p] = 1;
      }
    }

    // Morphological open then close to eliminate speckles and fill small glare holes
    mask = morphErode(mask, w, h);
    mask = morphDilate(mask, w, h);
    mask = morphDilate(mask, w, h);
    mask = morphErode(mask, w, h);

    // Connected components (iterative BFS/DFS)
    const visited = new Uint8Array(w * h);
    const minAreaPx = Math.max(25, Math.round(minSizeMm * minSizeMm * dPxPerMm * dPxPerMm * 0.55));
    const maxAreaPx = Math.round(validCount * maxAreaRatio);
    const objects = [];

    const stack = new Int32Array(w * h);

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const start = y * w + x;
        if (!mask[start] || visited[start]) continue;

        let sp = 0;
        stack[sp++] = start;
        visited[start] = 1;

        let count = 0;
        let sumX = 0;
        let sumY = 0;
        let minBx = x, maxBx = x, minBy = y, maxBy = y;
        const boundaryPts = [];

        while (sp > 0) {
          const cur = stack[--sp];
          const cy = (cur / w) | 0;
          const cx = cur - cy * w;
          count++;
          sumX += cx;
          sumY += cy;
          if (cx < minBx) minBx = cx;
          if (cx > maxBx) maxBx = cx;
          if (cy < minBy) minBy = cy;
          if (cy > maxBy) maxBy = cy;

          let isEdge = false;
          const neighbors = [cur - 1, cur + 1, cur - w, cur + w];
          for (let k = 0; k < 4; k++) {
            const np = neighbors[k];
            const ny = (np / w) | 0;
            const nx = np - ny * w;
            if (nx < 0 || nx >= w || ny < 0 || ny >= h || !mask[np]) {
              isEdge = true;
            } else if (!visited[np]) {
              visited[np] = 1;
              stack[sp++] = np;
            }
          }
          if (isEdge) {
            boundaryPts.push({
              x: mmBounds.minX + (cx + 0.5) / dPxPerMm,
              y: mmBounds.minY + (cy + 0.5) / dPxPerMm
            });
          }
        }

        if (count < minAreaPx || count > maxAreaPx) continue;
        if (boundaryPts.length < 8) continue;

        // Ignore weird ultra-thin border strips touching the canvas edge
        const touchesEdge = minBx <= 2 || maxBx >= w - 3 || minBy <= 2 || maxBy >= h - 3;
        const bwMm = (maxBx - minBx + 1) / dPxPerMm;
        const bhMm = (maxBy - minBy + 1) / dPxPerMm;
        if (touchesEdge && (bwMm < minSizeMm * 1.5 || bhMm < minSizeMm * 1.5)) continue;

        const hull = convexHull(boundaryPts);
        const rect = minAreaRect(hull);
        if (!rect) continue;

        const lengthMm = Math.max(rect.width, rect.height);
        const widthMm = Math.min(rect.width, rect.height);
        if (widthMm < minSizeMm * 0.5 && lengthMm < minSizeMm) continue;

        const areaMm2 = count / (dPxPerMm * dPxPerMm);
        const rectAreaMm2 = lengthMm * widthMm;
        const rectangularity = rectAreaMm2 > 0 ? Math.min(1, areaMm2 / rectAreaMm2) : 0;

        // Detect roughly circular objects (coin, cap, etc.)
        const aspect = widthMm > 0 ? lengthMm / widthMm : 99;
        const isCircle = aspect < 1.15 && rectangularity > 0.70 && rectangularity < 0.87;

        const centroidMm = {
          x: mmBounds.minX + (sumX / count + 0.5) / dPxPerMm,
          y: mmBounds.minY + (sumY / count + 0.5) / dPxPerMm
        };

        // Ensure edge 0->1 corresponds to length, edge 1->2 to width
        const c = rect.corners;
        const d01 = dist(c[0], c[1]);
        const d12 = dist(c[1], c[2]);
        const cornersMm = d01 >= d12 ? c : [c[1], c[2], c[3], c[0]];

        objects.push({
          id: `obj-${objects.length + 1}`,
          label: isCircle ? `Lingkaran ${objects.length + 1}` : `Benda ${objects.length + 1}`,
          isCircle,
          lengthMm,
          widthMm,
          diameterMm: isCircle ? (lengthMm + widthMm) * 0.5 : null,
          diagonalMm: Math.hypot(lengthMm, widthMm),
          areaMm2,
          boxAreaMm2: rectAreaMm2,
          rectangularity,
          cornersMm,
          hullMm: hull,
          centroidMm,
          touchesEdge
        });
      }
    }

    objects.sort((a, b) => b.areaMm2 - a.areaMm2);
    objects.forEach((o, i) => {
      o.label = o.isCircle ? `Bulat #${i + 1}` : `Benda #${i + 1}`;
      o.id = `obj-${i + 1}`;
    });

    return {
      objects,
      threshold: thr,
      baseColor: { r: Math.round(baseR), g: Math.round(baseG), b: Math.round(baseB) }
    };
  }

  /**
   * Attempts to automatically locate a rectangular reference card (e.g. e-KTP/ATM or A4 paper)
   * on the source image. Falls back to a centered guide quad with confidence = 0.
   */
  function autoDetectReferenceQuad(sourceCanvas, refWMm = 85.6, refHMm = 53.98) {
    const srcW = sourceCanvas.width;
    const srcH = sourceCanvas.height;
    const expectedAspect = Math.max(refWMm, refHMm) / Math.min(refWMm, refHMm);

    // Sensible centered fallback quad
    const guideW = srcW * 0.34;
    const guideH = guideW / expectedAspect;
    const fallback = [
      { x: srcW * 0.5 - guideW * 0.5, y: srcH * 0.5 - guideH * 0.5 },
      { x: srcW * 0.5 + guideW * 0.5, y: srcH * 0.5 - guideH * 0.5 },
      { x: srcW * 0.5 + guideW * 0.5, y: srcH * 0.5 + guideH * 0.5 },
      { x: srcW * 0.5 - guideW * 0.5, y: srcH * 0.5 + guideH * 0.5 }
    ];

    const maxDim = 360;
    const ds = Math.min(1, maxDim / Math.max(srcW, srcH));
    const w = Math.max(64, Math.round(srcW * ds));
    const h = Math.max(64, Math.round(srcH * ds));

    const tmp = document.createElement('canvas');
    tmp.width = w;
    tmp.height = h;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(sourceCanvas, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;

    // Sample border median color as surface background
    const br = [], bg = [], bb = [];
    for (let x = 0; x < w; x += 2) {
      const top = (4 * w + x) * 4;
      const bot = ((h - 5) * w + x) * 4;
      br.push(data[top], data[bot]);
      bg.push(data[top + 1], data[bot + 1]);
      bb.push(data[top + 2], data[bot + 2]);
    }
    const baseR = medianOf(br), baseG = medianOf(bg), baseB = medianOf(bb);

    const gray = new Uint8Array(w * h);
    const distMap = new Uint8Array(w * h);
    const hist = new Uint32Array(256);

    for (let i = 0, p = 0; p < w * h; i += 4, p++) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      gray[p] = (r * 0.299 + g * 0.587 + b * 0.114) | 0;
      const dr = r - baseR, dg = g - baseG, db = b - baseB;
      const d = Math.min(255, Math.round(Math.sqrt(dr * dr * 0.3 + dg * dg * 0.59 + db * db * 0.11) * 1.8));
      distMap[p] = d;
      hist[d]++;
    }

    // Try both color-distance thresholding and bright-card thresholding
    const thrDist = Math.max(25, otsuThreshold(hist, w * h));
    const masks = [];

    const m1 = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) if (distMap[p] >= thrDist) m1[p] = 1;
    masks.push(morphErode(morphDilate(m1, w, h), w, h));

    const lHist = new Uint32Array(256);
    for (let p = 0; p < w * h; p++) lHist[gray[p]]++;
    const thrL = Math.max(115, otsuThreshold(lHist, w * h));
    const m2 = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) if (gray[p] >= thrL) m2[p] = 1;
    masks.push(morphErode(morphDilate(m2, w, h), w, h));

    let bestScore = -1;
    let bestQuad = null;
    const totalPx = w * h;
    const stack = new Int32Array(totalPx);

    for (const mask of masks) {
      const visited = new Uint8Array(totalPx);
      for (let y = 2; y < h - 2; y++) {
        for (let x = 2; x < w - 2; x++) {
          const start = y * w + x;
          if (!mask[start] || visited[start]) continue;

          let sp = 0;
          stack[sp++] = start;
          visited[start] = 1;
          let count = 0;
          const bPts = [];
          let touches = false;

          while (sp > 0) {
            const cur = stack[--sp];
            const cy = (cur / w) | 0;
            const cx = cur - cy * w;
            count++;
            if (cx <= 2 || cx >= w - 3 || cy <= 2 || cy >= h - 3) touches = true;

            let edge = false;
            const nbs = [cur - 1, cur + 1, cur - w, cur + w];
            for (let k = 0; k < 4; k++) {
              const np = nbs[k];
              if (!mask[np]) edge = true;
              else if (!visited[np]) {
                visited[np] = 1;
                stack[sp++] = np;
              }
            }
            if (edge) bPts.push({ x: cx, y: cy });
          }

          const areaRatio = count / totalPx;
          if (areaRatio < 0.025 || areaRatio > 0.65 || touches || bPts.length < 20) continue;

          const hull = convexHull(bPts);
          const rect = minAreaRect(hull);
          if (!rect || rect.area < 10) continue;

          const rectangularity = Math.min(1, count / rect.area);
          if (rectangularity < 0.80) continue;

          const aspect = Math.max(rect.width, rect.height) / Math.max(1, Math.min(rect.width, rect.height));
          const aspectErr = Math.abs(aspect - expectedAspect) / expectedAspect;
          if (aspectErr > 0.32) continue;

          // Score strongly prefers exact aspect ratio & crisp rectangular shape
          const score = rectangularity * 1.4 - aspectErr * 2.2 + Math.min(areaRatio, 0.25) * 0.8;
          if (score > bestScore) {
            bestScore = score;
            // Refine 4 corners directly from hull by projecting along the rect diagonals
            const refined = refineQuadCornersFromHull(hull, rect);
            bestQuad = orderQuad(refined.map((p) => ({ x: p.x / ds, y: p.y / ds })));
          }
        }
      }
    }

    if (bestQuad && bestScore > 0.65) {
      return {
        quad: bestQuad,
        confidence: Math.min(0.99, Math.max(0.4, bestScore / 1.4)),
        autoDetected: true
      };
    }

    return { quad: fallback, confidence: 0, autoDetected: false };
  }

  function refineQuadCornersFromHull(hull, rect) {
    // Match each corner of the minAreaRect to the nearest point on the convex hull
    return rect.corners.map((rc) => {
      let best = hull[0];
      let minD = Infinity;
      for (const hp of hull) {
        const d = (hp.x - rc.x) * (hp.x - rc.x) + (hp.y - rc.y) * (hp.y - rc.y);
        if (d < minD) {
          minD = d;
          best = hp;
        }
      }
      return best;
    });
  }

  /**
   * Generates a realistic slightly-angled demo photo with exact perspective homography
   * so users can test auto-calibration and precision immediately without a camera.
   */
  function generateDemoScene() {
    const W = 1280;
    const H = 960;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Warm wood-grain desk texture
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#5a4332');
    bgGrad.addColorStop(0.5, '#6b503b');
    bgGrad.addColorStop(1, '#4c382a');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle wood lines
    ctx.strokeStyle = 'rgba(30, 18, 10, 0.14)';
    ctx.lineWidth = 2;
    for (let y = 0; y < H; y += 22) {
      ctx.beginPath();
      ctx.moveTo(0, y + Math.sin(y * 0.08) * 6);
      ctx.bezierCurveTo(W * 0.33, y + Math.cos(y * 0.05) * 14, W * 0.66, y - 10, W, y + 6);
      ctx.stroke();
    }

    // Define an orthographic world plane in mm: 320 x 240 mm
    // Apply a realistic slight camera tilt (~12-15 deg perspective skew)
    const worldDst = [
      { x: 0, y: 0 },
      { x: 320, y: 0 },
      { x: 320, y: 240 },
      { x: 0, y: 240 }
    ];
    const screenQuad = [
      { x: 105, y: 90 },
      { x: 1175, y: 120 },
      { x: 1245, y: 895 },
      { x: 42, y: 865 }
    ];
    const H_mmToScreen = computeHomography(worldDst, screenQuad);

    const drawPolyMm = (ptsMm, fill, stroke, lineW = 2) => {
      ctx.beginPath();
      ptsMm.forEach((p, i) => {
        const s = applyHomography(H_mmToScreen, p.x, p.y);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineW;
        ctx.stroke();
      }
    };

    const rectPts = (x, y, w, h, angleDeg = 0) => {
      const cx = x + w * 0.5;
      const cy = y + h * 0.5;
      const a = (angleDeg * Math.PI) / 180;
      const cos = Math.cos(a), sin = Math.sin(a);
      const local = [
        { x: -w * 0.5, y: -h * 0.5 },
        { x: w * 0.5, y: -h * 0.5 },
        { x: w * 0.5, y: h * 0.5 },
        { x: -w * 0.5, y: h * 0.5 }
      ];
      return local.map((p) => ({
        x: cx + p.x * cos - p.y * sin,
        y: cy + p.x * sin + p.y * cos
      }));
    };

    // 1. Reference Card: e-KTP / ATM (exact 85.60 x 53.98 mm)
    const refMm = { x: 26, y: 34, w: 85.60, h: 53.98 };
    const refPtsMm = rectPts(refMm.x, refMm.y, refMm.w, refMm.h, 0);
    // Card subtle shadow
    drawPolyMm(rectPts(refMm.x + 2, refMm.y + 2, refMm.w, refMm.h, 0), 'rgba(0,0,0,0.32)', null);
    drawPolyMm(refPtsMm, '#dbeafe', '#1e40af', 2);
    // Card stripe & chip artwork
    drawPolyMm(rectPts(refMm.x, refMm.y + 9, refMm.w, 8, 0), '#1d4ed8', null);
    drawPolyMm(rectPts(refMm.x + 10, refMm.y + 23, 14, 11, 0), '#eab308', '#a16207', 1.5);
    drawPolyMm(rectPts(refMm.x + 30, refMm.y + 25, 44, 4, 0), '#93c5fd', null);
    drawPolyMm(rectPts(refMm.x + 30, refMm.y + 33, 30, 4, 0), '#93c5fd', null);

    // 2. Target Object #1: Smartphone Case (exact 146.7 x 71.5 mm, slightly rotated)
    const phonePts = rectPts(142, 42, 146.7, 71.5, 14);
    drawPolyMm(rectPts(144, 45, 146.7, 71.5, 14), 'rgba(0,0,0,0.36)', null);
    drawPolyMm(phonePts, '#0f172a', '#334155', 2);
    drawPolyMm(rectPts(148, 47, 134.7, 61.5, 14), '#1e293b', '#475569', 1.5);

    // 3. Target Object #2: Square Sticky Note (exact 50.0 x 50.0 mm)
    const notePts = rectPts(42, 132, 50.0, 50.0, -8);
    drawPolyMm(rectPts(44, 134, 50.0, 50.0, -8), 'rgba(0,0,0,0.28)', null);
    drawPolyMm(notePts, '#fef08a', '#eab308', 1.5);

    // 4. Target Object #3: Coin (exact 27.0 mm diameter)
    const coinCx = 195, coinCy = 175, coinR = 13.5;
    const coinPts = [];
    const shadowCoinPts = [];
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      coinPts.push({ x: coinCx + Math.cos(a) * coinR, y: coinCy + Math.sin(a) * coinR });
      shadowCoinPts.push({ x: coinCx + 1.5 + Math.cos(a) * coinR, y: coinCy + 1.5 + Math.sin(a) * coinR });
    }
    drawPolyMm(shadowCoinPts, 'rgba(0,0,0,0.32)', null);
    drawPolyMm(coinPts, '#f59e0b', '#b45309', 2);

    const trueRefQuad = refPtsMm.map((p) => applyHomography(H_mmToScreen, p.x, p.y));

    return {
      canvas,
      trueRefQuad,
      groundTruth: [
        { name: 'Smartphone', lengthMm: 146.7, widthMm: 71.5 },
        { name: 'Sticky Note', lengthMm: 50.0, widthMm: 50.0 },
        { name: 'Koin', diameterMm: 27.0 }
      ]
    };
  }

  global.UkurCV = {
    computeHomography,
    invertHomography,
    applyHomography,
    orderQuad,
    resolveRefOrientation,
    estimatePerspectiveTilt,
    isConvexQuad,
    buildRectifiedPlane,
    convexHull,
    minAreaRect,
    autoDetectObjects,
    autoDetectReferenceQuad,
    generateDemoScene,
    dist
  };
})(typeof window !== 'undefined' ? window : globalThis);
