import { describe, expect, it } from 'vitest';
import { KOPPEN_BY_CODE } from '../data/koppenZones';
import {
  GRID_H,
  GRID_W,
  STATS_H,
  STATS_W,
  getClimateAt,
  getCountryAnchor,
  type ClimateAtlasDataset,
} from './climateGridService';

function createMockDataset(): ClimateAtlasDataset {
  const total = GRID_W * GRID_H;
  const koppenGrid = new Uint8Array(total);
  const usdaGrid = new Uint8Array(total);
  const tminEncGrid = new Uint8Array(total);
  const statsRgba = new Uint8ClampedArray(STATS_W * STATS_H * 4);

  // Populate one terrestrial cell near London (~51.5°N, -0.1°E)
  const gx = Math.floor((-0.1 + 180) * 4);
  const gy = Math.floor((90 - 51.5) * 4);
  const idx = gy * GRID_W + gx;
  koppenGrid[idx] = KOPPEN_BY_CODE['Cfb'].id;
  usdaGrid[idx] = 16; // 8b
  // extremeMinC = tminEnc / 2.5 - 60 => 130 / 2.5 - 60 = -8.0°C
  tminEncGrid[idx] = 130;

  // Populate corresponding 0.5° stats pixel
  const sx = Math.floor((-0.1 + 180) * 2);
  const sy = Math.floor((90 - 51.5) * 2);
  const sOff = (sy * STATS_W + sx) * 4;
  statsRgba[sOff] = 155;     // meanAnnualC = 155 / 2.5 - 50 = 12.0°C
  statsRgba[sOff + 1] = 135; // peakSummerC = 135 / 2.5 - 30 = 24.0°C
  statsRgba[sOff + 2] = 90;  // solarGhi = 90 / 30 = 3.0 kWh/m²

  return {
    koppenGrid,
    usdaGrid,
    tminEncGrid,
    koppenVisual: new Uint8Array(koppenGrid),
    usdaVisual: new Uint8Array(usdaGrid),
    statsRgba,
    coverage: { koppen: {}, usda: {} },
    landFeature: { type: 'FeatureCollection', features: [] },
    countryBorders: { type: 'MultiLineString', coordinates: [] },
    countries: [],
  };
}

describe('getClimateAt', () => {
  const dataset = createMockDataset();

  it('rejects out-of-bounds coordinates', () => {
    expect(getClimateAt(dataset, 95, 0)).toBeNull();
    expect(getClimateAt(dataset, -91, 0)).toBeNull();
    expect(getClimateAt(dataset, 0, 181)).toBeNull();
    expect(getClimateAt(dataset, 0, -185)).toBeNull();
  });

  it('decodes Köppen, USDA, extreme min, and 0.5° climate vitals on land cells', () => {
    const pt = getClimateAt(dataset, 51.5, -0.1, { cityHint: 'London' });
    expect(pt).not.toBeNull();
    expect(pt!.koppen.code).toBe('Cfb');
    expect(pt!.usda.code).toBe('8b');
    expect(pt!.vitals.extremeMinC).toBeCloseTo(-8.0, 1);
    expect(pt!.vitals.meanAnnualC).toBeCloseTo(12.0, 1);
    expect(pt!.vitals.peakSummerC).toBeCloseTo(24.0, 1);
    expect(pt!.vitals.solarGhi).toBeCloseTo(3.0, 1);
    expect(pt!.nearestCityName).toBe('London');
  });

  it('returns null for ocean cells when snapCoastal is disabled', () => {
    // 1 cell east of our mock land cell is ocean (0)
    expect(getClimateAt(dataset, 51.5, 0.15, { snapCoastal: false })).toBeNull();
  });

  it('snaps to an adjacent land cell when snapCoastal is enabled with a cityHint', () => {
    const snapped = getClimateAt(dataset, 51.5, 0.15, {
      snapCoastal: true,
      cityHint: 'Greenwich Coast',
    });
    expect(snapped).not.toBeNull();
    expect(snapped!.koppen.code).toBe('Cfb');
    expect(snapped!.usda.code).toBe('8b');
    expect(snapped!.nearestCityName).toBe('Greenwich Coast');
  });

  it('returns null even with snapCoastal when no land exists within 2 cells', () => {
    expect(
      getClimateAt(dataset, 0, -140, { snapCoastal: true, cityHint: 'Mid-Pacific' })
    ).toBeNull();
  });
});

describe('getCountryAnchor', () => {
  it('resolves ISO alpha-2 codes via topology countryAnchors and overseas territory fallbacks', () => {
    const ds = createMockDataset();
    ds.countryAnchors = {
      '528': { name: 'Netherlands', lat: 52.28, lon: 5.63 },
      '036': { name: 'Australia', lat: -25.7, lon: 134.5 },
    };

    const nl = getCountryAnchor(ds, 'nl');
    expect(nl).not.toBeNull();
    expect(nl!.lat).toBeCloseTo(52.28, 2);
    expect(nl!.lon).toBeCloseTo(5.63, 2);

    const au = getCountryAnchor(ds, 'AU');
    expect(au).not.toBeNull();
    expect(au!.lat).toBeCloseTo(-25.7, 1);

    const re = getCountryAnchor(ds, 'RE');
    expect(re).not.toBeNull();
    expect(re!.lat).toBeCloseTo(-21.11, 2);

    expect(getCountryAnchor(ds, 'ZZ')).toBeNull();
  });
});

