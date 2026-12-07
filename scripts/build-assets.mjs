#!/usr/bin/env node
/**
 * StoryTeller Dual Adaptive Visual Asset Generator (`scripts/build-assets.mjs`)
 *
 * Pure zero-dependency Node.js generator (node:fs, node:path, node:url, node:zlib) producing
 * deterministic SVG, RGBA PNG, and multi-resolution Windows ICO assets for both alter-egos
 * (`nate` — Narrative Nate / Nathan, `nora` — Narrative Nora / Nora) across both themes:
 *   - Editorial Campaign Light (default)
 *   - Launch Night Dark
 * Harmonized with the Crew Universe Didot `C✦` / `Crew✦` house typography system.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const CANVAS = 1024;

// ---------------------------------------------------------------------------
// 1. Dual Adaptive Palettes (Editorial Campaign Light & Launch Night Dark)
// ---------------------------------------------------------------------------

export const PALETTES = {
  nateLight: {
    id: 'nate-light',
    theme: 'light',
    alterEgo: 'nate',
    displayName: 'NARRATIVE NATE',
    pairSubtitle: 'NARRATIVE NATE · GROWTH SQUAD',
    bg0: '#FAF7F2',
    bg1: '#EFE8DC',
    cardBg: '#FAF7F2',
    cardBorder: '#D8CEC0',
    ink: '#181512',
    inkMuted: '#574E45',
    accent: '#B45309',
    accentSoft: '#FDE68A',
    star: '#C2410C',
    capBg: '#181512',
    capFg: '#FAF7F2',
    sealGround: '#FAF7F2',
    sealSurface: '#EFE8DC',
    sealPrimary: '#B45309',
    sealSecondary: '#0F766E',
    sealRibbon: '#9A3412', // WCAG AAA 7.31:1 with #FFFFFF
    sealRimOutline: [24, 21, 18, 64],
    iconBg0: [250, 247, 242],
    iconBg1: [236, 227, 212],
    iconRim: [24, 21, 18],
    iconRimAlpha: 0.16,
    iconInk: [24, 21, 18],
    iconAccent: [180, 83, 9],
    iconStar: [194, 65, 12],
    glowAlpha: 0.34,
  },
  nateDark: {
    id: 'nate-dark',
    theme: 'dark',
    alterEgo: 'nate',
    displayName: 'NARRATIVE NATE',
    pairSubtitle: 'NARRATIVE NATE · LAUNCH NIGHT',
    bg0: '#171412',
    bg1: '#0B0908',
    cardBg: '#14110F',
    cardBorder: '#342D27',
    ink: '#FAF7F2',
    inkMuted: '#BEB4A8',
    accent: '#F59E0B',
    accentSoft: '#451A03',
    star: '#EF4444',
    capBg: '#F59E0B',
    capFg: '#14110F',
    sealGround: '#14110F',
    sealSurface: '#211B17',
    sealPrimary: '#F59E0B',
    sealSecondary: '#14B8A6',
    sealRibbon: '#B45309', // WCAG AA 5.02:1 with #FFFFFF
    sealRimOutline: [250, 247, 242, 56],
    iconBg0: [26, 22, 19],
    iconBg1: [9, 8, 7],
    iconRim: [250, 247, 242],
    iconRimAlpha: 0.18,
    iconInk: [250, 247, 242],
    iconAccent: [245, 158, 11],
    iconStar: [239, 68, 68],
    glowAlpha: 0.48,
  },
  noraLight: {
    id: 'nora-light',
    theme: 'light',
    alterEgo: 'nora',
    displayName: 'NARRATIVE NORA',
    pairSubtitle: 'NARRATIVE NORA · GROWTH SQUAD',
    bg0: '#FAF8F5',
    bg1: '#E9EEF6',
    cardBg: '#FAF8F5',
    cardBorder: '#CBD5E1',
    ink: '#151822',
    inkMuted: '#475569',
    accent: '#1D4ED8',
    accentSoft: '#DBEAFE',
    star: '#B91C1C',
    capBg: '#151822',
    capFg: '#FAF8F5',
    sealGround: '#FAF8F5',
    sealSurface: '#E9EEF6',
    sealPrimary: '#1D4ED8',
    sealSecondary: '#B91C1C',
    sealRibbon: '#B91C1C', // WCAG AA 6.47:1 with #FFFFFF
    sealRimOutline: [21, 24, 34, 64],
    iconBg0: [250, 248, 245],
    iconBg1: [228, 236, 248],
    iconRim: [21, 24, 34],
    iconRimAlpha: 0.16,
    iconInk: [21, 24, 34],
    iconAccent: [29, 78, 216],
    iconStar: [185, 28, 28],
    glowAlpha: 0.32,
  },
  noraDark: {
    id: 'nora-dark',
    theme: 'dark',
    alterEgo: 'nora',
    displayName: 'NARRATIVE NORA',
    pairSubtitle: 'NARRATIVE NORA · LAUNCH NIGHT',
    bg0: '#121520',
    bg1: '#080A10',
    cardBg: '#11141E',
    cardBorder: '#2A3248',
    ink: '#F8FAFC',
    inkMuted: '#94A3B8',
    accent: '#60A5FA',
    accentSoft: '#172554',
    star: '#F43F5E',
    capBg: '#60A5FA',
    capFg: '#0B1020',
    sealGround: '#11141E',
    sealSurface: '#1B2133',
    sealPrimary: '#60A5FA',
    sealSecondary: '#F43F5E',
    sealRibbon: '#BE123C', // WCAG AA 6.29:1 with #FFFFFF
    sealRimOutline: [248, 250, 252, 56],
    iconBg0: [20, 24, 38],
    iconBg1: [8, 10, 16],
    iconRim: [248, 250, 252],
    iconRimAlpha: 0.18,
    iconInk: [248, 250, 252],
    iconAccent: [96, 165, 250],
    iconStar: [244, 63, 94],
    glowAlpha: 0.48,
  },
};

// ---------------------------------------------------------------------------
// 2. Canonical Didot C✦ + StoryTeller Editorial Geometry (1024x1024 Artboard)
// ---------------------------------------------------------------------------

function evalCubic(p0, p1, p2, p3, t) {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return [
    mt2 * mt * p0[0] + 3 * mt2 * t * p1[0] + 3 * mt * t2 * p2[0] + t2 * t * p3[0],
    mt2 * mt * p0[1] + 3 * mt2 * t * p1[1] + 3 * mt * t2 * p2[1] + t2 * t * p3[1],
  ];
}

function sampleCubicSegments(segments, stepsPerSeg = 20) {
  const pts = [];
  for (let s = 0; s < segments.length; s++) {
    const [p0, p1, p2, p3] = segments[s];
    const start = s === 0 ? 0 : 1;
    for (let i = start; i <= stepsPerSeg; i++) {
      pts.push(evalCubic(p0, p1, p2, p3, i / stepsPerSeg));
    }
  }
  return pts;
}

/**
 * Canonical 4-point Polaris North Star (`✦`) harmonized with Crew house brand.
 */
function buildNorthStarPolygon(cx, cy, boxSize) {
  const scale = boxSize / 24;
  const tx = cx - 12 * scale;
  const ty = cy - 12 * scale;
  const pt = (x, y) => [tx + x * scale, ty + y * scale];

  const segments = [
    [pt(12, 1), pt(13.5, 8.5), pt(15.5, 10.5), pt(21.5, 12)],
    [pt(21.5, 12), pt(15.5, 13.5), pt(13.5, 15.5), pt(12, 23)],
    [pt(12, 23), pt(10.5, 15.5), pt(8.5, 13.5), pt(2.5, 12)],
    [pt(2.5, 12), pt(8.5, 10.5), pt(10.5, 8.5), pt(12, 1)],
  ];
  return sampleCubicSegments(segments, 18);
}

/**
 * High-contrast Didot capital "C" closed polygon (Crew house spine).
 */
function buildDidotCPolygon(opticalSmall = false) {
  const cxOut = 486;
  const cyOut = 512;
  const rxOut = 276;
  const ryOut = 304;

  const cxIn = opticalSmall ? 544 : 532;
  const cyIn = 512;
  const rxIn = opticalSmall ? 182 : 198;
  const ryIn = opticalSmall ? 246 : 270;

  const pts = [];
  const serifRightX = 710;
  const serifLeftX = opticalSmall ? 680 : 692;
  const serifTopY = 216;
  const serifBottomY = opticalSmall ? 404 : 392;

  const startOuter = (-52 * Math.PI) / 180;
  const endOuter = (-304 * Math.PI) / 180;
  const outerSteps = 140;

  pts.push([serifRightX, serifBottomY]);
  pts.push([serifRightX, serifTopY]);
  pts.push([serifLeftX, serifTopY]);

  const pOuterStart = [
    cxOut + rxOut * Math.cos(startOuter),
    cyOut + ryOut * Math.sin(startOuter),
  ];
  const joinTop = sampleCubicSegments(
    [[[serifLeftX, serifTopY], [686, 248], [672, 262], pOuterStart]],
    12
  );
  for (let i = 1; i < joinTop.length; i++) pts.push(joinTop[i]);

  for (let i = 1; i <= outerSteps; i++) {
    const a = startOuter + (endOuter - startOuter) * (i / outerSteps);
    pts.push([cxOut + rxOut * Math.cos(a), cyOut + ryOut * Math.sin(a)]);
  }

  const endInner = (-300 * Math.PI) / 180;
  const startInner = (-44 * Math.PI) / 180;
  const pOuterEnd = pts[pts.length - 1];
  const pInnerStart = [
    cxIn + rxIn * Math.cos(endInner),
    cyIn + ryIn * Math.sin(endInner),
  ];
  const lowerTerm = sampleCubicSegments(
    [[pOuterEnd, [pOuterEnd[0] + 6, pOuterEnd[1] - 10], [pInnerStart[0] + 5, pInnerStart[1] + 5], pInnerStart]],
    8
  );
  for (let i = 1; i < lowerTerm.length; i++) pts.push(lowerTerm[i]);

  const innerSteps = 128;
  for (let i = 1; i <= innerSteps; i++) {
    const a = endInner + (startInner - endInner) * (i / innerSteps);
    pts.push([cxIn + rxIn * Math.cos(a), cyIn + ryIn * Math.sin(a)]);
  }

  const pInnerEnd = pts[pts.length - 1];
  const serifFillet = sampleCubicSegments(
    [[pInnerEnd, [688, 346], [702, 370], [serifRightX, serifBottomY]]],
    12
  );
  for (let i = 1; i < serifFillet.length; i++) pts.push(serifFillet[i]);

  return pts;
}

/**
 * StoryTeller Editorial Wedge / Fountain Nib accent nestled inside the Didot C counter.
 * Nate uses an ascending editorial wedge; Nora uses a balanced twin-facet narrative prism.
 */
function buildEditorialWedgePolygon(alterEgo = 'nate') {
  if (alterEgo === 'nora') {
    // Crisp editorial compass-nib diamond tilted toward the North Star
    return [
      [538, 384],
      [624, 512],
      [538, 640],
      [452, 512],
    ];
  }
  // Ascending editorial wedge / fountain-quill nib pointing to the Polaris star
  return [
    [454, 578],
    [618, 410],
    [632, 536],
    [522, 622],
  ];
}

function polygonToSvgPath(pts) {
  if (pts.length === 0) return '';
  const parts = [`M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`];
  for (let i = 1; i < pts.length; i++) {
    parts.push(`L${pts[i][0].toFixed(1)} ${pts[i][1].toFixed(1)}`);
  }
  parts.push('Z');
  return parts.join(' ');
}

// ---------------------------------------------------------------------------
// 3. Anti-Aliased Scanline Rasterizer (4x4 Supersampling + Squircle)
// ---------------------------------------------------------------------------

function squircleMetric(x, y, halfSize, exponent = 4.6) {
  const dx = Math.abs(x - CANVAS / 2) / halfSize;
  const dy = Math.abs(y - CANVAS / 2) / halfSize;
  return Math.pow(dx, exponent) + Math.pow(dy, exponent);
}

function computePolygonCoverage(poly, size) {
  const cov = new Float32Array(size * size);
  const scale = CANVAS / size;
  const sub = 4;
  const invSub2 = 1 / (sub * sub);
  const n = poly.length;

  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < n; i++) {
    const py = poly[i][1];
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }
  const rowStart = Math.max(0, Math.floor(minY / scale) - 1);
  const rowEnd = Math.min(size - 1, Math.ceil(maxY / scale) + 1);

  const xs = [];
  for (let py = rowStart; py <= rowEnd; py++) {
    const rowOffset = py * size;
    for (let sy = 0; sy < sub; sy++) {
      const y = (py + (sy + 0.5) / sub) * scale;
      xs.length = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const y0 = poly[j][1];
        const y1 = poly[i][1];
        if ((y0 <= y && y1 > y) || (y1 <= y && y0 > y)) {
          const t = (y - y0) / (y1 - y0);
          xs.push(poly[j][0] + t * (poly[i][0] - poly[j][0]));
        }
      }
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);

      for (let k = 0; k + 1 < xs.length; k += 2) {
        const xStartPx = xs[k] / scale;
        const xEndPx = xs[k + 1] / scale;
        const ix0 = Math.max(0, Math.floor(xStartPx));
        const ix1 = Math.min(size - 1, Math.floor(xEndPx));
        for (let px = ix0; px <= ix1; px++) {
          const left = Math.max(px, xStartPx);
          const right = Math.min(px + 1, xEndPx);
          if (right > left) {
            cov[rowOffset + px] += (right - left) * (1 / sub);
          }
        }
      }
    }
    for (let px = 0; px < size; px++) {
      const idx = rowOffset + px;
      if (cov[idx] > 1) cov[idx] = 1;
      if (cov[idx] < invSub2 * 0.01) cov[idx] = 0;
    }
  }
  return cov;
}

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

function renderStorytellerIconRgba(size, palette, cPoly, wedgePoly, starPoly, starCenter, enableGlow = true) {
  const rgba = new Uint8Array(size * size * 4);
  const cCov = computePolygonCoverage(cPoly, size);
  const wedgeCov = computePolygonCoverage(wedgePoly, size);
  const starCov = computePolygonCoverage(starPoly, size);

  const halfSquircle = 466;
  const innerRimHalf = 454;
  const scale = CANVAS / size;
  const aaWidth = Math.max(0.016, (2.2 * scale) / halfSquircle);

  const [bg0R, bg0G, bg0B] = palette.iconBg0;
  const [bg1R, bg1G, bg1B] = palette.iconBg1;
  const [rimR, rimG, rimB] = palette.iconRim;
  const [inkR, inkG, inkB] = palette.iconInk;
  const [accR, accG, accB] = palette.iconAccent;
  const [stR, stG, stB] = palette.iconStar;

  for (let py = 0; py < size; py++) {
    const cy = (py + 0.5) * scale;
    const rowOff = py * size;
    for (let px = 0; px < size; px++) {
      const cx = (px + 0.5) * scale;
      const idx = rowOff + px;

      const m = squircleMetric(cx, cy, halfSquircle);
      const sqAlpha = Math.max(0, Math.min(1, (1 + aaWidth - m) / (2 * aaWidth)));
      if (sqAlpha <= 0) continue;

      const gradT = Math.max(0, Math.min(1, (cx * 0.4226 + cy * 0.9063 - 140) / 1080));
      let r = bg0R * (1 - gradT) + bg1R * gradT;
      let g = bg0G * (1 - gradT) + bg1G * gradT;
      let b = bg0B * (1 - gradT) + bg1B * gradT;

      // Subtle inner editorial frame rim
      const mInner = squircleMetric(cx, cy, innerRimHalf);
      if (mInner >= 1 - aaWidth && m <= 1 + aaWidth) {
        const rimAlpha = palette.iconRimAlpha * Math.min(1, (mInner - (1 - aaWidth)) / (aaWidth * 1.4));
        if (rimAlpha > 0) {
          r = r * (1 - rimAlpha) + rimR * rimAlpha;
          g = g * (1 - rimAlpha) + rimG * rimAlpha;
          b = b * (1 - rimAlpha) + rimB * rimAlpha;
        }
      }

      // Soft Polaris North Star radial aura
      if (enableGlow) {
        const sdx = cx - starCenter[0];
        const sdy = cy - starCenter[1];
        const sDist = Math.sqrt(sdx * sdx + sdy * sdy);
        if (sDist < 178) {
          const glowT = 1 - sDist / 178;
          const glowA = glowT * glowT * glowT * palette.glowAlpha;
          r = r * (1 - glowA) + stR * glowA;
          g = g * (1 - glowA) + stG * glowA;
          b = b * (1 - glowA) + stB * glowA;
        }
      }

      // Editorial wedge / prism accent inside counter
      const wa = wedgeCov[idx];
      if (wa > 0) {
        const wBlend = wa * 0.92;
        r = r * (1 - wBlend) + accR * wBlend;
        g = g * (1 - wBlend) + accG * wBlend;
        b = b * (1 - wBlend) + accB * wBlend;
      }

      // Didot C architectural spine
      const ca = cCov[idx];
      if (ca > 0) {
        r = r * (1 - ca) + inkR * ca;
        g = g * (1 - ca) + inkG * ca;
        b = b * (1 - ca) + inkB * ca;
      }

      // Polaris 4-point North Star ✦
      const sa = starCov[idx];
      if (sa > 0) {
        r = r * (1 - sa) + stR * sa;
        g = g * (1 - sa) + stG * sa;
        b = b * (1 - sa) + stB * sa;
      }

      const out = idx * 4;
      rgba[out] = clampByte(r);
      rgba[out + 1] = clampByte(g);
      rgba[out + 2] = clampByte(b);
      rgba[out + 3] = clampByte(sqAlpha * 255);
    }
  }
  return rgba;
}

function downsampleRgba(src, srcSize, dstSize) {
  if (srcSize === dstSize) return src;
  const dst = new Uint8Array(dstSize * dstSize * 4);
  const ratio = srcSize / dstSize;

  for (let dy = 0; dy < dstSize; dy++) {
    const sy0 = dy * ratio;
    const sy1 = (dy + 1) * ratio;
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(srcSize, Math.ceil(sy1));
    for (let dx = 0; dx < dstSize; dx++) {
      const sx0 = dx * ratio;
      const sx1 = (dx + 1) * ratio;
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(srcSize, Math.ceil(sx1));

      let rSum = 0;
      let gSum = 0;
      let bSum = 0;
      let aSum = 0;
      let wSum = 0;

      for (let sy = iy0; sy < iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        for (let sx = ix0; sx < ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          const w = wx * wy;
          const off = (sy * srcSize + sx) * 4;
          const a = src[off + 3] / 255;
          rSum += src[off] * a * w;
          gSum += src[off + 1] * a * w;
          bSum += src[off + 2] * a * w;
          aSum += a * w;
          wSum += w;
        }
      }

      const out = (dy * dstSize + dx) * 4;
      const finalA = wSum > 0 ? aSum / wSum : 0;
      if (aSum > 1e-6) {
        dst[out] = clampByte(rSum / aSum);
        dst[out + 1] = clampByte(gSum / aSum);
        dst[out + 2] = clampByte(bSum / aSum);
      }
      dst[out + 3] = clampByte(finalA * 255);
    }
  }
  return dst;
}

// ---------------------------------------------------------------------------
// 4. Standards-Compliant Binary Encoders (RGBA PNG + Multi-Size Windows ICO)
// ---------------------------------------------------------------------------

const CRC32_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[n] = c >>> 0;
  }
  return tbl;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const dstRow = y * (stride + 1);
    const srcRow = y * stride;
    raw[dstRow] = 1; // Sub filter
    for (let x = 0; x < stride; x++) {
      const left = x >= 4 ? rgba[srcRow + x - 4] : 0;
      raw[dstRow + 1 + x] = (rgba[srcRow + x] - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIcoDib(size, rgba) {
  const headerSize = 40;
  const xorSize = size * size * 4;
  const andRowStride = Math.ceil(size / 32) * 4;
  const andSize = andRowStride * size;
  const buf = Buffer.alloc(headerSize + xorSize + andSize);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(size, 4);
  buf.writeInt32LE(size * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(xorSize + andSize, 20);

  let pos = headerSize;
  for (let y = size - 1; y >= 0; y--) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      buf[pos++] = rgba[src + 2];
      buf[pos++] = rgba[src + 1];
      buf[pos++] = rgba[src];
      buf[pos++] = rgba[src + 3];
    }
  }

  const andBase = headerSize + xorSize;
  for (let y = size - 1; y >= 0; y--) {
    const maskRow = andBase + (size - 1 - y) * andRowStride;
    for (let x = 0; x < size; x++) {
      const alpha = rgba[(y * size + x) * 4 + 3];
      if (alpha < 128) {
        buf[maskRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }
  return buf;
}

function encodeIco(frames) {
  const count = frames.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(count, 4);

  const dirEntries = [];
  const payloads = [];
  let offset = 6 + count * 16;

  for (const frame of frames) {
    const payload = frame.size >= 256 ? frame.png : encodeIcoDib(frame.size, frame.rgba);
    const entry = Buffer.alloc(16);
    entry[0] = frame.size >= 256 ? 0 : frame.size;
    entry[1] = frame.size >= 256 ? 0 : frame.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(payload.length, 8);
    entry.writeUInt32LE(offset, 12);

    dirEntries.push(entry);
    payloads.push(payload);
    offset += payload.length;
  }

  return Buffer.concat([header, ...dirEntries, ...payloads]);
}

// ---------------------------------------------------------------------------
// 4B. Pure-Node PNG Decoder & 512x512 Serrated Tax-Stamp Seal Renderer
// ---------------------------------------------------------------------------

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function hexToRgba(color, alphaOverride = null) {
  if (Array.isArray(color)) {
    const a = alphaOverride !== null ? clampByte(alphaOverride * 255) : (color[3] ?? 255);
    return [color[0], color[1], color[2], a];
  }
  const clean = String(color).replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = alphaOverride !== null ? clampByte(alphaOverride * 255) : 255;
  return [r, g, b, a];
}

export function decodePng(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) throw new Error('Invalid PNG signature');
  }
  let pos = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idats = [];

  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (bitDepth !== 8) {
    throw new Error(`Unsupported PNG bit depth: ${bitDepth}`);
  }
  const channels = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 0 ? 1 : 0;
  if (!channels) {
    throw new Error(`Unsupported PNG color type: ${colorType}`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * channels;
  const unpacked = new Uint8Array(width * height * channels);

  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const rowIn = y * (stride + 1) + 1;
    const rowOut = y * stride;
    for (let i = 0; i < stride; i++) {
      const x = raw[rowIn + i];
      const a = i >= channels ? unpacked[rowOut + i - channels] : 0;
      const b = y > 0 ? unpacked[rowOut - stride + i] : 0;
      const c = y > 0 && i >= channels ? unpacked[rowOut - stride + i - channels] : 0;
      let val = x;
      if (filter === 1) val = (x + a) & 0xff;
      else if (filter === 2) val = (x + b) & 0xff;
      else if (filter === 3) val = (x + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        val = (x + pr) & 0xff;
      }
      unpacked[rowOut + i] = val;
    }
  }

  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < width * height; i++) {
    const o = i * 4;
    if (channels === 4) {
      rgba[o] = unpacked[j++];
      rgba[o + 1] = unpacked[j++];
      rgba[o + 2] = unpacked[j++];
      rgba[o + 3] = unpacked[j++];
    } else if (channels === 3) {
      rgba[o] = unpacked[j++];
      rgba[o + 1] = unpacked[j++];
      rgba[o + 2] = unpacked[j++];
      rgba[o + 3] = 255;
    } else if (channels === 2) {
      const v = unpacked[j++];
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = unpacked[j++];
    } else {
      const v = unpacked[j++];
      rgba[o] = v;
      rgba[o + 1] = v;
      rgba[o + 2] = v;
      rgba[o + 3] = 255;
    }
  }
  return { width, height, data: rgba };
}

function lanczos3(x) {
  if (x === 0) return 1;
  const ax = Math.abs(x);
  if (ax >= 3) return 0;
  const px = Math.PI * ax;
  return (Math.sin(px) / px) * (Math.sin(px / 3) / (px / 3));
}

function lanczosDownsampleRgba(src, srcW, srcH, dstW, dstH) {
  const tmp = new Float32Array(dstW * srcH * 4);
  const scaleX = srcW / dstW;
  const supportX = 3 * Math.max(1, scaleX);

  // Horizontal pass (premultiplied alpha)
  const hWeights = new Array(dstW);
  for (let dx = 0; dx < dstW; dx++) {
    const center = (dx + 0.5) * scaleX - 0.5;
    const x0 = Math.max(0, Math.floor(center - supportX));
    const x1 = Math.min(srcW - 1, Math.ceil(center + supportX));
    const ws = [];
    let sum = 0;
    for (let sx = x0; sx <= x1; sx++) {
      const w = lanczos3((sx - center) / Math.max(1, scaleX));
      ws.push(w);
      sum += w;
    }
    const inv = sum !== 0 ? 1 / sum : 1;
    for (let k = 0; k < ws.length; k++) ws[k] *= inv;
    hWeights[dx] = { x0, x1, ws };
  }

  for (let y = 0; y < srcH; y++) {
    const srcRow = y * srcW * 4;
    const tmpRow = y * dstW * 4;
    for (let dx = 0; dx < dstW; dx++) {
      const { x0, x1, ws } = hWeights[dx];
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sx = x0, k = 0; sx <= x1; sx++, k++) {
        const w = ws[k];
        const o = srcRow + sx * 4;
        const sa = src[o + 3] / 255;
        r += src[o] * sa * w;
        g += src[o + 1] * sa * w;
        b += src[o + 2] * sa * w;
        a += sa * w;
      }
      const to = tmpRow + dx * 4;
      tmp[to] = r;
      tmp[to + 1] = g;
      tmp[to + 2] = b;
      tmp[to + 3] = a;
    }
  }

  // Vertical pass
  const dst = new Uint8Array(dstW * dstH * 4);
  const scaleY = srcH / dstH;
  const supportY = 3 * Math.max(1, scaleY);
  const vWeights = new Array(dstH);
  for (let dy = 0; dy < dstH; dy++) {
    const center = (dy + 0.5) * scaleY - 0.5;
    const y0 = Math.max(0, Math.floor(center - supportY));
    const y1 = Math.min(srcH - 1, Math.ceil(center + supportY));
    const ws = [];
    let sum = 0;
    for (let sy = y0; sy <= y1; sy++) {
      const w = lanczos3((sy - center) / Math.max(1, scaleY));
      ws.push(w);
      sum += w;
    }
    const inv = sum !== 0 ? 1 / sum : 1;
    for (let k = 0; k < ws.length; k++) ws[k] *= inv;
    vWeights[dy] = { y0, y1, ws };
  }

  for (let dy = 0; dy < dstH; dy++) {
    const { y0, y1, ws } = vWeights[dy];
    const dstRow = dy * dstW * 4;
    for (let dx = 0; dx < dstW; dx++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = y0, k = 0; sy <= y1; sy++, k++) {
        const w = ws[k];
        const to = (sy * dstW + dx) * 4;
        r += tmp[to] * w;
        g += tmp[to + 1] * w;
        b += tmp[to + 2] * w;
        a += tmp[to + 3] * w;
      }
      const out = dstRow + dx * 4;
      const ca = clamp(a, 0, 1);
      if (ca > 1e-4) {
        dst[out] = clampByte(r / ca);
        dst[out + 1] = clampByte(g / ca);
        dst[out + 2] = clampByte(b / ca);
        dst[out + 3] = clampByte(ca * 255);
      } else {
        dst[out] = 0;
        dst[out + 1] = 0;
        dst[out + 2] = 0;
        dst[out + 3] = 0;
      }
    }
  }
  return dst;
}

// Crisp geometric uppercase monospace stroke glyphs normalized to [0..1] x [0..1]
const SEAL_MONO_GLYPHS = {
  A: [[0.08, 1, 0.5, 0], [0.5, 0, 0.92, 1], [0.22, 0.68, 0.78, 0.68]],
  B: [[0.14, 0, 0.14, 1], [0.14, 0, 0.68, 0], [0.68, 0, 0.86, 0.14], [0.86, 0.14, 0.86, 0.34], [0.86, 0.34, 0.68, 0.48], [0.14, 0.48, 0.72, 0.48], [0.72, 0.48, 0.9, 0.62], [0.9, 0.62, 0.9, 0.86], [0.9, 0.86, 0.72, 1], [0.14, 1, 0.72, 1]],
  C: [[0.88, 0.18, 0.7, 0], [0.7, 0, 0.32, 0], [0.32, 0, 0.14, 0.2], [0.14, 0.2, 0.14, 0.8], [0.14, 0.8, 0.32, 1], [0.32, 1, 0.7, 1], [0.7, 1, 0.88, 0.82]],
  D: [[0.14, 0, 0.14, 1], [0.14, 0, 0.58, 0], [0.58, 0, 0.88, 0.24], [0.88, 0.24, 0.88, 0.76], [0.88, 0.76, 0.58, 1], [0.14, 1, 0.58, 1]],
  E: [[0.16, 0, 0.16, 1], [0.16, 0, 0.88, 0], [0.16, 0.49, 0.76, 0.49], [0.16, 1, 0.88, 1]],
  F: [[0.16, 0, 0.16, 1], [0.16, 0, 0.88, 0], [0.16, 0.5, 0.74, 0.5]],
  G: [[0.88, 0.18, 0.68, 0], [0.68, 0, 0.32, 0], [0.32, 0, 0.14, 0.2], [0.14, 0.2, 0.14, 0.8], [0.14, 0.8, 0.32, 1], [0.32, 1, 0.72, 1], [0.72, 1, 0.88, 0.82], [0.88, 0.82, 0.88, 0.52], [0.54, 0.52, 0.88, 0.52]],
  H: [[0.14, 0, 0.14, 1], [0.86, 0, 0.86, 1], [0.14, 0.5, 0.86, 0.5]],
  I: [[0.22, 0, 0.78, 0], [0.5, 0, 0.5, 1], [0.22, 1, 0.78, 1]],
  J: [[0.78, 0, 0.78, 0.78], [0.78, 0.78, 0.58, 1], [0.58, 1, 0.28, 1], [0.28, 1, 0.14, 0.82]],
  K: [[0.14, 0, 0.14, 1], [0.86, 0, 0.18, 0.52], [0.36, 0.38, 0.88, 1]],
  L: [[0.16, 0, 0.16, 1], [0.16, 1, 0.88, 1]],
  M: [[0.1, 1, 0.1, 0], [0.1, 0, 0.5, 0.62], [0.5, 0.62, 0.9, 0], [0.9, 0, 0.9, 1]],
  N: [[0.14, 1, 0.14, 0], [0.14, 0, 0.86, 1], [0.86, 1, 0.86, 0]],
  O: [[0.32, 0, 0.68, 0], [0.68, 0, 0.88, 0.2], [0.88, 0.2, 0.88, 0.8], [0.88, 0.8, 0.68, 1], [0.68, 1, 0.32, 1], [0.32, 1, 0.12, 0.8], [0.12, 0.8, 0.12, 0.2], [0.12, 0.2, 0.32, 0]],
  P: [[0.16, 0, 0.16, 1], [0.16, 0, 0.68, 0], [0.68, 0, 0.88, 0.16], [0.88, 0.16, 0.88, 0.38], [0.88, 0.38, 0.68, 0.54], [0.16, 0.54, 0.68, 0.54]],
  Q: [[0.32, 0, 0.68, 0], [0.68, 0, 0.88, 0.2], [0.88, 0.2, 0.88, 0.78], [0.88, 0.78, 0.68, 0.98], [0.68, 0.98, 0.32, 0.98], [0.32, 0.98, 0.12, 0.78], [0.12, 0.78, 0.12, 0.2], [0.12, 0.2, 0.32, 0], [0.58, 0.72, 0.92, 1.04]],
  R: [[0.16, 0, 0.16, 1], [0.16, 0, 0.68, 0], [0.68, 0, 0.86, 0.16], [0.86, 0.16, 0.86, 0.36], [0.86, 0.36, 0.68, 0.52], [0.16, 0.52, 0.68, 0.52], [0.56, 0.52, 0.88, 1]],
  S: [[0.86, 0.16, 0.68, 0], [0.68, 0, 0.32, 0], [0.32, 0, 0.14, 0.16], [0.14, 0.16, 0.14, 0.34], [0.14, 0.34, 0.32, 0.48], [0.32, 0.48, 0.68, 0.52], [0.68, 0.52, 0.88, 0.66], [0.88, 0.66, 0.88, 0.84], [0.88, 0.84, 0.68, 1], [0.68, 1, 0.3, 1], [0.3, 1, 0.12, 0.84]],
  T: [[0.08, 0, 0.92, 0], [0.5, 0, 0.5, 1]],
  U: [[0.14, 0, 0.14, 0.78], [0.14, 0.78, 0.34, 1], [0.34, 1, 0.66, 1], [0.66, 1, 0.86, 0.78], [0.86, 0.78, 0.86, 0]],
  V: [[0.08, 0, 0.5, 1], [0.5, 1, 0.92, 0]],
  W: [[0.06, 0, 0.26, 1], [0.26, 1, 0.5, 0.34], [0.5, 0.34, 0.74, 1], [0.74, 1, 0.94, 0]],
  X: [[0.12, 0, 0.88, 1], [0.88, 0, 0.12, 1]],
  Y: [[0.1, 0, 0.5, 0.5], [0.9, 0, 0.5, 0.5], [0.5, 0.5, 0.5, 1]],
  Z: [[0.12, 0, 0.88, 0], [0.88, 0, 0.12, 1], [0.12, 1, 0.88, 1]],
  0: [[0.32, 0, 0.68, 0], [0.68, 0, 0.88, 0.2], [0.88, 0.2, 0.88, 0.8], [0.88, 0.8, 0.68, 1], [0.68, 1, 0.32, 1], [0.32, 1, 0.12, 0.8], [0.12, 0.8, 0.12, 0.2], [0.12, 0.2, 0.32, 0], [0.22, 0.8, 0.78, 0.2]],
  1: [[0.24, 0.2, 0.5, 0], [0.5, 0, 0.5, 1], [0.22, 1, 0.82, 1]],
  2: [[0.14, 0.2, 0.32, 0], [0.32, 0, 0.7, 0], [0.7, 0, 0.86, 0.18], [0.86, 0.18, 0.86, 0.38], [0.86, 0.38, 0.14, 1], [0.14, 1, 0.88, 1]],
  3: [[0.14, 0.14, 0.32, 0], [0.32, 0, 0.7, 0], [0.7, 0, 0.86, 0.16], [0.86, 0.16, 0.86, 0.36], [0.86, 0.36, 0.66, 0.48], [0.4, 0.48, 0.66, 0.48], [0.66, 0.48, 0.88, 0.62], [0.88, 0.62, 0.88, 0.84], [0.88, 0.84, 0.68, 1], [0.68, 1, 0.3, 1], [0.3, 1, 0.12, 0.86]],
  4: [[0.72, 1, 0.72, 0], [0.72, 0, 0.12, 0.66], [0.12, 0.66, 0.9, 0.66]],
  5: [[0.84, 0, 0.16, 0], [0.16, 0, 0.16, 0.46], [0.16, 0.46, 0.68, 0.46], [0.68, 0.46, 0.86, 0.62], [0.86, 0.62, 0.86, 0.84], [0.86, 0.84, 0.68, 1], [0.68, 1, 0.28, 1], [0.28, 1, 0.12, 0.86]],
  '-': [[0.16, 0.5, 0.84, 0.5]],
  '/': [[0.2, 1, 0.8, 0]],
};

class SealCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  blend(x, y, rgba, cov = 1) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return;
    const sa = (rgba[3] / 255) * cov;
    if (sa <= 0.001) return;
    const idx = (y * this.width + x) * 4;
    if (sa >= 0.999) {
      this.data[idx] = rgba[0];
      this.data[idx + 1] = rgba[1];
      this.data[idx + 2] = rgba[2];
      this.data[idx + 3] = 255;
      return;
    }
    const da = this.data[idx + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    this.data[idx] = Math.round((rgba[0] * sa + this.data[idx] * da * (1 - sa)) / outA);
    this.data[idx + 1] = Math.round((rgba[1] * sa + this.data[idx + 1] * da * (1 - sa)) / outA);
    this.data[idx + 2] = Math.round((rgba[2] * sa + this.data[idx + 2] * da * (1 - sa)) / outA);
    this.data[idx + 3] = Math.round(outA * 255);
  }

  fillCircle(cx, cy, r, color) {
    const col = hexToRgba(color);
    const x0 = Math.max(0, Math.floor(cx - r - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r + 2));
    const y0 = Math.max(0, Math.floor(cy - r - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r + 2));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const d = Math.hypot(dx, dy) - r;
        if (d < 0.75) {
          this.blend(px, py, col, clamp(0.5 - d, 0, 1));
        }
      }
    }
  }

  strokeCircle(cx, cy, r, strokeWidth, color) {
    const col = hexToRgba(color);
    const half = strokeWidth / 2;
    const x0 = Math.max(0, Math.floor(cx - r - half - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + r + half + 2));
    const y0 = Math.max(0, Math.floor(cy - r - half - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + r + half + 2));
    for (let py = y0; py <= y1; py++) {
      const dy = py + 0.5 - cy;
      for (let px = x0; px <= x1; px++) {
        const dx = px + 0.5 - cx;
        const d = Math.abs(Math.hypot(dx, dy) - r) - half;
        if (d < 0.75) {
          this.blend(px, py, col, clamp(0.5 - d, 0, 1));
        }
      }
    }
  }

  fillRoundedRect(x, y, w, h, r, color) {
    const col = hexToRgba(color);
    const rad = Math.min(r, w / 2, h / 2);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const bx = w / 2 - rad;
    const by = h / 2 - rad;
    const x0 = Math.max(0, Math.floor(x - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(x + w + 2));
    const y0 = Math.max(0, Math.floor(y - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(y + h + 2));
    for (let py = y0; py <= y1; py++) {
      const qy = Math.abs(py + 0.5 - cy) - by;
      for (let px = x0; px <= x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - bx;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
        if (d < 0.75) {
          this.blend(px, py, col, clamp(0.5 - d, 0, 1));
        }
      }
    }
  }

  strokeRoundedRect(x, y, w, h, r, strokeWidth, color) {
    const col = hexToRgba(color);
    const rad = Math.min(r, w / 2, h / 2);
    const cx = x + w / 2;
    const cy = y + h / 2;
    const bx = w / 2 - rad;
    const by = h / 2 - rad;
    const half = strokeWidth / 2;
    const pad = Math.ceil(half + 2);
    const x0 = Math.max(0, Math.floor(x - pad));
    const x1 = Math.min(this.width - 1, Math.ceil(x + w + pad));
    const y0 = Math.max(0, Math.floor(y - pad));
    const y1 = Math.min(this.height - 1, Math.ceil(y + h + pad));
    for (let py = y0; py <= y1; py++) {
      const qy = Math.abs(py + 0.5 - cy) - by;
      for (let px = x0; px <= x1; px++) {
        const qx = Math.abs(px + 0.5 - cx) - bx;
        const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rad;
        const edge = Math.abs(d) - half;
        if (edge < 0.75) {
          this.blend(px, py, col, clamp(0.5 - edge, 0, 1));
        }
      }
    }
  }

  fillLine(x1, y1, x2, y2, thickness, color) {
    const col = hexToRgba(color);
    const half = thickness / 2;
    const pad = Math.ceil(half + 2);
    const minX = Math.max(0, Math.floor(Math.min(x1, x2) - pad));
    const maxX = Math.min(this.width - 1, Math.ceil(Math.max(x1, x2) + pad));
    const minY = Math.max(0, Math.floor(Math.min(y1, y2) - pad));
    const maxY = Math.min(this.height - 1, Math.ceil(Math.max(y1, y2) + pad));
    const vx = x2 - x1;
    const vy = y2 - y1;
    const len2 = vx * vx + vy * vy || 1;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const wx = px + 0.5 - x1;
        const wy = py + 0.5 - y1;
        const t = clamp((wx * vx + wy * vy) / len2, 0, 1);
        const dx = wx - vx * t;
        const dy = wy - vy * t;
        const d = Math.hypot(dx, dy) - half;
        if (d < 0.75) {
          this.blend(px, py, col, clamp(0.5 - d, 0, 1));
        }
      }
    }
  }

  fillPolygon(points, color) {
    const col = hexToRgba(color);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [px, py] of points) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const x0 = Math.max(0, Math.floor(minX - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(maxX + 2));
    const y0 = Math.max(0, Math.floor(minY - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(maxY + 2));
    const n = points.length;

    for (let py = y0; py <= y1; py++) {
      const y = py + 0.5;
      for (let px = x0; px <= x1; px++) {
        const x = px + 0.5;
        let inside = false;
        let minDist2 = Infinity;
        for (let i = 0, j = n - 1; i < n; j = i++) {
          const xi = points[i][0];
          const yi = points[i][1];
          const xj = points[j][0];
          const yj = points[j][1];
          if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) {
            inside = !inside;
          }
          const dx = xj - xi;
          const dy = yj - yi;
          const l2 = dx * dx + dy * dy || 1;
          const t = clamp(((x - xi) * dx + (y - yi) * dy) / l2, 0, 1);
          const ex = x - (xi + t * dx);
          const ey = y - (yi + t * dy);
          const d2 = ex * ex + ey * ey;
          if (d2 < minDist2) minDist2 = d2;
        }
        const dist = Math.sqrt(minDist2);
        const signed = inside ? -dist : dist;
        if (signed < 0.75) {
          this.blend(px, py, col, clamp(0.5 - signed, 0, 1));
        }
      }
    }
  }

  // O(1)-per-pixel exact SDF for symmetric N-tooth serrated tax-stamp rosette
  fillRosette(cx, cy, rOuter, notches, toothDepth, color) {
    const col = hexToRgba(color);
    const rInner = rOuter - toothDepth;
    const total = notches * 2;
    const step = (2 * Math.PI) / total;
    const verts = new Array(total);
    for (let i = 0; i < total; i++) {
      const ang = -Math.PI / 2 + i * step;
      const r = i % 2 === 0 ? rOuter : rInner;
      verts[i] = [cx + Math.cos(ang) * r, cy + Math.sin(ang) * r];
    }

    const x0 = Math.max(0, Math.floor(cx - rOuter - 2));
    const x1 = Math.min(this.width - 1, Math.ceil(cx + rOuter + 2));
    const y0 = Math.max(0, Math.floor(cy - rOuter - 2));
    const y1 = Math.min(this.height - 1, Math.ceil(cy + rOuter + 2));
    const rInnerSafe2 = (rInner - 2) * (rInner - 2);
    const rOuterSafe2 = (rOuter + 2) * (rOuter + 2);

    for (let py = y0; py <= y1; py++) {
      const y = py + 0.5;
      const dy = y - cy;
      const dy2 = dy * dy;
      for (let px = x0; px <= x1; px++) {
        const x = px + 0.5;
        const dx = x - cx;
        const dist2 = dx * dx + dy2;
        if (dist2 <= rInnerSafe2) {
          this.blend(px, py, col, 1);
          continue;
        }
        if (dist2 >= rOuterSafe2) continue;

        let relAng = Math.atan2(dy, dx) + Math.PI / 2;
        if (relAng < 0) relAng += 2 * Math.PI;
        const sector = Math.floor(relAng / step) % total;

        // Check nearest sector edge and its 2 neighbors for exact signed distance
        let minDist2 = Infinity;
        let inside = false;
        const pA = verts[sector];
        const pB = verts[(sector + 1) % total];
        // Cross product determines side of the convex/star sector edge relative to center
        const cross = (pB[0] - pA[0]) * (y - pA[1]) - (pB[1] - pA[1]) * (x - pA[0]);
        inside = cross >= 0;

        for (let off = -1; off <= 1; off++) {
          const i0 = (sector + off + total) % total;
          const i1 = (i0 + 1) % total;
          const x1e = verts[i0][0];
          const y1e = verts[i0][1];
          const ex = verts[i1][0] - x1e;
          const ey = verts[i1][1] - y1e;
          const l2 = ex * ex + ey * ey || 1;
          const t = clamp(((x - x1e) * ex + (y - y1e) * ey) / l2, 0, 1);
          const rx = x - (x1e + t * ex);
          const ry = y - (y1e + t * ey);
          const d2 = rx * rx + ry * ry;
          if (d2 < minDist2) minDist2 = d2;
        }

        const signed = inside ? -Math.sqrt(minDist2) : Math.sqrt(minDist2);
        if (signed < 0.75) {
          this.blend(px, py, col, clamp(0.5 - signed, 0, 1));
        }
      }
    }
  }

  fillStar4(cx, cy, rOuter, rInner, color) {
    const pts = [];
    for (let i = 0; i < 8; i++) {
      const ang = -Math.PI / 2 + i * (Math.PI / 4);
      const r = i % 2 === 0 ? rOuter : rInner;
      pts.push([cx + Math.cos(ang) * r, cy + Math.sin(ang) * r]);
    }
    this.fillPolygon(pts, color);
  }

  blitClippedCircle(srcImg, dstX, dstY, dstW, dstH, clipCx, clipCy, clipR) {
    const xStart = Math.max(0, Math.floor(Math.max(dstX, clipCx - clipR - 2)));
    const xEnd = Math.min(this.width - 1, Math.ceil(Math.min(dstX + dstW, clipCx + clipR + 2)) - 1);
    const yStart = Math.max(0, Math.floor(Math.max(dstY, clipCy - clipR - 2)));
    const yEnd = Math.min(this.height - 1, Math.ceil(Math.min(dstY + dstH, clipCy + clipR + 2)) - 1);
    const scaleX = srcImg.width / dstW;
    const scaleY = srcImg.height / dstH;

    for (let py = yStart; py <= yEnd; py++) {
      const syA = (py - dstY) * scaleY;
      const syB = (py + 1 - dstY) * scaleY;
      const iy0 = Math.max(0, Math.floor(syA));
      const iy1 = Math.min(srcImg.height - 1, Math.ceil(syB) - 1);
      const cdy = py + 0.5 - clipCy;

      for (let px = xStart; px <= xEnd; px++) {
        const cd = Math.hypot(px + 0.5 - clipCx, cdy) - clipR;
        if (cd >= 0.75) continue;
        const clipCov = clamp(0.5 - cd, 0, 1);

        const sxA = (px - dstX) * scaleX;
        const sxB = (px + 1 - dstX) * scaleX;
        const ix0 = Math.max(0, Math.floor(sxA));
        const ix1 = Math.min(srcImg.width - 1, Math.ceil(sxB) - 1);

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumA = 0;
        let totalW = 0;

        for (let iy = iy0; iy <= iy1; iy++) {
          const wy = Math.min(iy + 1, syB) - Math.max(iy, syA);
          if (wy <= 0) continue;
          const rowBase = iy * srcImg.width;
          for (let ix = ix0; ix <= ix1; ix++) {
            const wx = Math.min(ix + 1, sxB) - Math.max(ix, sxA);
            if (wx <= 0) continue;
            const w = wx * wy;
            const si = (rowBase + ix) * 4;
            const a = srcImg.data[si + 3] / 255;
            sumR += srcImg.data[si] * a * w;
            sumG += srcImg.data[si + 1] * a * w;
            sumB += srcImg.data[si + 2] * a * w;
            sumA += a * w;
            totalW += w;
          }
        }

        if (totalW <= 0 || sumA <= 1e-4) continue;
        const avgA = clamp(sumA / totalW, 0, 1);
        const r = clampByte(sumR / sumA);
        const g = clampByte(sumG / sumA);
        const b = clampByte(sumB / sumA);
        this.blend(px, py, [r, g, b, clampByte(avgA * 255)], clipCov);
      }
    }
  }

  measureMonoText(text, fontSize, opts = {}) {
    const str = String(text).toUpperCase();
    const charW = fontSize * (opts.aspect ?? 0.6);
    const tracking = fontSize * (opts.letterSpacing ?? 0.16);
    const advanceOf = (ch) => {
      if (ch === ' ') return charW * 0.55;
      if (ch === '·') return charW * 0.48;
      if (ch === 'I' || ch === '1') return charW * 0.65;
      return charW;
    };
    let totalW = 0;
    for (let i = 0; i < str.length; i++) {
      totalW += advanceOf(str[i]);
      if (i < str.length - 1) totalW += tracking;
    }
    return { totalW, charW, tracking, advanceOf, str };
  }

  drawMonoText(text, x, y, fontSize, strokeWidth, color, opts = {}) {
    const { totalW, tracking, advanceOf, str } = this.measureMonoText(text, fontSize, opts);
    let cursorX = x;
    if (opts.align === 'center') cursorX = x - totalW / 2;
    else if (opts.align === 'right') cursorX = x - totalW;

    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      const adv = advanceOf(ch);
      if (ch === '·') {
        this.fillCircle(cursorX + adv * 0.5, y + fontSize * 0.5, Math.max(1.8, strokeWidth * 0.72), color);
      } else {
        const segs = SEAL_MONO_GLYPHS[ch];
        if (segs) {
          for (const [x1, y1, x2, y2] of segs) {
            this.fillLine(
              cursorX + x1 * adv,
              y + y1 * fontSize,
              cursorX + x2 * adv,
              y + y2 * fontSize,
              strokeWidth,
              color
            );
          }
        }
      }
      cursorX += adv + tracking;
    }
    return totalW;
  }
}

const STICKER_CACHE = new Map();

function loadStickerPortrait(alterEgo, rootDir = ROOT) {
  const filename = `${alterEgo === 'nora' ? 'nora' : 'nate'}-sticker.png`;
  const candidates = [
    path.join(rootDir, 'assets', filename),
    path.join(ROOT, 'assets', filename),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      if (STICKER_CACHE.has(candidate)) return STICKER_CACHE.get(candidate);
      const decoded = decodePng(fs.readFileSync(candidate));
      STICKER_CACHE.set(candidate, decoded);
      return decoded;
    }
  }
  return null;
}

/**
 * Renders the canonical 512x512 serrated tax-stamp verification seal PNG
 * (2x supersampled 1024x1024 -> Lanczos-3 downsample to 512x512, transparent outer canvas).
 */
export function renderSealPng(palette, options = {}) {
  const S = 2; // 2x supersampling -> 1024x1024 -> Lanczos-3 to 512x512
  const W = 512 * S;
  const H = 512 * S;
  const cx = 256 * S;
  const cy = 256 * S;

  const ground = palette.sealGround || palette.bg0;
  const surface = palette.sealSurface || palette.bg1;
  const ink = palette.ink;
  const primary = palette.sealPrimary || palette.accent;
  const secondary = palette.sealSecondary || palette.star;
  const ribbonFill = palette.sealRibbon || palette.accent;
  const rimOutline = palette.sealRimOutline || (palette.theme === 'dark' ? [250, 247, 242, 56] : [24, 21, 18, 64]);

  const c = new SealCanvas(W, H);

  // 1. Outer 36-tooth serrated tax-stamp rosette (rOuter=238, rInner=222, toothDepth=16)
  c.fillRosette(cx, cy, 238 * S, 36, 16 * S, primary);

  // 2. Verification ring band
  c.fillCircle(cx, cy, 210 * S, ground);
  c.strokeCircle(cx, cy, 203 * S, 5 * S, secondary);
  c.strokeCircle(cx, cy, 182 * S, 2.5 * S, primary);

  // 3. 6 perimeter 4-point stars at r=192.5 along open left/right arcs (2, 3, 4, 8, 9, 10 o'clock)
  for (const i of [0, 1, 5, 6, 7, 11]) {
    const ang = (i * 2 * Math.PI) / 12;
    const sx = cx + Math.cos(ang) * (192.5 * S);
    const sy = cy + Math.sin(ang) * (192.5 * S);
    const starCol = i === 0 || i === 6 ? secondary : primary;
    c.fillStar4(sx, sy, 8.0 * S, 2.8 * S, starCol);
  }

  // 4. Centerpiece circular portrait medallion (r=156 surface fill + clipped sticker portrait)
  c.fillCircle(cx, cy, 156 * S, surface);

  const sticker = loadStickerPortrait(palette.alterEgo, options.rootDir || ROOT);
  if (sticker) {
    const charSize = 294 * S;
    const px = cx - charSize / 2;
    const py = cy - charSize / 2 + 6 * S;
    c.blitClippedCircle(sticker, px, py, charSize, charSize, cx, cy, 150 * S);
  }

  // Crisp 4.5px primary-accent outer rim + subtle 1.5px inner hairline
  c.strokeCircle(cx, cy, 156 * S, 4.5 * S, primary);
  c.strokeCircle(cx, cy, 149 * S, 1.5 * S, rimOutline);

  // 5. Top Identity Pill: x=103..409 (w=306, h=40, rx=20), y=54..94
  const topW = 306 * S;
  const topH = 40 * S;
  const topX = cx - topW / 2;
  const topY = 54 * S;
  c.fillRoundedRect(topX, topY, topW, topH, 20 * S, ground);
  c.strokeRoundedRect(topX, topY, topW, topH, 20 * S, 3 * S, primary);

  const topLabel = options.topLabel || `STORYTELLER · ${palette.displayName}`;
  const topFontSize = 11.4 * S;
  c.drawMonoText(topLabel, cx, topY + (topH - topFontSize) / 2, topFontSize, 2.1 * S, ink, {
    align: 'center',
    aspect: 0.6,
    letterSpacing: 0.14,
  });

  // 6. Bottom Verification Ribbon Pill: x=100..412 (w=312, h=44, rx=22), y=406..450
  const botW = 312 * S;
  const botH = 44 * S;
  const botX = cx - botW / 2;
  const botY = 406 * S;
  c.fillRoundedRect(botX, botY, botW, botH, 22 * S, ribbonFill);
  c.strokeRoundedRect(botX, botY, botW, botH, 22 * S, 3.5 * S, ground);

  const botLabel = options.verdictLabel || '3-GATE VERIFIED';
  const botFontSize = 14.5 * S;
  const measured = c.measureMonoText(botLabel, botFontSize, { aspect: 0.62, letterSpacing: 0.17 });
  const checkW = 14 * S;
  const starW = 14.4 * S;
  const gap = 12 * S;
  const groupW = checkW + gap + measured.totalW + gap + starW;
  const startX = cx - groupW / 2;
  const midY = botY + botH / 2;

  // Geometric vector checkmark (left)
  const ckX = startX;
  const ckStroke = 2.8 * S;
  c.fillLine(ckX, midY + 0.8 * S, ckX + 4.8 * S, midY + 5.6 * S, ckStroke, '#FFFFFF');
  c.fillLine(ckX + 4.8 * S, midY + 5.6 * S, ckX + 13.4 * S, midY - 5.6 * S, ckStroke, '#FFFFFF');

  // Centered verification label
  const textX = startX + checkW + gap;
  c.drawMonoText(botLabel, textX, midY - botFontSize / 2, botFontSize, 2.4 * S, '#FFFFFF', {
    align: 'left',
    aspect: 0.62,
    letterSpacing: 0.17,
  });

  // Geometric vector 4-point star (right)
  const starCx = textX + measured.totalW + gap + starW / 2;
  c.fillStar4(starCx, midY, 7.2 * S, 2.5 * S, '#FFFFFF');

  const downsampled = lanczosDownsampleRgba(c.data, W, H, 512, 512);
  return encodePng(512, 512, downsampled);
}

// ---------------------------------------------------------------------------
// 5. Crisp Vector SVG Builders (Logo, Gates Badge, Verification Seal)
//    Note: Every SVG starts directly with `<svg` (zero XML prolog drift).
// ---------------------------------------------------------------------------

const NORTH_STAR_24 =
  'M12 1 C13.5 8.5 15.5 10.5 21.5 12 C15.5 13.5 13.5 15.5 12 23 C10.5 15.5 8.5 13.5 2.5 12 C8.5 10.5 10.5 8.5 12 1 Z';

export const SANS_FONT_STACK =
  "Inter, 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

const VALID_ENTITY_RE = /^&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/;
const XML_NAME_RE = /^[A-Za-z_][A-Za-z0-9._:-]*/;
const XML_ILLEGAL_CTRL_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F]/;

export function escapeXml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function assertValidXmlEntities(text, label, context) {
  let idx = text.indexOf('&');
  while (idx !== -1) {
    const slice = text.slice(idx);
    if (!VALID_ENTITY_RE.test(slice)) {
      const sample = slice.slice(0, 24).replace(/\s+/g, ' ');
      throw new Error(`Invalid XML in ${label}: unescaped "&" in ${context} near "${sample}"`);
    }
    idx = text.indexOf('&', idx + 1);
  }
}

export function assertValidSvgXml(svg, label = 'svg') {
  if (typeof svg !== 'string' || svg.trim().length === 0) {
    throw new Error(`Invalid XML in ${label}: SVG content must be a non-empty string`);
  }
  if (XML_ILLEGAL_CTRL_RE.test(svg)) {
    throw new Error(`Invalid XML in ${label}: contains illegal XML control characters`);
  }

  const len = svg.length;
  const stack = [];
  let i = 0;
  let rootCount = 0;
  let rootTag = null;

  while (i < len) {
    if (svg[i] !== '<') {
      const nextLt = svg.indexOf('<', i);
      const end = nextLt === -1 ? len : nextLt;
      const text = svg.slice(i, end);
      if (text.includes(']]>')) {
        throw new Error(`Invalid XML in ${label}: unexpected "]]>" in character data`);
      }
      assertValidXmlEntities(text, label, 'text content');
      if (stack.length === 0 && text.trim().length > 0) {
        throw new Error(`Invalid XML in ${label}: unexpected text outside root element`);
      }
      i = end;
      continue;
    }

    if (svg.startsWith('<!--', i)) {
      const closeIdx = svg.indexOf('-->', i + 4);
      if (closeIdx === -1) {
        throw new Error(`Invalid XML in ${label}: unclosed XML comment`);
      }
      const body = svg.slice(i + 4, closeIdx);
      if (body.includes('--') || body.endsWith('-')) {
        throw new Error(`Invalid XML in ${label}: illegal "--" inside XML comment`);
      }
      i = closeIdx + 3;
      continue;
    }

    if (svg.startsWith('<![CDATA[', i)) {
      if (stack.length === 0) {
        throw new Error(`Invalid XML in ${label}: CDATA section outside root element`);
      }
      const closeIdx = svg.indexOf(']]>', i + 9);
      if (closeIdx === -1) {
        throw new Error(`Invalid XML in ${label}: unclosed CDATA section`);
      }
      i = closeIdx + 3;
      continue;
    }

    if (svg.startsWith('<?', i)) {
      const closeIdx = svg.indexOf('?>', i + 2);
      if (closeIdx === -1) {
        throw new Error(`Invalid XML in ${label}: unclosed processing instruction`);
      }
      i = closeIdx + 2;
      continue;
    }

    if (svg.startsWith('<!', i)) {
      throw new Error(`Invalid XML in ${label}: unsupported XML declaration near "${svg.slice(i, i + 24)}"`);
    }

    if (svg.startsWith('</', i)) {
      i += 2;
      const nameMatch = XML_NAME_RE.exec(svg.slice(i));
      if (!nameMatch) {
        throw new Error(`Invalid XML in ${label}: malformed closing tag near "${svg.slice(i - 2, i + 20)}"`);
      }
      const tagName = nameMatch[0];
      i += tagName.length;
      while (i < len && /\s/.test(svg[i])) i++;
      if (svg[i] !== '>') {
        throw new Error(`Invalid XML in ${label}: expected ">" closing </${tagName}>`);
      }
      i += 1;
      if (stack.length === 0) {
        throw new Error(`Invalid XML in ${label}: unexpected closing tag </${tagName}> with no matching open tag`);
      }
      const expected = stack.pop();
      if (expected !== tagName) {
        throw new Error(`Invalid XML in ${label}: mismatched closing tag </${tagName}> (expected </${expected}>)`);
      }
      continue;
    }

    i += 1;
    const nameMatch = XML_NAME_RE.exec(svg.slice(i));
    if (!nameMatch) {
      throw new Error(`Invalid XML in ${label}: malformed opening tag or unescaped "<" near "${svg.slice(i - 1, i + 20)}"`);
    }
    const tagName = nameMatch[0];
    i += tagName.length;

    if (stack.length === 0) {
      rootCount += 1;
      if (rootCount > 1) {
        throw new Error(`Invalid XML in ${label}: multiple root elements (unexpected <${tagName}>)`);
      }
      rootTag = tagName;
    }

    const seenAttrs = new Set();
    let selfClosing = false;
    let tagClosed = false;
    while (i < len) {
      const wsStart = i;
      while (i < len && /\s/.test(svg[i])) i++;
      const hadWhitespace = i > wsStart;

      if (i >= len) {
        throw new Error(`Invalid XML in ${label}: unclosed tag <${tagName}>`);
      }
      if (svg.startsWith('/>', i)) {
        selfClosing = true;
        tagClosed = true;
        i += 2;
        break;
      }
      if (svg[i] === '>') {
        tagClosed = true;
        i += 1;
        break;
      }
      if (!hadWhitespace) {
        throw new Error(`Invalid XML in ${label}: missing whitespace before attribute in <${tagName}>`);
      }

      const attrMatch = XML_NAME_RE.exec(svg.slice(i));
      if (!attrMatch) {
        throw new Error(`Invalid XML in ${label}: malformed attribute name in <${tagName}> near "${svg.slice(i, i + 20)}"`);
      }
      const attrName = attrMatch[0];
      if (seenAttrs.has(attrName)) {
        throw new Error(`Invalid XML in ${label}: duplicate attribute "${attrName}" on <${tagName}>`);
      }
      seenAttrs.add(attrName);
      i += attrName.length;

      while (i < len && /\s/.test(svg[i])) i++;
      if (svg[i] !== '=') {
        throw new Error(`Invalid XML in ${label}: expected "=" after attribute "${attrName}" on <${tagName}>`);
      }
      i += 1;
      while (i < len && /\s/.test(svg[i])) i++;

      const quote = svg[i];
      if (quote !== '"' && quote !== "'") {
        throw new Error(`Invalid XML in ${label}: unquoted attribute value for "${attrName}" on <${tagName}>`);
      }
      i += 1;
      const valStart = i;
      while (i < len && svg[i] !== quote) {
        if (svg[i] === '<') {
          throw new Error(`Invalid XML in ${label}: unescaped "<" inside attribute "${attrName}" on <${tagName}>`);
        }
        i += 1;
      }
      if (i >= len) {
        throw new Error(`Invalid XML in ${label}: unterminated attribute "${attrName}" on <${tagName}>`);
      }
      const attrVal = svg.slice(valStart, i);
      assertValidXmlEntities(attrVal, label, `attribute "${attrName}" on <${tagName}>`);
      i += 1;
    }

    if (!tagClosed) {
      throw new Error(`Invalid XML in ${label}: unclosed tag <${tagName}>`);
    }
    if (!selfClosing) {
      stack.push(tagName);
    }
  }

  if (stack.length > 0) {
    throw new Error(`Invalid XML in ${label}: unclosed tag(s): ${stack.join(', ')}`);
  }
  if (rootCount !== 1) {
    throw new Error(`Invalid XML in ${label}: missing root <svg> element`);
  }
  if (rootTag !== 'svg') {
    throw new Error(`Invalid XML in ${label}: root element must be <svg>, found <${rootTag}>`);
  }
  return true;
}

export function buildLogoSvg(palette, cPathD, wedgePathD, starPathD, subtitleOverride) {
  const subtitle = escapeXml(subtitleOverride || palette.pairSubtitle);
  const displayName = escapeXml(palette.displayName);
  const theme = escapeXml(palette.theme);
  const gradId = escapeXml(`st-bg-${palette.id}`);
  const bg0 = escapeXml(palette.bg0);
  const bg1 = escapeXml(palette.bg1);
  const cardBg = escapeXml(palette.cardBg);
  const cardBorder = escapeXml(palette.cardBorder);
  const accent = escapeXml(palette.accent);
  const ink = escapeXml(palette.ink);
  const inkMuted = escapeXml(palette.inkMuted);
  const star = escapeXml(palette.star);
  const safeWedge = escapeXml(wedgePathD);
  const safeC = escapeXml(cPathD);
  const safeStar = escapeXml(starPathD);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 520 132" width="520" height="132" role="img" aria-label="StoryTeller — ${subtitle}">
  <title>StoryTeller (${displayName} · ${theme})</title>
  <defs>
    <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${bg0}" />
      <stop offset="100%" stop-color="${bg1}" />
    </linearGradient>
  </defs>
  <rect x="2" y="2" width="516" height="128" rx="18" fill="url(#${gradId})" stroke="${cardBorder}" stroke-width="2" />
  <rect x="20" y="20" width="92" height="92" rx="22" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.5" />
  <g transform="translate(20, 20) scale(0.0898)">
    <path d="${safeWedge}" fill="${accent}" opacity="0.92" />
    <path d="${safeC}" fill="${ink}" />
    <path d="${safeStar}" fill="${star}" />
  </g>
  <text x="132" y="64" fill="${ink}" font-family="'Didot', 'Bodoni MT', 'Playfair Display', Georgia, 'Times New Roman', serif" font-size="44" font-weight="700" letter-spacing="-0.6">StoryTeller</text>
  <g transform="translate(362, 34) scale(1.1)">
    <path d="${NORTH_STAR_24}" fill="${star}" />
  </g>
  <line x1="132" y1="78" x2="492" y2="78" stroke="${accent}" stroke-width="1.5" stroke-opacity="0.7" />
  <text x="132" y="100" fill="${inkMuted}" font-family="${SANS_FONT_STACK}" font-size="11.5" font-weight="600" letter-spacing="1.6">${subtitle}</text>
  <text x="492" y="100" text-anchor="end" fill="${accent}" font-family="'Didot', Georgia, serif" font-size="12" font-weight="700" letter-spacing="0.8">Crew✦</text>
</svg>
`;
}

export function buildBadgeSvg(palette, labelOverride) {
  const capLabel = escapeXml(
    labelOverride || (palette.alterEgo === 'nora' ? 'STORYTELLER · NORA' : 'STORYTELLER · NATE')
  );
  const theme = escapeXml(palette.theme);
  const cardBg = escapeXml(palette.cardBg);
  const cardBorder = escapeXml(palette.cardBorder);
  const capBg = escapeXml(palette.capBg);
  const capFg = escapeXml(palette.capFg);
  const star = escapeXml(palette.star);
  const ink = escapeXml(palette.ink);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 44" width="600" height="44" role="img" aria-label="${capLabel} — DIFFERENTIATED · PROOF-BACKED · ATTRIBUTION-WIRED">
  <title>${capLabel} · Gates Badge (${theme})</title>
  <rect x="1" y="1" width="598" height="42" rx="8" fill="${cardBg}" stroke="${cardBorder}" stroke-width="1.5" />
  <path d="M9 1 H196 V43 H9 Q1 43 1 35 V9 Q1 1 9 1 Z" fill="${capBg}" />
  <g transform="translate(13, 12) scale(0.82)">
    <path d="${NORTH_STAR_24}" fill="${star}" />
  </g>
  <text x="38" y="26" fill="${capFg}" font-family="${SANS_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.1">${capLabel}</text>
  <text x="398" y="26" text-anchor="middle" fill="${ink}" font-family="${SANS_FONT_STACK}" font-size="11" font-weight="700" letter-spacing="1.0">DIFFERENTIATED · PROOF-BACKED · ATTRIBUTION-WIRED</text>
</svg>
`;
}

export function buildSealSvg(palette, pngBufferOrLegacy, personaTagOverride) {
  // Support both (palette, pngBuffer, personaTagOverride) and legacy 5-arg signature
  let pngBuffer = Buffer.isBuffer(pngBufferOrLegacy) ? pngBufferOrLegacy : null;
  let tagOverride = personaTagOverride;
  if (!pngBuffer && arguments.length >= 5) {
    tagOverride = arguments[4];
  }
  if (!pngBuffer) {
    pngBuffer = renderSealPng(palette);
  }
  const personaTag = escapeXml(tagOverride || palette.displayName);
  const theme = escapeXml(palette.theme);
  const dataUri = `data:image/png;base64,${pngBuffer.toString('base64')}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512" role="img" aria-label="StoryTeller Verification Seal — ${personaTag} (${theme})">
  <title>StoryTeller Verification Seal (${personaTag} · ${theme})</title>
  <image href="${dataUri}" x="0" y="0" width="512" height="512" />
</svg>
`;
}

// ---------------------------------------------------------------------------
// 6. Safe Output Guard & Main Build Entrypoint
// ---------------------------------------------------------------------------

function lstatNoFollow(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

export function assertSafeTarget(filePath, rootDir = null) {
  const resolved = path.resolve(filePath);
  const segs = resolved.split(path.sep).map((s) => s.toLowerCase());
  if (segs.includes('.ai-audit') || segs.includes('.git') || segs.includes('.crew.json')) {
    throw new Error(`Refused to write visual asset to protected path: ${filePath}`);
  }

  const dirsToCheck = [];
  if (rootDir) {
    const resolvedRoot = path.resolve(rootDir);
    const rel = path.relative(resolvedRoot, resolved);
    if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Refused to write visual asset outside root directory: ${filePath}`);
    }
    const parts = rel.split(path.sep).filter(Boolean);
    let cur = resolvedRoot;
    for (const part of parts) {
      cur = path.join(cur, part);
      dirsToCheck.push(cur);
    }
  } else {
    const rawSegs = resolved.split(path.sep);
    const assetsIdx = rawSegs.findIndex((s) => s.toLowerCase() === 'assets');
    if (assetsIdx !== -1) {
      let cur = rawSegs.slice(0, assetsIdx + 1).join(path.sep) || path.sep;
      dirsToCheck.push(cur);
      for (let idx = assetsIdx + 1; idx < rawSegs.length; idx++) {
        cur = path.join(cur, rawSegs[idx]);
        dirsToCheck.push(cur);
      }
    } else {
      dirsToCheck.push(path.dirname(resolved), resolved);
    }
  }

  for (const candidate of dirsToCheck) {
    const stat = lstatNoFollow(candidate);
    if (stat && stat.isSymbolicLink()) {
      throw new Error(`Refused to traverse or overwrite symlinked asset path: ${candidate}`);
    }
  }
  return resolved;
}

function writeFileNoFollow(dest, buf) {
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_TRUNC |
    (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0);
  const fd = fs.openSync(dest, flags, 0o644);
  try {
    fs.writeFileSync(fd, buf);
  } finally {
    fs.closeSync(fd);
  }
}

export const PRESERVED_VENDORED_RASTERS = new Set([
  'assets/icons/favicon-16x16.png',
  'assets/icons/favicon-32x32.png',
  'assets/icons/favicon-48x48.png',
  'assets/icons/apple-touch-icon.png',
  'assets/icons/icon-192.png',
  'assets/icons/icon-512.png',
  'assets/icons/nate-icon-512.png',
  'assets/icons/nora-icon-512.png',
  'assets/icons/nate-dark-icon-512.png',
  'assets/icons/nora-dark-icon-512.png',
  'assets/favicon.ico',
  'favicon.ico',
]);

export function buildAllAssets(rootDir = ROOT, { svgOnly = false, sealsOnly = false, forceIcons = false } = {}) {
  const assetsDir = path.join(rootDir, 'assets');
  const iconsDir = path.join(assetsDir, 'icons');
  assertSafeTarget(assetsDir, rootDir);
  if (!svgOnly && !sealsOnly) {
    assertSafeTarget(iconsDir, rootDir);
    fs.mkdirSync(iconsDir, { recursive: true });
  } else {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  // Canonical 512x512 serrated tax-stamp verification seal PNGs (4 unique palette/persona renders)
  const sealNateLightPng = renderSealPng(PALETTES.nateLight, { rootDir });
  const sealNateDarkPng = renderSealPng(PALETTES.nateDark, { rootDir });
  const sealNoraLightPng = renderSealPng(PALETTES.noraLight, { rootDir });
  const sealNoraDarkPng = renderSealPng(PALETTES.noraDark, { rootDir });

  // Exact PNG/SVG parity wrappers (light-identity default = Narrative Nate Light)
  const sealNateLightSvg = buildSealSvg(PALETTES.nateLight, sealNateLightPng, 'NARRATIVE NATE');
  const sealNateDarkSvg = buildSealSvg(PALETTES.nateDark, sealNateDarkPng, 'NARRATIVE NATE');
  const sealNoraLightSvg = buildSealSvg(PALETTES.noraLight, sealNoraLightPng, 'NARRATIVE NORA');
  const sealNoraDarkSvg = buildSealSvg(PALETTES.noraDark, sealNoraDarkPng, 'NARRATIVE NORA');

  const sealSvgEntries = [
    // Default (Light-identity: seal.* = LIGHT default, seal-light.* = LIGHT, seal-dark.* = DARK)
    ['assets/seal.svg', sealNateLightSvg],
    ['assets/seal-light.svg', sealNateLightSvg],
    ['assets/seal-dark.svg', sealNateDarkSvg],
    // Dual-variant twins (Nate default polarity + light/dark, Nora default polarity + light/dark)
    ['assets/seal-nate.svg', sealNateLightSvg],
    ['assets/seal-nate-light.svg', sealNateLightSvg],
    ['assets/seal-nate-dark.svg', sealNateDarkSvg],
    ['assets/seal-nora.svg', sealNoraLightSvg],
    ['assets/seal-nora-light.svg', sealNoraLightSvg],
    ['assets/seal-nora-dark.svg', sealNoraDarkSvg],
  ];

  const sealPngEntries = [
    ['assets/seal.png', sealNateLightPng],
    ['assets/seal-light.png', sealNateLightPng],
    ['assets/seal-dark.png', sealNateDarkPng],
    ['assets/seal-nate.png', sealNateLightPng],
    ['assets/seal-nate-light.png', sealNateLightPng],
    ['assets/seal-nate-dark.png', sealNateDarkPng],
    ['assets/seal-nora.png', sealNoraLightPng],
    ['assets/seal-nora-light.png', sealNoraLightPng],
    ['assets/seal-nora-dark.png', sealNoraDarkPng],
  ];

  const svgEntries = [];
  if (!sealsOnly) {
    const starCenter = [764, 738];
    const cPoly = buildDidotCPolygon(false);
    const starPoly = buildNorthStarPolygon(starCenter[0], starCenter[1], 216);
    const nateWedge = buildEditorialWedgePolygon('nate');
    const noraWedge = buildEditorialWedgePolygon('nora');

    const cPathD = polygonToSvgPath(cPoly);
    const starPathD = polygonToSvgPath(starPoly);
    const nateWedgePathD = polygonToSvgPath(nateWedge);
    const noraWedgePathD = polygonToSvgPath(noraWedge);

    svgEntries.push(
      // Logos (default = Narrative Nate, plus explicit alter-egos, light & dark)
      ['assets/logo.svg', buildLogoSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD)],
      ['assets/logo-dark.svg', buildLogoSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD)],
      ['assets/logo-nate.svg', buildLogoSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD)],
      ['assets/logo-nate-dark.svg', buildLogoSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD)],
      ['assets/logo-nora.svg', buildLogoSvg(PALETTES.noraLight, cPathD, noraWedgePathD, starPathD)],
      ['assets/logo-nora-dark.svg', buildLogoSvg(PALETTES.noraDark, cPathD, noraWedgePathD, starPathD)],

      // Badges (default = Narrative Nate; gates: DIFFERENTIATED · PROOF-BACKED · ATTRIBUTION-WIRED)
      ['assets/badge.svg', buildBadgeSvg(PALETTES.nateLight, 'STORYTELLER · NATE')],
      ['assets/badge-dark.svg', buildBadgeSvg(PALETTES.nateDark, 'STORYTELLER · NATE')],
      ['assets/badge-nate.svg', buildBadgeSvg(PALETTES.nateLight, 'STORYTELLER · NATE')],
      ['assets/badge-nate-dark.svg', buildBadgeSvg(PALETTES.nateDark, 'STORYTELLER · NATE')],
      ['assets/badge-nora.svg', buildBadgeSvg(PALETTES.noraLight, 'STORYTELLER · NORA')],
      ['assets/badge-nora-dark.svg', buildBadgeSvg(PALETTES.noraDark, 'STORYTELLER · NORA')]
    );
  }
  svgEntries.push(...sealSvgEntries);

  const outputs = svgEntries.map(([relPath, svg]) => {
    assertValidSvgXml(svg, relPath);
    return [relPath, Buffer.from(svg, 'utf8')];
  });

  if (!svgOnly) {
    outputs.push(...sealPngEntries);
  }

  if (!svgOnly && !sealsOnly) {
    const starCenter = [764, 738];
    const cPoly = buildDidotCPolygon(false);
    const starPoly = buildNorthStarPolygon(starCenter[0], starCenter[1], 216);
    const nateWedge = buildEditorialWedgePolygon('nate');
    const noraWedge = buildEditorialWedgePolygon('nora');

    const cPolySmall = buildDidotCPolygon(true);
    const starPolySmall = buildNorthStarPolygon(756, 730, 250);

    // Rasterize 512px masters for each alter-ego x theme combination (only written if missing or --force-icons)
    const needsIcons =
      forceIcons ||
      [...PRESERVED_VENDORED_RASTERS].some((relPath) => !fs.existsSync(path.join(rootDir, relPath)));

    if (needsIcons) {
      const nateLight512 = renderStorytellerIconRgba(512, PALETTES.nateLight, cPoly, nateWedge, starPoly, starCenter, true);
      const nateDark512 = renderStorytellerIconRgba(512, PALETTES.nateDark, cPoly, nateWedge, starPoly, starCenter, true);
      const noraLight512 = renderStorytellerIconRgba(512, PALETTES.noraLight, cPoly, noraWedge, starPoly, starCenter, true);
      const noraDark512 = renderStorytellerIconRgba(512, PALETTES.noraDark, cPoly, noraWedge, starPoly, starCenter, true);

      // Optical <=32px master for razor-sharp favicon legibility
      const smallMaster256 = renderStorytellerIconRgba(
        256,
        PALETTES.nateLight,
        cPolySmall,
        nateWedge,
        starPolySmall,
        [756, 730],
        false
      );

      const rgba16 = downsampleRgba(smallMaster256, 256, 16);
      const rgba32 = downsampleRgba(smallMaster256, 256, 32);
      const rgba48 = downsampleRgba(nateLight512, 512, 48);
      const rgba64 = downsampleRgba(nateLight512, 512, 64);
      const rgba128 = downsampleRgba(nateLight512, 512, 128);
      const rgba180 = downsampleRgba(nateLight512, 512, 180);
      const rgba192 = downsampleRgba(nateLight512, 512, 192);
      const rgba256 = downsampleRgba(nateLight512, 512, 256);

      const png16 = encodePng(16, 16, rgba16);
      const png32 = encodePng(32, 32, rgba32);
      const png48 = encodePng(48, 48, rgba48);
      const png180 = encodePng(180, 180, rgba180);
      const png192 = encodePng(192, 192, rgba192);
      const png256 = encodePng(256, 256, rgba256);
      const png512 = encodePng(512, 512, nateLight512);
      const pngNateDark512 = encodePng(512, 512, nateDark512);
      const pngNoraLight512 = encodePng(512, 512, noraLight512);
      const pngNoraDark512 = encodePng(512, 512, noraDark512);

      const icoBuf = encodeIco([
        { size: 16, rgba: rgba16, png: png16 },
        { size: 32, rgba: rgba32, png: png32 },
        { size: 48, rgba: rgba48, png: png48 },
        { size: 64, rgba: rgba64 },
        { size: 128, rgba: rgba128 },
        { size: 256, rgba: rgba256, png: png256 },
      ]);

      outputs.push(
        ['assets/icons/favicon-16x16.png', png16],
        ['assets/icons/favicon-32x32.png', png32],
        ['assets/icons/favicon-48x48.png', png48],
        ['assets/icons/apple-touch-icon.png', png180],
        ['assets/icons/icon-192.png', png192],
        ['assets/icons/icon-512.png', png512],
        ['assets/icons/nate-icon-512.png', png512],
        ['assets/icons/nora-icon-512.png', pngNoraLight512],
        ['assets/icons/nate-dark-icon-512.png', pngNateDark512],
        ['assets/icons/nora-dark-icon-512.png', pngNoraDark512],
        ['assets/favicon.ico', icoBuf],
        ['favicon.ico', icoBuf]
      );
    }
  }

  const written = [];
  for (const [relPath, buf] of outputs) {
    const dest = assertSafeTarget(path.join(rootDir, relPath), rootDir);
    if (!forceIcons && PRESERVED_VENDORED_RASTERS.has(relPath) && fs.existsSync(dest)) {
      written.push({ path: relPath, bytes: fs.statSync(dest).size, preserved: true });
      continue;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writeFileNoFollow(dest, buf);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const svgOnly = process.argv.includes('--svg-only');
  const sealsOnly = process.argv.includes('--seals-only');
  const forceIcons = process.argv.includes('--force-icons');
  const results = buildAllAssets(ROOT, { svgOnly, sealsOnly, forceIcons });
  const preservedCount = results.filter((r) => r.preserved).length;
  console.log(
    `Generated ${results.length - preservedCount} StoryTeller Dual Adaptive visual assets (${preservedCount} vendored rasters preserved):`
  );
  for (const r of results) {
    const tag = r.preserved ? ' (preserved)' : '';
    console.log(`  - ${r.path.padEnd(36)} ${String(r.bytes).padStart(7)} bytes${tag}`);
  }
}
