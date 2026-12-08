import type { ClimatePointData, KoppenCode, UsdaZoneCode } from './climate';

/**
 * Domain contracts for the Zonae Global Botanical Encyclopedia,
 * climate compatibility engine, and interactive range overlays.
 */

export type SunlightRequirement = 'full-sun' | 'part-shade' | 'full-shade';

export type WaterRequirement = 'low' | 'moderate' | 'high';

export type PlantCategory =
  | 'tree'
  | 'shrub'
  | 'perennial'
  | 'annual'
  | 'herb'
  | 'vegetable'
  | 'fruit'
  | 'succulent'
  | 'climber';

/** Logical encyclopedia sections displayed in the Flora Explorer */
export type EncyclopediaGroup =
  | 'trees'
  | 'proteas'
  | 'succulents'
  | 'shrubs'
  | 'perennials'
  | 'fruits'
  | 'herbs';

export type OriginRegion =
  | 'South Africa'
  | 'Mediterranean'
  | 'Temperate'
  | 'Asia'
  | 'Americas'
  | 'Tropical';

export type FrostTolerance = 'Extreme frost' | 'Frost-hardy' | 'Light frost' | 'Frost-tender';

export interface HardinessRange {
  /** Coldest tolerable USDA half-zone ID (1 = 1a .. 26 = 13b) */
  minUsdaZoneId: number;
  /** Warmest tolerable USDA half-zone ID (1 = 1a .. 26 = 13b) */
  maxUsdaZoneId: number;
  minUsdaCode: UsdaZoneCode;
  maxUsdaCode: UsdaZoneCode;
}

export interface WildObservationPoint {
  lat: number;
  lon: number;
}

export interface PlantProfile {
  id: string;
  commonName: string;
  localName?: string;
  scientificName: string;
  encyclopediaGroup: EncyclopediaGroup;
  category: PlantCategory;
  originRegion: OriginRegion;
  nativeOriginLabel: string;
  biome: string;
  accentColor: string;
  bloomSeason: string;
  frostTolerance: FrostTolerance;
  heightLabel: string;
  nativeCenter: { lat: number; lon: number; zoomLevel?: number };
  hardiness: HardinessRange;
  preferredKoppenCodes: KoppenCode[];
  tolerableKoppenCodes?: KoppenCode[];
  sunlight: SunlightRequirement[];
  water: WaterRequirement;
  minSolarGhi?: number;
  maxSummerTempC?: number;
  summary: string;
  cultivationTip: string;
  highlights: string[];
  /** Optional metadata populated for live global biodiversity records & photo enrichment */
  source?: 'curated' | 'global-api';
  imageUrl?: string;
  fallbackImageUrl?: string;
  imageAttribution?: string;
  wikipediaUrl?: string;
  gbifKey?: number;
  inatId?: number;
  taxonomy?: {
    genus?: string;
    family?: string;
    order?: string;
    className?: string;
  };
  conservationStatus?: string;
  observationsCount?: number;
  wildObservations?: WildObservationPoint[];
  inferredFromObservations?: number;
}

export type SurvivalVerdict = 'thrives' | 'survives-with-care' | 'unlikely';

export interface PlantSurvivalAssessment {
  plantId: string;
  verdict: SurvivalVerdict;
  score: number;
  hardinessMatch: boolean;
  koppenMatch: boolean;
  limitingFactors: string[];
  careNotes: string[];
}

export interface PlantCompatibilityEngine {
  evaluatePlantAtLocation(
    plant: PlantProfile,
    location: ClimatePointData
  ): PlantSurvivalAssessment;
  findPlantsForLocation(
    location: ClimatePointData,
    filters?: {
      encyclopediaGroup?: EncyclopediaGroup;
      originRegion?: OriginRegion;
      category?: PlantCategory;
      sunlight?: SunlightRequirement;
      water?: WaterRequirement;
    }
  ): PlantSurvivalAssessment[];
}
