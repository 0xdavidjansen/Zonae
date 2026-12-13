import type { KoppenCode, UsdaZoneCode } from './climate';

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
  /** GBIF occurrence key for lazy on-click detail lookup */
  gbifKey?: number;
}

export interface WildSightingDetail {
  gbifKey: number;
  lat: number;
  lon: number;
  eventDate?: string;
  year?: number;
  month?: number;
  basisOfRecord?: string;
  country?: string;
  stateProvince?: string;
  locality?: string;
  elevation?: number;
  recordedBy?: string;
  datasetName?: string;
  institutionCode?: string;
  establishmentMeans?: string;
  degreeOfEstablishment?: string;
  coordinateUncertaintyInMeters?: number;
  photoUrl?: string;
  referenceUrl?: string;
  gbifUrl: string;
}

export interface CountrySightingCluster {
  /** ISO 3166-1 alpha-2 country code (e.g. "NL", "DE", "UA") */
  countryCode: string;
  countryName: string;
  /** Exact total wild & naturalized GBIF sightings in this country */
  count: number;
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
  summarySource?: 'wikipedia' | 'generated';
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
  countrySightings?: CountrySightingCluster[];
  totalWildSightings?: number;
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

