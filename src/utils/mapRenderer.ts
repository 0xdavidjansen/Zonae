import { geoNaturalEarth1, type GeoProjection } from 'd3-geo';
import { KOPPEN_ZONES } from '../data/koppenZones';
import { USDA_ZONES } from '../data/usdaZones';
import { GRID_H, GRID_W } from './gridConstants';
import type { ClimateLayerMode } from '../types/climate';

export const BASE_MAP_W = 1600;
export const BASE_MAP_H = 840;

export type RasterPaintMode = ClimateLayerMode | 'suitability' | 'twin';

const INVALID_COORD = -1000;
const INV6 = 1 / 6;

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x0a0b0c0d;
  return new Uint8Array(buf)[0] === 0x0d;
})();

function packRgba(r: number, g: number, b: number, a: number): number {
  if (IS_LITTLE_ENDIAN) {
    return ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
  }
  return ((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (a & 0xff);
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

interface PaletteTables {
  full: Uint32Array;
  muted: Uint32Array;
  fullR: Uint8Array;
  fullG: Uint8Array;
  fullB: Uint8Array;
  mutedR: Uint8Array;
  mutedG: Uint8Array;
  mutedB: Uint8Array;
}

function buildPaletteTables(
  entries: Array<{ id: number; color: string }>,
  maxId: number
): PaletteTables {
  const size = maxId + 1;
  const full = new Uint32Array(size);
  const muted = new Uint32Array(size);
  const fullR = new Uint8Array(size);
  const fullG = new Uint8Array(size);
  const fullB = new Uint8Array(size);
  const mutedR = new Uint8Array(size);
  const mutedG = new Uint8Array(size);
  const mutedB = new Uint8Array(size);

  // Neutral warm parchment tint for non-highlighted zones when a filter is active
  const baseR = 224;
  const baseG = 226;
  const baseB = 220;

  for (const entry of entries) {
    const [r, g, b] = hexToRgb(entry.color);
    full[entry.id] = packRgba(r, g, b, 255);
    fullR[entry.id] = r;
    fullG[entry.id] = g;
    fullB[entry.id] = b;

    // Desaturate and blend 80% toward warm atlas parchment
    const mr = Math.round(r * 0.2 + baseR * 0.8);
    const mg = Math.round(g * 0.2 + baseG * 0.8);
    const mb = Math.round(b * 0.2 + baseB * 0.8);
    muted[entry.id] = packRgba(mr, mg, mb, 255);
    mutedR[entry.id] = mr;
    mutedG[entry.id] = mg;
    mutedB[entry.id] = mb;
  }

  return { full, muted, fullR, fullG, fullB, mutedR, mutedG, mutedB };
}

const KOPPEN_PALETTE = buildPaletteTables(KOPPEN_ZONES, 31);
const USDA_PALETTE = buildPaletteTables(USDA_ZONES, 26);
const SUITABILITY_PALETTE = buildPaletteTables(
  [
    { id: 1, color: '#dfd9cc' }, // Unlikely — muted warm parchment
    { id: 2, color: '#e5aa44' }, // Survives with care — golden ochre
    { id: 3, color: '#2d7a55' }, // Thrives — rich botanical emerald
  ],
  3
);
const TWIN_PALETTE = buildPaletteTables(
  [
    { id: 1, color: '#dfd9cc' }, // Different climate — muted warm parchment
    { id: 2, color: '#90c2a7' }, // Close twin (same Köppen + ±1 USDA half-zone) — soft sage
    { id: 3, color: '#237551' }, // Exact climate twin (Köppen ∩ USDA) — deep botanical emerald
  ],
  3
);

/**
 * Per-grid 4x4 uniformity mask for fast-path rendering:
 *   0 = near a zone or coastline boundary (needs 4x4 cubic B-spline smoothing)
 *   1 = uniform land interior (all 16 cells share the same zone ID)
 *   2 = uniform deep ocean (all 16 cells are 0)
 */
const interiorMaskCache = new WeakMap<Uint8Array, Uint8Array>();

function getInteriorMask(gridData: Uint8Array): Uint8Array {
  const cached = interiorMaskCache.get(gridData);
  if (cached) return cached;

  const mask = new Uint8Array(GRID_W * GRID_H);
  for (let iy = 0; iy < GRID_H; iy++) {
    const y0 = iy > 0 ? iy - 1 : 0;
    const y1 = iy;
    const y2 = iy + 1 < GRID_H ? iy + 1 : GRID_H - 1;
    const y3 = iy + 2 < GRID_H ? iy + 2 : GRID_H - 1;

    const r0 = y0 * GRID_W;
    const r1 = y1 * GRID_W;
    const r2 = y2 * GRID_W;
    const r3 = y3 * GRID_W;

    for (let ix = 0; ix < GRID_W; ix++) {
      const center = gridData[r1 + ix];
      const x0 = ix === 0 ? GRID_W - 1 : ix - 1;
      const x1 = ix;
      const x2 = ix + 1 === GRID_W ? 0 : ix + 1;
      const x3 = ix + 2 >= GRID_W ? ix + 2 - GRID_W : ix + 2;

      if (
        gridData[r0 + x0] === center &&
        gridData[r0 + x1] === center &&
        gridData[r0 + x2] === center &&
        gridData[r0 + x3] === center &&
        gridData[r1 + x0] === center &&
        gridData[r1 + x2] === center &&
        gridData[r1 + x3] === center &&
        gridData[r2 + x0] === center &&
        gridData[r2 + x1] === center &&
        gridData[r2 + x2] === center &&
        gridData[r2 + x3] === center &&
        gridData[r3 + x0] === center &&
        gridData[r3 + x1] === center &&
        gridData[r3 + x2] === center &&
        gridData[r3 + x3] === center
      ) {
        mask[r1 + ix] = center === 0 ? 2 : 1;
      }
    }
  }

  interiorMaskCache.set(gridData, mask);
  return mask;
}

export interface ProjectionGridLookup {
  width: number;
  height: number;
  /** Interleaved continuous (fx, fy) grid coordinates, or INVALID_COORD outside globe */
  coords: Float32Array;
}

export interface ViewportLookupParams {
  detailWidth: number;
  detailHeight: number;
  detailScale: number;
  baseScale: number;
  offsetX: number;
  offsetY: number;
  tx: number;
  ty: number;
  tk: number;
}

export function createBaseProjection(): GeoProjection {
  return geoNaturalEarth1().fitExtent(
    [
      [24, 24],
      [BASE_MAP_W - 24, BASE_MAP_H - 24],
    ],
    { type: 'Sphere' }
  );
}

/**
 * Precomputes a continuous pixel-to-grid coordinate lookup table for the Natural Earth projection.
 */
export function buildProjectionLookup(projection: GeoProjection): ProjectionGridLookup {
  const coords = new Float32Array(BASE_MAP_W * BASE_MAP_H * 2);
  coords.fill(INVALID_COORD);

  const invert = projection.invert;
  if (!invert) return { width: BASE_MAP_W, height: BASE_MAP_H, coords };

  for (let py = 0; py < BASE_MAP_H; py++) {
    const rowOff = py * BASE_MAP_W;
    for (let px = 0; px < BASE_MAP_W; px++) {
      const geo = invert([px + 0.5, py + 0.5]);
      if (!geo) continue;
      const [lon, lat] = geo;
      if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;

      const fwd = projection([lon, lat]);
      if (!fwd) continue;
      if (Math.abs(fwd[0] - (px + 0.5)) > 1.5 || Math.abs(fwd[1] - (py + 0.5)) > 1.5) {
        continue;
      }

      const o = (rowOff + px) * 2;
      coords[o] = (lon + 180) * 4 - 0.5;
      coords[o + 1] = (90 - lat) * 4 - 0.5;
    }
  }

  return { width: BASE_MAP_W, height: BASE_MAP_H, coords };
}

/**
 * Computes a viewport-resolution continuous grid lookup for the currently zoomed global view
 * so climate & plant suitability curves stay smooth and crisp at up to 25x zoom.
 */
export function buildViewportProjectionLookup(
  projection: GeoProjection,
  params: ViewportLookupParams
): ProjectionGridLookup {
  const { detailWidth, detailHeight, detailScale, baseScale, offsetX, offsetY, tx, ty, tk } = params;
  const coords = new Float32Array(detailWidth * detailHeight * 2);
  coords.fill(INVALID_COORD);

  const invert = projection.invert;
  if (!invert) return { width: detailWidth, height: detailHeight, coords };

  const step = 1 / (detailScale * tk * baseScale);
  const xStart = ((0.5 / detailScale - tx) / tk - offsetX) / baseScale;
  const yStart = ((0.5 / detailScale - ty) / tk - offsetY) / baseScale;

  for (let py = 0; py < detailHeight; py++) {
    const mapY = yStart + py * step;
    if (mapY < 0 || mapY > BASE_MAP_H) continue;
    const rowOff = py * detailWidth;

    for (let px = 0; px < detailWidth; px++) {
      const mapX = xStart + px * step;
      if (mapX < 0 || mapX > BASE_MAP_W) continue;

      const geo = invert([mapX, mapY]);
      if (!geo) continue;
      const [lon, lat] = geo;
      if (lon < -180 || lon > 180 || lat < -90 || lat > 90) continue;

      // Only verify forward projection near Natural Earth outer limb where invert can wrap
      if (lon < -165 || lon > 165 || lat < -80 || lat > 80) {
        const fwd = projection([lon, lat]);
        if (!fwd || Math.abs(fwd[0] - mapX) > 1.5 || Math.abs(fwd[1] - mapY) > 1.5) {
          continue;
        }
      }

      const o = (rowOff + px) * 2;
      coords[o] = (lon + 180) * 4 - 0.5;
      coords[o + 1] = (90 - lat) * 4 - 0.5;
    }
  }

  return { width: detailWidth, height: detailHeight, coords };
}

/**
 * Computes RGBA pixel data for a visually smoothed climate or plant suitability raster
 * using 4x4 cubic B-spline categorical voting with zoom-adaptive edge anti-aliasing.
 * Pure typed-array computation (safe to run inside a Web Worker).
 */
export function renderClimateRasterPixels(
  lookup: ProjectionGridLookup,
  gridData: Uint8Array,
  mode: RasterPaintMode,
  activeZoneIds: Set<number> | null,
  pixelsPerCell = BASE_MAP_W / GRID_W
): Uint8ClampedArray {
  const { width, height, coords } = lookup;
  const pixels = new Uint8ClampedArray(width * height * 4);
  const out32 = new Uint32Array(pixels.buffer);

  const palette =
    mode === 'koppen'
      ? KOPPEN_PALETTE
      : mode === 'usda'
        ? USDA_PALETTE
        : mode === 'twin'
          ? TWIN_PALETTE
          : SUITABILITY_PALETTE;
  const maxId = mode === 'koppen' ? 31 : mode === 'usda' ? 26 : 3;

  const lutSize = maxId + 1;
  const colorLut = new Uint32Array(lutSize);
  const lutR = new Uint8Array(lutSize);
  const lutG = new Uint8Array(lutSize);
  const lutB = new Uint8Array(lutSize);

  if (mode !== 'suitability' && mode !== 'twin' && activeZoneIds && activeZoneIds.size > 0) {
    for (let id = 1; id <= maxId; id++) {
      if (activeZoneIds.has(id)) {
        colorLut[id] = palette.full[id];
        lutR[id] = palette.fullR[id];
        lutG[id] = palette.fullG[id];
        lutB[id] = palette.fullB[id];
      } else {
        colorLut[id] = palette.muted[id];
        lutR[id] = palette.mutedR[id];
        lutG[id] = palette.mutedG[id];
        lutB[id] = palette.mutedB[id];
      }
    }
  } else {
    colorLut.set(palette.full);
    lutR.set(palette.fullR);
    lutG.set(palette.fullG);
    lutB.set(palette.fullB);
  }

  const interiorMask = getInteriorMask(gridData);
  const aaBand = Math.min(0.28, Math.max(0.008, 0.58 / Math.max(0.5, pixelsPerCell)));

  const zoneWeights = new Float32Array(lutSize);
  const usedIds = new Uint8Array(16);
  const rows = new Int32Array(4);
  const wys = new Float32Array(4);

  const totalPixels = width * height;
  for (let p = 0; p < totalPixels; p++) {
    const o = p * 2;
    const fx = coords[o];
    if (fx < -999) continue;
    const fy = coords[o + 1];

    const ixRaw = Math.floor(fx);
    const tx = fx - ixRaw;
    const ix = ((ixRaw % GRID_W) + GRID_W) % GRID_W;

    const fyClamped = fy < 0 ? 0 : fy > GRID_H - 1 ? GRID_H - 1 : fy;
    const iy = fyClamped >= GRID_H - 1 ? GRID_H - 1 : Math.floor(fyClamped);
    const ty = fyClamped - iy;

    const cellIdx = iy * GRID_W + ix;
    const m = interiorMask[cellIdx];
    if (m === 2) continue;
    if (m === 1) {
      out32[p] = colorLut[gridData[cellIdx]];
      continue;
    }

    const itx = 1 - tx;
    const tx2 = tx * tx;
    const tx3 = tx2 * tx;
    const wx0 = itx * itx * itx * INV6;
    const wx1 = (3 * tx3 - 6 * tx2 + 4) * INV6;
    const wx2 = (-3 * tx3 + 3 * tx2 + 3 * tx + 1) * INV6;
    const wx3 = tx3 * INV6;

    const ity = 1 - ty;
    const ty2 = ty * ty;
    const ty3 = ty2 * ty;
    const wy0 = ity * ity * ity * INV6;
    const wy1 = (3 * ty3 - 6 * ty2 + 4) * INV6;
    const wy2 = (-3 * ty3 + 3 * ty2 + 3 * ty + 1) * INV6;
    const wy3 = ty3 * INV6;

    const x0 = ix === 0 ? GRID_W - 1 : ix - 1;
    const x1 = ix;
    const x2 = ix + 1 === GRID_W ? 0 : ix + 1;
    const x3 = ix + 2 >= GRID_W ? ix + 2 - GRID_W : ix + 2;

    const y0 = iy > 0 ? iy - 1 : 0;
    const y1 = iy;
    const y2 = iy + 1 < GRID_H ? iy + 1 : GRID_H - 1;
    const y3 = iy + 2 < GRID_H ? iy + 2 : GRID_H - 1;

    let usedCount = 0;
    let totalW = 0;

    rows[0] = y0 * GRID_W;
    rows[1] = y1 * GRID_W;
    rows[2] = y2 * GRID_W;
    rows[3] = y3 * GRID_W;
    wys[0] = wy0;
    wys[1] = wy1;
    wys[2] = wy2;
    wys[3] = wy3;

    for (let r = 0; r < 4; r++) {
      const rowOff = rows[r];
      const wy = wys[r];

      let id = gridData[rowOff + x0];
      if (id !== 0) {
        const w = wy * wx0;
        if (zoneWeights[id] === 0) usedIds[usedCount++] = id;
        zoneWeights[id] += w;
        totalW += w;
      }

      id = gridData[rowOff + x1];
      if (id !== 0) {
        const w = wy * wx1;
        if (zoneWeights[id] === 0) usedIds[usedCount++] = id;
        zoneWeights[id] += w;
        totalW += w;
      }

      id = gridData[rowOff + x2];
      if (id !== 0) {
        const w = wy * wx2;
        if (zoneWeights[id] === 0) usedIds[usedCount++] = id;
        zoneWeights[id] += w;
        totalW += w;
      }

      id = gridData[rowOff + x3];
      if (id !== 0) {
        const w = wy * wx3;
        if (zoneWeights[id] === 0) usedIds[usedCount++] = id;
        zoneWeights[id] += w;
        totalW += w;
      }
    }

    if (totalW <= 0) continue;

    let id1 = 0;
    let w1 = -1;
    let id2 = 0;
    let w2 = -1;

    for (let k = 0; k < usedCount; k++) {
      const id = usedIds[k];
      const w = zoneWeights[id];
      zoneWeights[id] = 0;
      if (w > w1) {
        id2 = id1;
        w2 = w1;
        id1 = id;
        w1 = w;
      } else if (w > w2) {
        id2 = id;
        w2 = w;
      }
    }

    if (id2 === 0) {
      out32[p] = colorLut[id1];
    } else {
      const diffNorm = (w1 - w2) / totalW;
      if (diffNorm >= aaBand) {
        out32[p] = colorLut[id1];
      } else {
        const blend = 0.5 * (1 - diffNorm / aaBand);
        const invBlend = 1 - blend;
        const cr = (lutR[id1] * invBlend + lutR[id2] * blend + 0.5) | 0;
        const cg = (lutG[id1] * invBlend + lutG[id2] * blend + 0.5) | 0;
        const cb = (lutB[id1] * invBlend + lutB[id2] * blend + 0.5) | 0;
        out32[p] = packRgba(cr, cg, cb, 255);
      }
    }
  }

  return pixels;
}

/**
 * Writes an RGBA pixel buffer onto an HTMLCanvasElement.
 */
export function putPixelsOnCanvas(
  targetCanvas: HTMLCanvasElement,
  pixels: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number
): void {
  if (targetCanvas.width !== width || targetCanvas.height !== height) {
    targetCanvas.width = width;
    targetCanvas.height = height;
  }
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return;
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
}

/**
 * Synchronous main-thread fallback that renders and paints a smoothed climate raster.
 */
export function paintClimateRaster(
  targetCanvas: HTMLCanvasElement,
  lookup: ProjectionGridLookup,
  gridData: Uint8Array,
  mode: RasterPaintMode,
  activeZoneIds: Set<number> | null,
  pixelsPerCell = BASE_MAP_W / GRID_W
): void {
  const pixels = renderClimateRasterPixels(lookup, gridData, mode, activeZoneIds, pixelsPerCell);
  putPixelsOnCanvas(targetCanvas, pixels as Uint8ClampedArray<ArrayBuffer>, lookup.width, lookup.height);
}

