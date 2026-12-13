import { describe, expect, it } from 'vitest';
import { KOPPEN_BY_CODE } from '../data/koppenZones';
import { USDA_BY_ID } from '../data/usdaZones';
import type { ClimateAtlasDataset } from './climateGridService';
import { GRID_H, GRID_W, STATS_H, STATS_W } from './climateGridService';
import {
  evaluatePlantAtLocation,
  evaluateZoneSuitabilityCode,
  getLocationClimateTwinRange,
  getPlantSuitabilityRange,
} from './plantCompatibilityService';
import type { ClimatePointData, KoppenCode } from '../types/climate';
import type { PlantProfile } from '../types/plant';

function makeTestPlant(overrides?: Partial<PlantProfile>): PlantProfile {
  return {
    id: 'test-protea',
    commonName: 'King Protea',
    scientificName: 'Protea cynaroides',
    encyclopediaGroup: 'proteas',
    category: 'shrub',
    originRegion: 'South Africa',
    nativeOriginLabel: 'Cape Floristic Region',
    biome: 'Mediterranean fynbos',
    accentColor: '#2d7a55',
    bloomSeason: 'Spring',
    frostTolerance: 'Light frost',
    heightLabel: '2m',
    nativeCenter: { lat: -33.9, lon: 18.4 },
    hardiness: {
      minUsdaZoneId: 17, // 9a
      maxUsdaZoneId: 20, // 10b
      minUsdaCode: '9a',
      maxUsdaCode: '10b',
    },
    preferredKoppenCodes: ['Csb', 'Csa'],
    tolerableKoppenCodes: ['Cfb'],
    sunlight: ['full-sun'],
    water: 'low',
    summary: 'Test plant summary.',
    cultivationTip: 'Grow in acidic, sandy, well-drained soil.',
    highlights: [],
    ...overrides,
  };
}

function makeLocation(koppenCode: KoppenCode, usdaId: number): ClimatePointData {
  return {
    lat: -33.9,
    lon: 18.4,
    koppen: KOPPEN_BY_CODE[koppenCode],
    usda: USDA_BY_ID[usdaId],
    vitals: {
      extremeMinC: -1,
      meanAnnualC: 17,
      peakSummerC: 27,
      solarGhi: 5.5,
    },
    countryName: 'South Africa',
    nearestCityName: 'Cape Town',
  };
}

function makeSyntheticDataset(
  cells: Array<{ gx: number; gy: number; koppenCode: KoppenCode; usdaId: number }>
): ClimateAtlasDataset {
  const total = GRID_W * GRID_H;
  const koppenGrid = new Uint8Array(total);
  const usdaGrid = new Uint8Array(total);
  const tminEncGrid = new Uint8Array(total);

  for (const c of cells) {
    const idx = c.gy * GRID_W + c.gx;
    koppenGrid[idx] = KOPPEN_BY_CODE[c.koppenCode].id;
    usdaGrid[idx] = c.usdaId;
    tminEncGrid[idx] = 150;
  }

  return {
    koppenGrid,
    usdaGrid,
    tminEncGrid,
    koppenVisual: new Uint8Array(koppenGrid),
    usdaVisual: new Uint8Array(usdaGrid),
    statsRgba: new Uint8ClampedArray(STATS_W * STATS_H * 4),
    coverage: { koppen: {}, usda: {} },
    landFeature: { type: 'FeatureCollection', features: [] },
    countryBorders: { type: 'MultiLineString', coordinates: [] },
    countries: [],
  };
}

describe('evaluateZoneSuitabilityCode', () => {
  const plant = makeTestPlant();

  it('returns 3 (thrives) when inside both USDA hardiness range and preferred Köppen zones', () => {
    expect(evaluateZoneSuitabilityCode(plant, 'Csb', 17)).toBe(3);
    expect(evaluateZoneSuitabilityCode(plant, 'Csa', 20)).toBe(3);
  });

  it('returns 2 (survives-with-care) for tolerable Köppen or ±1 USDA half-zone buffer', () => {
    // Inside hardiness + tolerable Köppen
    expect(evaluateZoneSuitabilityCode(plant, 'Cfb', 18)).toBe(2);
    // 1 half-zone colder (16 = 8b) + preferred Köppen
    expect(evaluateZoneSuitabilityCode(plant, 'Csb', 16)).toBe(2);
    // 1 half-zone warmer (21 = 11a) + tolerable Köppen
    expect(evaluateZoneSuitabilityCode(plant, 'Cfb', 21)).toBe(2);
  });

  it('returns 1 (unlikely) when outside both buffers or in incompatible Köppen zone', () => {
    // 2 half-zones colder (15 = 8a) even in preferred Köppen
    expect(evaluateZoneSuitabilityCode(plant, 'Csb', 15)).toBe(1);
    // Incompatible Köppen even inside hardiness range
    expect(evaluateZoneSuitabilityCode(plant, 'Af', 19)).toBe(1);
  });
});

describe('evaluatePlantAtLocation', () => {
  const plant = makeTestPlant();

  it('rates an ideal site as thrives with high score and cultivation tip', () => {
    const res = evaluatePlantAtLocation(plant, makeLocation('Csb', 18));
    expect(res.verdict).toBe('thrives');
    expect(res.hardinessMatch).toBe(true);
    expect(res.koppenMatch).toBe(true);
    expect(res.score).toBeGreaterThanOrEqual(86);
    expect(res.limitingFactors).toHaveLength(0);
    expect(res.careNotes).toContain(plant.cultivationTip);
  });

  it('explains winter cold limiting factor and frost care when site is too cold', () => {
    const res = evaluatePlantAtLocation(plant, makeLocation('Csb', 16));
    expect(res.verdict).toBe('survives-with-care');
    expect(res.hardinessMatch).toBe(false);
    expect(res.limitingFactors.some((f) => f.includes('dip colder'))).toBe(true);
    expect(res.careNotes.some((n) => n.includes('frost fleece'))).toBe(true);
  });

  it('adds protea-specific drainage advice in tolerable rainfall regimes', () => {
    const res = evaluatePlantAtLocation(plant, makeLocation('Cfb', 18));
    expect(res.verdict).toBe('survives-with-care');
    expect(res.careNotes.some((n) => n.includes('acidic soil'))).toBe(true);
  });

  it('rates incompatible cold/climate sites as unlikely with lower score', () => {
    const res = evaluatePlantAtLocation(plant, makeLocation('Dfc', 8));
    expect(res.verdict).toBe('unlikely');
    expect(res.score).toBeLessThan(35);
    expect(res.limitingFactors.length).toBeGreaterThanOrEqual(2);
  });
});

describe('getPlantSuitabilityRange & getLocationClimateTwinRange', () => {
  const plant = makeTestPlant();

  it('computes suitability grid codes and latitude-weighted percentages summing to 100%', () => {
    // Place 3 cells on the same latitude row (gy = 360 -> ~equator) so equal weights apply
    const ds = makeSyntheticDataset([
      { gx: 100, gy: 360, koppenCode: 'Csb', usdaId: 18 }, // thrives (3)
      { gx: 101, gy: 360, koppenCode: 'Cfb', usdaId: 18 }, // care (2)
      { gx: 102, gy: 360, koppenCode: 'Dfc', usdaId: 8 },  // unlikely (1)
    ]);

    const range = getPlantSuitabilityRange(ds, plant);
    expect(range.grid[360 * GRID_W + 100]).toBe(3);
    expect(range.grid[360 * GRID_W + 101]).toBe(2);
    expect(range.grid[360 * GRID_W + 102]).toBe(1);
    expect(range.grid[360 * GRID_W + 103]).toBe(0); // ocean

    expect(range.thrivesPct).toBeCloseTo(33.33, 1);
    expect(range.carePct).toBeCloseTo(33.33, 1);
    expect(range.unlikelyPct).toBeCloseTo(33.33, 1);

    // Subsequent call returns cached summary object
    expect(getPlantSuitabilityRange(ds, plant)).toBe(range);
  });

  it('computes exact and ±1 half-zone Climate Twins accurately', () => {
    const cfbId = KOPPEN_BY_CODE['Cfb'].id;
    const ds = makeSyntheticDataset([
      { gx: 200, gy: 360, koppenCode: 'Cfb', usdaId: 15 }, // exact twin (3)
      { gx: 201, gy: 360, koppenCode: 'Cfb', usdaId: 16 }, // close twin +1 (2)
      { gx: 202, gy: 360, koppenCode: 'Cfb', usdaId: 14 }, // close twin -1 (2)
      { gx: 203, gy: 360, koppenCode: 'Cfb', usdaId: 18 }, // same Koppen, too far USDA (1)
    ]);

    const twins = getLocationClimateTwinRange(ds, cfbId, 15);
    expect(twins.grid[360 * GRID_W + 200]).toBe(3);
    expect(twins.grid[360 * GRID_W + 201]).toBe(2);
    expect(twins.grid[360 * GRID_W + 202]).toBe(2);
    expect(twins.grid[360 * GRID_W + 203]).toBe(1);
    expect(twins.exactPct).toBeCloseTo(25, 1);
    expect(twins.closePct).toBeCloseTo(50, 1);
    expect(getLocationClimateTwinRange(ds, cfbId, 15)).toBe(twins);
  });
});
