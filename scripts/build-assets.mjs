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

export function buildSealSvg(palette, cPathD, wedgePathD, starPathD, personaTagOverride) {
  const personaTag = escapeXml(personaTagOverride || palette.displayName);
  const theme = escapeXml(palette.theme);
  const gradId = escapeXml(`st-seal-${palette.id}`);
  const bg0 = escapeXml(palette.bg0);
  const bg1 = escapeXml(palette.bg1);
  const accent = escapeXml(palette.accent);
  const cardBorder = escapeXml(palette.cardBorder);
  const ink = escapeXml(palette.ink);
  const inkMuted = escapeXml(palette.inkMuted);
  const star = escapeXml(palette.star);
  const capBg = escapeXml(palette.capBg);
  const capFg = escapeXml(palette.capFg);
  const safeWedge = escapeXml(wedgePathD);
  const safeC = escapeXml(cPathD);
  const safeStar = escapeXml(starPathD);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" width="240" height="240" role="img" aria-label="StoryTeller Verified Seal — ${personaTag}">
  <title>StoryTeller Verification Seal (${personaTag} · ${theme})</title>
  <defs>
    <linearGradient id="${gradId}" x1="12%" y1="8%" x2="88%" y2="92%">
      <stop offset="0%" stop-color="${bg0}" />
      <stop offset="100%" stop-color="${bg1}" />
    </linearGradient>
  </defs>
  <circle cx="120" cy="120" r="114" fill="url(#${gradId})" stroke="${accent}" stroke-width="3" />
  <circle cx="120" cy="120" r="102" fill="none" stroke="${cardBorder}" stroke-width="1.5" stroke-dasharray="4 3" />
  <circle cx="120" cy="120" r="92" fill="none" stroke="${ink}" stroke-opacity="0.2" stroke-width="1" />
  <text x="120" y="52" text-anchor="middle" fill="${inkMuted}" font-family="${SANS_FONT_STACK}" font-size="9.5" font-weight="700" letter-spacing="2.2">CREW✦ VERIFIED</text>
  <g transform="translate(64, 56) scale(0.109)">
    <path d="${safeWedge}" fill="${accent}" opacity="0.92" />
    <path d="${safeC}" fill="${ink}" />
    <path d="${safeStar}" fill="${star}" />
  </g>
  <rect x="34" y="162" width="172" height="24" rx="12" fill="${capBg}" />
  <text x="120" y="178" text-anchor="middle" fill="${capFg}" font-family="${SANS_FONT_STACK}" font-size="9.5" font-weight="700" letter-spacing="1.4">${personaTag}</text>
  <text x="120" y="203" text-anchor="middle" fill="${inkMuted}" font-family="${SANS_FONT_STACK}" font-size="8.2" font-weight="700" letter-spacing="1.1">PROOF-BACKED · ATTRIBUTION</text>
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

export function buildAllAssets(rootDir = ROOT, { svgOnly = false } = {}) {
  const assetsDir = path.join(rootDir, 'assets');
  const iconsDir = path.join(assetsDir, 'icons');
  assertSafeTarget(assetsDir, rootDir);
  if (!svgOnly) {
    assertSafeTarget(iconsDir, rootDir);
    fs.mkdirSync(iconsDir, { recursive: true });
  } else {
    fs.mkdirSync(assetsDir, { recursive: true });
  }

  const starCenter = [764, 738];
  const cPoly = buildDidotCPolygon(false);
  const starPoly = buildNorthStarPolygon(starCenter[0], starCenter[1], 216);
  const nateWedge = buildEditorialWedgePolygon('nate');
  const noraWedge = buildEditorialWedgePolygon('nora');

  const cPathD = polygonToSvgPath(cPoly);
  const starPathD = polygonToSvgPath(starPoly);
  const nateWedgePathD = polygonToSvgPath(nateWedge);
  const noraWedgePathD = polygonToSvgPath(noraWedge);

  const svgEntries = [
    // Logos (default + alter-egos, light & dark)
    ['assets/logo.svg', buildLogoSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD, 'NARRATIVE NATE / NORA · GROWTH SQUAD')],
    ['assets/logo-dark.svg', buildLogoSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD, 'NARRATIVE NATE / NORA · LAUNCH NIGHT')],
    ['assets/logo-nate.svg', buildLogoSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD)],
    ['assets/logo-nate-dark.svg', buildLogoSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD)],
    ['assets/logo-nora.svg', buildLogoSvg(PALETTES.noraLight, cPathD, noraWedgePathD, starPathD)],
    ['assets/logo-nora-dark.svg', buildLogoSvg(PALETTES.noraDark, cPathD, noraWedgePathD, starPathD)],

    // Badges (gates: DIFFERENTIATED · PROOF-BACKED · ATTRIBUTION-WIRED)
    ['assets/badge.svg', buildBadgeSvg(PALETTES.nateLight, 'STORYTELLER · NATE/NORA')],
    ['assets/badge-dark.svg', buildBadgeSvg(PALETTES.nateDark, 'STORYTELLER · NATE/NORA')],
    ['assets/badge-nate.svg', buildBadgeSvg(PALETTES.nateLight, 'STORYTELLER · NATE')],
    ['assets/badge-nate-dark.svg', buildBadgeSvg(PALETTES.nateDark, 'STORYTELLER · NATE')],
    ['assets/badge-nora.svg', buildBadgeSvg(PALETTES.noraLight, 'STORYTELLER · NORA')],
    ['assets/badge-nora-dark.svg', buildBadgeSvg(PALETTES.noraDark, 'STORYTELLER · NORA')],

    // Verification Seals (light & dark, both alter-egos)
    ['assets/seal.svg', buildSealSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD, 'NATE ↔ NORA')],
    ['assets/seal-dark.svg', buildSealSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD, 'NATE ↔ NORA')],
    ['assets/seal-nate.svg', buildSealSvg(PALETTES.nateLight, cPathD, nateWedgePathD, starPathD, 'NARRATIVE NATE')],
    ['assets/seal-nate-dark.svg', buildSealSvg(PALETTES.nateDark, cPathD, nateWedgePathD, starPathD, 'NARRATIVE NATE')],
    ['assets/seal-nora.svg', buildSealSvg(PALETTES.noraLight, cPathD, noraWedgePathD, starPathD, 'NARRATIVE NORA')],
    ['assets/seal-nora-dark.svg', buildSealSvg(PALETTES.noraDark, cPathD, noraWedgePathD, starPathD, 'NARRATIVE NORA')],
  ];

  const outputs = svgEntries.map(([relPath, svg]) => {
    assertValidSvgXml(svg, relPath);
    return [relPath, Buffer.from(svg, 'utf8')];
  });

  if (!svgOnly) {
    const cPolySmall = buildDidotCPolygon(true);
    const starPolySmall = buildNorthStarPolygon(756, 730, 250);

    // Rasterize 512px masters for each alter-ego x theme combination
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
      // Raster PNG icon suite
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

      // Multi-size ICO favicons
      ['assets/favicon.ico', icoBuf],
      ['favicon.ico', icoBuf]
    );
  }

  const written = [];
  for (const [relPath, buf] of outputs) {
    const dest = assertSafeTarget(path.join(rootDir, relPath), rootDir);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    writeFileNoFollow(dest, buf);
    written.push({ path: relPath, bytes: buf.length });
  }
  return written;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const svgOnly = process.argv.includes('--svg-only');
  const results = buildAllAssets(ROOT, { svgOnly });
  console.log(`Generated ${results.length} StoryTeller Dual Adaptive visual assets:`);
  for (const r of results) {
    console.log(`  - ${r.path.padEnd(36)} ${String(r.bytes).padStart(7)} bytes`);
  }
}
