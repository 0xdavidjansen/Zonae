import { KOPPEN_BY_ID } from '../data/koppenZones';
import type { ClimatePointData, KoppenCode } from '../types/climate';
import type {
  PlantProfile,
  PlantSurvivalAssessment,
  SurvivalVerdict,
} from '../types/plant';
import {
  GRID_H,
  GRID_W,
  type ClimateAtlasDataset,
} from './climateGridService';

export interface PlantRangeSummary {
  /** Global suitability grid matching GRID_W x GRID_H: 0 = ocean, 1 = unlikely, 2 = care, 3 = thrives */
  grid: Uint8Array;
  /** Global terrestrial area-weighted coverage (%) */
  thrivesPct: number;
  carePct: number;
  unlikelyPct: number;
}

/**
 * Evaluates numeric suitability code for a single (koppenCode, usdaZoneId) pair:
 *   3 = thrives | 2 = survives-with-care | 1 = unlikely
 */
export function evaluateZoneSuitabilityCode(
  plant: PlantProfile,
  koppenCode: KoppenCode,
  usdaZoneId: number
): 1 | 2 | 3 {
  const { minUsdaZoneId, maxUsdaZoneId } = plant.hardiness;
  const inHardiness = usdaZoneId >= minUsdaZoneId && usdaZoneId <= maxUsdaZoneId;
  const nearHardiness = usdaZoneId >= minUsdaZoneId - 1 && usdaZoneId <= maxUsdaZoneId + 1;

  const inPreferred = plant.preferredKoppenCodes.includes(koppenCode);
  const inTolerable = plant.tolerableKoppenCodes?.includes(koppenCode) ?? false;

  if (inHardiness && inPreferred) return 3;
  if ((inHardiness && inTolerable) || (nearHardiness && (inPreferred || inTolerable))) {
    return 2;
  }
  return 1;
}

export function evaluatePlantAtLocation(
  plant: PlantProfile,
  location: ClimatePointData
): PlantSurvivalAssessment {
  const koppenCode = location.koppen.code;
  const usdaId = location.usda.id;
  const { minUsdaZoneId, maxUsdaZoneId, minUsdaCode, maxUsdaCode } = plant.hardiness;

  const hardinessMatch = usdaId >= minUsdaZoneId && usdaId <= maxUsdaZoneId;
  const nearHardiness = usdaId >= minUsdaZoneId - 1 && usdaId <= maxUsdaZoneId + 1;
  const preferredKoppen = plant.preferredKoppenCodes.includes(koppenCode);
  const tolerableKoppen = plant.tolerableKoppenCodes?.includes(koppenCode) ?? false;
  const koppenMatch = preferredKoppen || tolerableKoppen;

  const code = evaluateZoneSuitabilityCode(plant, koppenCode, usdaId);
  const verdict: SurvivalVerdict =
    code === 3 ? 'thrives' : code === 2 ? 'survives-with-care' : 'unlikely';

  const limitingFactors: string[] = [];
  const careNotes: string[] = [];

  if (usdaId < minUsdaZoneId) {
    limitingFactors.push(
      `Winter lows (USDA ${location.usda.code}) dip colder than its ideal ${minUsdaCode}–${maxUsdaCode} range.`
    );
    careNotes.push(
      'Plant against a warm sun-facing wall, shield with frost fleece, or overwinter in a bright container.'
    );
  } else if (usdaId > maxUsdaZoneId) {
    limitingFactors.push(
      `Mild winters (USDA ${location.usda.code}) exceed its cooler ${minUsdaCode}–${maxUsdaCode} preference.`
    );
    careNotes.push(
      'Provide brisk air circulation, afternoon shade, or winter chill if required for dormancy and flowering.'
    );
  }

  if (!preferredKoppen) {
    if (tolerableKoppen) {
      limitingFactors.push(
        `Local ${koppenCode} rainfall rhythm differs slightly from its native ${plant.biome} habitat.`
      );
      if (plant.encyclopediaGroup === 'proteas') {
        careNotes.push(
          'Ensure sharply draining acidic soil so wet summers never leave roots waterlogged.'
        );
      } else if (plant.encyclopediaGroup === 'succulents') {
        careNotes.push('Plant in raised gravelly mounds and withhold irrigation during rainy spells.');
      } else if (plant.water === 'high') {
        careNotes.push('Mulch thickly with organic compost and maintain steady moisture through dry spells.');
      } else {
        careNotes.push('Adjust seasonal watering and mulch to buffer local moisture swings.');
      }
    } else {
      limitingFactors.push(
        `Climate type (${koppenCode} · ${location.koppen.name}) lies outside its natural growing envelope.`
      );
      careNotes.push(
        'Best grown in a greenhouse, bright indoor setting, or sheltered microclimate mimicking its native soil and moisture.'
      );
    }
  }

  if (verdict === 'thrives') {
    careNotes.push(plant.cultivationTip);
  }

  let score = 20;
  if (code === 3) {
    const idealMid = (minUsdaZoneId + maxUsdaZoneId) / 2;
    const distFromMid = Math.abs(usdaId - idealMid);
    score = Math.round(98 - Math.min(12, distFromMid * 3));
  } else if (code === 2) {
    score = hardinessMatch ? 74 : nearHardiness && preferredKoppen ? 66 : 54;
  } else {
    score = hardinessMatch || koppenMatch ? 32 : 14;
  }

  return {
    plantId: plant.id,
    verdict,
    score,
    hardinessMatch,
    koppenMatch,
    limitingFactors,
    careNotes,
  };
}

const plantRangeCache = new WeakMap<ClimateAtlasDataset, Map<string, PlantRangeSummary>>();

/**
 * Computes a cached global suitability grid (0 = ocean, 1 = unlikely, 2 = care, 3 = thrives)
 * in <4ms using a precomputed (koppenId, usdaId) lookup table, along with global area-weighted percentages.
 */
export function getPlantSuitabilityRange(
  dataset: ClimateAtlasDataset,
  plant: PlantProfile
): PlantRangeSummary {
  let byPlant = plantRangeCache.get(dataset);
  if (!byPlant) {
    byPlant = new Map();
    plantRangeCache.set(dataset, byPlant);
  }
  const cached = byPlant.get(plant.id);
  if (cached) return cached;

  const pairLut = new Uint8Array(32 * 27);
  for (let kId = 1; kId <= 31; kId++) {
    const kInfo = KOPPEN_BY_ID[kId];
    if (!kInfo) continue;
    const row = kId * 27;
    for (let uId = 1; uId <= 26; uId++) {
      pairLut[row + uId] = evaluateZoneSuitabilityCode(plant, kInfo.code, uId);
    }
  }

  const grid = new Uint8Array(GRID_W * GRID_H);
  const { koppenVisual, usdaVisual, koppenGrid, usdaGrid } = dataset;

  let thrivesW = 0;
  let careW = 0;
  let unlikelyW = 0;

  for (let gy = 0; gy < GRID_H; gy++) {
    const lat = 90 - (gy + 0.5) / 4;
    const latWeight = Math.cos((lat * Math.PI) / 180);
    const rowOff = gy * GRID_W;

    for (let gx = 0; gx < GRID_W; gx++) {
      const idx = rowOff + gx;
      const kVis = koppenVisual[idx];
      const uVis = usdaVisual[idx];
      if (kVis !== 0 && uVis !== 0) {
        grid[idx] = pairLut[kVis * 27 + uVis];
      }

      const kExact = koppenGrid[idx];
      const uExact = usdaGrid[idx];
      if (kExact === 0 || uExact === 0) continue;

      const code = pairLut[kExact * 27 + uExact];
      if (code === 3) thrivesW += latWeight;
      else if (code === 2) careW += latWeight;
      else unlikelyW += latWeight;
    }
  }

  const totalW = thrivesW + careW + unlikelyW || 1;
  const summary: PlantRangeSummary = {
    grid,
    thrivesPct: (thrivesW / totalW) * 100,
    carePct: (careW / totalW) * 100,
    unlikelyPct: (unlikelyW / totalW) * 100,
  };

  byPlant.set(plant.id, summary);
  return summary;
}

export interface ClimateTwinRangeSummary {
  /** 0 = ocean, 1 = other land, 2 = close twin (same Köppen + ±1 USDA half-zone), 3 = exact twin */
  grid: Uint8Array;
  exactPct: number;
  closePct: number;
}

const twinRangeCache = new WeakMap<ClimateAtlasDataset, Map<string, ClimateTwinRangeSummary>>();

/**
 * Computes a cached global Climate Twin intersection grid (Köppen ∩ USDA Hardiness)
 * highlighting regions worldwide that share a pinned city's exact climate AND winter hardiness.
 */
export function getLocationClimateTwinRange(
  dataset: ClimateAtlasDataset,
  koppenId: number,
  usdaId: number
): ClimateTwinRangeSummary {
  let byKey = twinRangeCache.get(dataset);
  if (!byKey) {
    byKey = new Map();
    twinRangeCache.set(dataset, byKey);
  }
  const key = `${koppenId}:${usdaId}`;
  const cached = byKey.get(key);
  if (cached) return cached;

  const grid = new Uint8Array(GRID_W * GRID_H);
  const { koppenVisual, usdaVisual, koppenGrid, usdaGrid } = dataset;

  let exactW = 0;
  let closeW = 0;
  let totalW = 0;

  for (let gy = 0; gy < GRID_H; gy++) {
    const lat = 90 - (gy + 0.5) / 4;
    const latWeight = Math.cos((lat * Math.PI) / 180);
    const rowOff = gy * GRID_W;

    for (let gx = 0; gx < GRID_W; gx++) {
      const idx = rowOff + gx;
      const kVis = koppenVisual[idx];
      const uVis = usdaVisual[idx];
      if (kVis !== 0 && uVis !== 0) {
        if (kVis === koppenId && uVis === usdaId) {
          grid[idx] = 3;
        } else if (kVis === koppenId && Math.abs(uVis - usdaId) === 1) {
          grid[idx] = 2;
        } else {
          grid[idx] = 1;
        }
      }

      const kExact = koppenGrid[idx];
      const uExact = usdaGrid[idx];
      if (kExact === 0 || uExact === 0) continue;
      totalW += latWeight;
      if (kExact === koppenId && uExact === usdaId) {
        exactW += latWeight;
      } else if (kExact === koppenId && Math.abs(uExact - usdaId) === 1) {
        closeW += latWeight;
      }
    }
  }

  const denom = totalW || 1;
  const summary: ClimateTwinRangeSummary = {
    grid,
    exactPct: (exactW / denom) * 100,
    closePct: (closeW / denom) * 100,
  };
  byKey.set(key, summary);
  return summary;
}
