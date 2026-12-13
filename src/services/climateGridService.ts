import { geoArea, geoBounds, geoCentroid, geoContains } from 'd3-geo';
import * as topojson from 'topojson-client';
import type { Topology, GeometryCollection } from 'topojson-specification';
import type { Feature, FeatureCollection, Geometry, MultiLineString } from 'geojson';
import {
  ISO_ALPHA2_TO_NUMERIC,
  TERRITORY_FALLBACK_ANCHORS,
  getCountryDisplayName,
} from '../data/isoCountries';
import { KOPPEN_BY_ID } from '../data/koppenZones';
import { USDA_BY_ID } from '../data/usdaZones';
import { REFERENCE_CITIES } from '../data/referenceCities';
import type { ClimatePointData } from '../types/climate';
import { GRID_H, GRID_W } from '../utils/gridConstants';

export { GRID_H, GRID_W };
export const STATS_W = 720;
export const STATS_H = 360;

export interface CoverageStats {
  koppen: Record<string, number>;
  usda: Record<string, number>;
}

export interface CountryAnchor {
  name: string;
  lat: number;
  lon: number;
}

interface CountryFeatureEntry {
  name: string;
  feature: Feature<Geometry, { name: string }>;
  /** [[minLon, minLat], [maxLon, maxLat]] */
  bounds: [[number, number], [number, number]];
  crossesAntimeridian: boolean;
}

export interface ClimateAtlasDataset {
  /** Exact 0.25° Koppen class IDs (0 = ocean, 1..31) */
  koppenGrid: Uint8Array;
  /** Exact 0.25° USDA half-zone IDs (0 = ocean, 1..26) */
  usdaGrid: Uint8Array;
  /** Encoded extreme min temperature (°C) on 0.25° grid */
  tminEncGrid: Uint8Array;
  /** 2-px dilated Koppen IDs for seamless vector-clipped coastlines */
  koppenVisual: Uint8Array;
  /** 2-px dilated USDA IDs for seamless vector-clipped coastlines */
  usdaVisual: Uint8Array;
  /** Secondary 0.5° climate stats (mean temp, max temp, solar GHI) */
  statsRgba: Uint8ClampedArray;
  /** Cosine-latitude area-weighted global land coverage (%) per zone */
  coverage: CoverageStats;
  /** Vector 1:50m land geometry for crisp coastline clipping & stroke */
  landFeature: FeatureCollection | Feature;
  /** Vector 1:50m interior country borders */
  countryBorders: MultiLineString;
  /** Country lookup index */
  countries: CountryFeatureEntry[];
  /** Mainland centroid anchors keyed by 3-digit ISO numeric ID (plus "XK" for Kosovo) */
  countryAnchors?: Record<string, CountryAnchor>;
}

function loadImagePixels(url: string): Promise<{ width: number; height: number; data: Uint8ClampedArray }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) {
        reject(new Error('Could not initialize 2D canvas context'));
        return;
      }
      ctx.drawImage(img, 0, 0);
      const imageData = ctx.getImageData(0, 0, img.width, img.height);
      resolve({ width: img.width, height: img.height, data: imageData.data });
    };
    img.onerror = () => reject(new Error(`Failed to load climate raster: ${url}`));
    img.src = url;
  });
}

/**
 * Dilate non-zero land cells by `passes` pixels into neighboring ocean cells
 * so that clipping to the 1:50m vector coastline produces crisp, gap-free shores.
 */
function dilateGrid(src: Uint8Array, w: number, h: number, passes: number): Uint8Array {
  let cur = new Uint8Array(src);
  let next = new Uint8Array(src);

  for (let p = 0; p < passes; p++) {
    next.set(cur);
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        const idx = rowOff + x;
        if (cur[idx] !== 0) continue;

        const left = cur[rowOff + (x === 0 ? w - 1 : x - 1)];
        if (left !== 0) {
          next[idx] = left;
          continue;
        }
        const right = cur[rowOff + (x === w - 1 ? 0 : x + 1)];
        if (right !== 0) {
          next[idx] = right;
          continue;
        }
        if (y > 0) {
          const up = cur[(y - 1) * w + x];
          if (up !== 0) {
            next[idx] = up;
            continue;
          }
        }
        if (y < h - 1) {
          const down = cur[(y + 1) * w + x];
          if (down !== 0) {
            next[idx] = down;
            continue;
          }
        }
      }
    }
    const tmp = cur;
    cur = next;
    next = tmp;
  }

  return cur;
}

let cachedPromise: Promise<ClimateAtlasDataset> | null = null;

export function loadClimateAtlasDataset(): Promise<ClimateAtlasDataset> {
  if (cachedPromise) return cachedPromise;

  cachedPromise = (async () => {
    const baseUrl = import.meta.env.BASE_URL;
    const [primaryImg, statsImg, coverageRes, worldRes] = await Promise.all([
      loadImagePixels(`${baseUrl}data/climate-grid-0p25.png`),
      loadImagePixels(`${baseUrl}data/climate-stats-0p5.png`),
      fetch(`${baseUrl}data/climate-coverage.json`),
      fetch(`${baseUrl}data/countries-50m.json`),
    ]);

    if (!coverageRes.ok || !worldRes.ok) {
      throw new Error('Failed to load geographic atlas metadata');
    }

    const [coverage, worldTopo] = (await Promise.all([
      coverageRes.json(),
      worldRes.json(),
    ])) as [
      CoverageStats,
      Topology<{ countries: GeometryCollection<{ name: string }>; land: GeometryCollection }>,
    ];

    const total = GRID_W * GRID_H;
    const koppenGrid = new Uint8Array(total);
    const usdaGrid = new Uint8Array(total);
    const tminEncGrid = new Uint8Array(total);

    const pData = primaryImg.data;
    for (let i = 0; i < total; i++) {
      const o = i * 4;
      koppenGrid[i] = pData[o];
      usdaGrid[i] = pData[o + 1];
      tminEncGrid[i] = pData[o + 2];
    }

    const koppenVisual = dilateGrid(koppenGrid, GRID_W, GRID_H, 2);
    const usdaVisual = dilateGrid(usdaGrid, GRID_W, GRID_H, 2);

    const landFeature = topojson.feature(worldTopo, worldTopo.objects.land);
    const countryBorders = topojson.mesh(
      worldTopo,
      worldTopo.objects.countries,
      (a, b) => a !== b
    );
    const countriesFc = topojson.feature(
      worldTopo,
      worldTopo.objects.countries
    ) as unknown as FeatureCollection<Geometry, { name: string }>;

    const countryAnchors: Record<string, CountryAnchor> = {};
    const anchorAreas: Record<string, number> = {};

    const countries: CountryFeatureEntry[] = countriesFc.features.map((feature) => {
      const bounds = geoBounds(feature);
      const name = feature.properties?.name ?? 'Unknown Territory';

      const rawId =
        feature.id !== undefined && feature.id !== null
          ? String(feature.id).padStart(3, '0')
          : name === 'Kosovo'
            ? 'XK'
            : null;

      if (rawId) {
        let anchorLon = 0;
        let anchorLat = 0;
        let mainArea = 0;

        if (feature.geometry.type === 'MultiPolygon') {
          let bestCoords = feature.geometry.coordinates[0];
          let bestArea = -1;
          for (const polyCoords of feature.geometry.coordinates) {
            const area = geoArea({ type: 'Polygon', coordinates: polyCoords });
            if (area > bestArea) {
              bestArea = area;
              bestCoords = polyCoords;
            }
          }
          const [lon, lat] = geoCentroid({ type: 'Polygon', coordinates: bestCoords });
          anchorLon = lon;
          anchorLat = lat;
          mainArea = Math.max(0, bestArea);
        } else {
          const [lon, lat] = geoCentroid(feature);
          anchorLon = lon;
          anchorLat = lat;
          mainArea = geoArea(feature);
        }

        if (
          Number.isFinite(anchorLat) &&
          Number.isFinite(anchorLon) &&
          (anchorAreas[rawId] === undefined || mainArea > anchorAreas[rawId])
        ) {
          anchorAreas[rawId] = mainArea;
          countryAnchors[rawId] = { name, lat: anchorLat, lon: anchorLon };
        }
      }

      return {
        name,
        feature,
        bounds,
        crossesAntimeridian: bounds[0][0] > bounds[1][0],
      };
    });

    return {
      koppenGrid,
      usdaGrid,
      tminEncGrid,
      koppenVisual,
      usdaVisual,
      statsRgba: statsImg.data,
      coverage,
      landFeature,
      countryBorders,
      countries,
      countryAnchors,
    };
  })();

  return cachedPromise;
}

/**
 * Resolves an ISO 3166-1 alpha-2 country code (e.g. "NL", "DE", "UA") to its mainland
 * centroid anchor on Zonae's Natural Earth map.
 */
export function getCountryAnchor(
  dataset: ClimateAtlasDataset,
  alpha2: string
): CountryAnchor | null {
  const code = alpha2.trim().toUpperCase();
  if (!code) return null;

  const numericId = ISO_ALPHA2_TO_NUMERIC[code];
  const fromTopo = numericId ? dataset.countryAnchors?.[numericId] : undefined;
  if (fromTopo) {
    return {
      name: getCountryDisplayName(code, fromTopo.name),
      lat: fromTopo.lat,
      lon: fromTopo.lon,
    };
  }

  const fallback = TERRITORY_FALLBACK_ANCHORS[code];
  if (fallback) {
    return {
      name: getCountryDisplayName(code, fallback.name),
      lat: fallback.lat,
      lon: fallback.lon,
    };
  }

  return null;
}

export function findCountryAt(dataset: ClimateAtlasDataset, lat: number, lon: number): string | null {
  const pt: [number, number] = [lon, lat];
  for (let i = 0; i < dataset.countries.length; i++) {
    const c = dataset.countries[i];
    const [[minLon, minLat], [maxLon, maxLat]] = c.bounds;
    if (lat < minLat || lat > maxLat) continue;
    if (!c.crossesAntimeridian && (lon < minLon || lon > maxLon)) continue;
    if (geoContains(c.feature, pt)) {
      return c.name;
    }
  }
  return null;
}

function findNearestReferenceCity(lat: number, lon: number): string | null {
  let bestDistSq = 1.6 * 1.6; // ~160 km radius
  let bestName: string | null = null;
  for (let i = 0; i < REFERENCE_CITIES.length; i++) {
    const city = REFERENCE_CITIES[i];
    const dLat = city.lat - lat;
    const dLon = (city.lon - lon) * Math.cos((lat * Math.PI) / 180);
    const dSq = dLat * dLat + dLon * dLon;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      bestName = city.name;
    }
  }
  return bestName;
}

/**
 * O(1) climate profile query for any terrestrial latitude/longitude coordinate worldwide.
 */
export function getClimateAt(
  dataset: ClimateAtlasDataset,
  lat: number,
  lon: number,
  options?: { includeCountry?: boolean; cityHint?: string | null; snapCoastal?: boolean }
): ClimatePointData | null {
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;

  const gx = Math.min(GRID_W - 1, Math.max(0, Math.floor((lon + 180) * 4)));
  const gy = Math.min(GRID_H - 1, Math.max(0, Math.floor((90 - lat) * 4)));

  let idx = gy * GRID_W + gx;
  let koppenId = dataset.koppenGrid[idx];
  let usdaId = dataset.usdaGrid[idx];

  // Coastal snap: if cursor/click is right on a vector coastline or small island
  if (koppenId === 0 || usdaId === 0) {
    const allowSnap = options?.snapCoastal ?? false;
    const country = allowSnap ? findCountryAt(dataset, lat, lon) : null;
    if (!allowSnap || (!country && !options?.cityHint)) {
      return null;
    }
    let found = false;
    for (let r = 1; r <= 2 && !found; r++) {
      for (let dy = -r; dy <= r && !found; dy++) {
        const ny = gy + dy;
        if (ny < 0 || ny >= GRID_H) continue;
        for (let dx = -r; dx <= r && !found; dx++) {
          const nx = (gx + dx + GRID_W) % GRID_W;
          const nIdx = ny * GRID_W + nx;
          if (dataset.koppenGrid[nIdx] > 0 && dataset.usdaGrid[nIdx] > 0) {
            idx = nIdx;
            koppenId = dataset.koppenGrid[nIdx];
            usdaId = dataset.usdaGrid[nIdx];
            found = true;
          }
        }
      }
    }
    if (!found) return null;
  }

  const koppen = KOPPEN_BY_ID[koppenId];
  const usda = USDA_BY_ID[usdaId];
  if (!koppen || !usda) return null;

  const tminEnc = dataset.tminEncGrid[idx];
  const extremeMinC = Number((tminEnc / 2.5 - 60).toFixed(1));

  // Secondary 0.5° climate vitals
  const sx = Math.min(STATS_W - 1, Math.max(0, Math.floor((lon + 180) * 2)));
  const sy = Math.min(STATS_H - 1, Math.max(0, Math.floor((90 - lat) * 2)));
  const sOff = (sy * STATS_W + sx) * 4;
  const rTm = dataset.statsRgba[sOff];
  const gTx = dataset.statsRgba[sOff + 1];
  const bGh = dataset.statsRgba[sOff + 2];

  const meanAnnualC = rTm > 0 ? Number((rTm / 2.5 - 50).toFixed(1)) : null;
  const peakSummerC = gTx > 0 ? Number((gTx / 2.5 - 30).toFixed(1)) : null;
  const solarGhi = bGh > 0 ? Number((bGh / 30).toFixed(1)) : null;

  const countryName = options?.includeCountry ? findCountryAt(dataset, lat, lon) : null;
  const nearestCityName =
    options?.cityHint !== undefined
      ? options.cityHint
      : options?.includeCountry
        ? findNearestReferenceCity(lat, lon)
        : null;

  return {
    lat,
    lon,
    koppen,
    usda,
    vitals: {
      extremeMinC,
      meanAnnualC,
      peakSummerC,
      solarGhi,
    },
    countryName,
    nearestCityName,
  };
}
