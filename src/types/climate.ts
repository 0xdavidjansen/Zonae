export type ClimateLayerMode = 'koppen' | 'usda';

export type TemperatureUnit = 'C' | 'F';

export type KoppenGroupId = 'A' | 'B' | 'C' | 'D' | 'E';

export type KoppenCode =
  | 'Af' | 'Am' | 'As' | 'Aw'
  | 'BSh' | 'BSk' | 'BWh' | 'BWk'
  | 'Cfa' | 'Cfb' | 'Cfc' | 'Csa' | 'Csb' | 'Csc' | 'Cwa' | 'Cwb' | 'Cwc'
  | 'Dfa' | 'Dfb' | 'Dfc' | 'Dfd' | 'Dsa' | 'Dsb' | 'Dsc' | 'Dsd' | 'Dwa' | 'Dwb' | 'Dwc' | 'Dwd'
  | 'EF' | 'ET';

export type UsdaZoneCode =
  | '1a' | '1b' | '2a' | '2b' | '3a' | '3b' | '4a' | '4b'
  | '5a' | '5b' | '6a' | '6b' | '7a' | '7b' | '8a' | '8b'
  | '9a' | '9b' | '10a' | '10b' | '11a' | '11b' | '12a' | '12b'
  | '13a' | '13b';

export interface KoppenGroupInfo {
  id: KoppenGroupId;
  name: string;
  subtitle: string;
  accentHex: string;
}

export interface KoppenZoneInfo {
  /** 1..31 matching the encoded climate-grid-0p25.png R channel */
  id: number;
  code: KoppenCode;
  group: KoppenGroupId;
  name: string;
  shortDescription: string;
  color: string;
  moistureRegime: 'Humid' | 'Monsoon' | 'Dry Summer' | 'Dry Winter' | 'Arid' | 'Polar';
  frostRisk: 'None' | 'Rare' | 'Seasonal' | 'Severe' | 'Perennial';
  horticulturalNote: string;
  exampleRegions: string[];
}

export interface UsdaZoneInfo {
  /** 1..26 matching the encoded climate-grid-0p25.png G channel */
  id: number;
  code: UsdaZoneCode;
  zoneNumber: number;
  subzone: 'a' | 'b';
  color: string;
  minTempF: number;
  maxTempF: number;
  minTempC: number;
  maxTempC: number;
  winterProfile: string;
  gardeningNote: string;
}

export interface ClimateVitals {
  /** Estimated 30-year average annual extreme minimum temperature (°C) */
  extremeMinC: number;
  /** Mean annual ambient air temperature (°C) */
  meanAnnualC: number | null;
  /** Typical peak summer ambient temperature (°C) */
  peakSummerC: number | null;
  /** Mean global horizontal solar irradiance (kWh/m²/day) */
  solarGhi: number | null;
}

export interface ClimatePointData {
  lat: number;
  lon: number;
  koppen: KoppenZoneInfo;
  usda: UsdaZoneInfo;
  vitals: ClimateVitals;
  countryName: string | null;
  nearestCityName?: string | null;
}

export interface ReferenceCity {
  name: string;
  country: string;
  lat: number;
  lon: number;
  note?: string;
}

export interface ZoneFilterState {
  /** Isolated Koppen zone IDs (1..31) or USDA zone IDs (1..26) depending on active layer */
  selectedZoneIds: number[];
  /** Currently hovered zone ID in the legend or map */
  hoveredZoneId: number | null;
  /** Isolated Koppen group ('A'..'E') when active in Koppen mode */
  selectedKoppenGroup: KoppenGroupId | null;
}
