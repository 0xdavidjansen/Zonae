import type { UsdaZoneCode, UsdaZoneInfo } from '../types/climate';

interface UsdaRawDef {
  id: number;
  code: UsdaZoneCode;
  zoneNumber: number;
  subzone: 'a' | 'b';
  minTempF: number;
  maxTempF: number;
  color: string;
  winterProfile: string;
  gardeningNote: string;
}

/**
 * 26 USDA Plant Hardiness Half-Zones (1a–13b) based on 5°F increments of
 * average annual extreme minimum winter temperature.
 * Palette progresses smoothly from glacial violet-blue -> boreal indigo ->
 * alpine teal -> temperate moss -> golden ochre -> warm terracotta -> deep coral.
 */
const USDA_RAW: UsdaRawDef[] = [
  { id: 1, code: '1a', zoneNumber: 1, subzone: 'a', minTempF: -60, maxTempF: -55, color: '#3b4a7a', winterProfile: 'Extreme Polar Freeze', gardeningNote: 'Only extreme arctic/boreal natives survive outdoors; requires indoor or heated greenhouse growing.' },
  { id: 2, code: '1b', zoneNumber: 1, subzone: 'b', minTempF: -55, maxTempF: -50, color: '#45598f', winterProfile: 'Extreme Polar Freeze', gardeningNote: 'Ultra-hardy dwarf birch, cloudberry, and quick-maturing summer salad crops in raised beds.' },
  { id: 3, code: '2a', zoneNumber: 2, subzone: 'a', minTempF: -50, maxTempF: -45, color: '#4b6ca6', winterProfile: 'Severe Subarctic', gardeningNote: 'Short frost-free summers; hardy Siberian irises, delphiniums, and fast cool-season vegetables.' },
  { id: 4, code: '2b', zoneNumber: 2, subzone: 'b', minTempF: -45, maxTempF: -40, color: '#4f7fb8', winterProfile: 'Severe Subarctic', gardeningNote: 'Supports hardy spruce, currants, rhubarb, strawberries, and cold-frame tomatoes.' },
  { id: 5, code: '3a', zoneNumber: 3, subzone: 'a', minTempF: -40, maxTempF: -35, color: '#4791c2', winterProfile: 'Deep Boreal Winter', gardeningNote: 'Hardy apples (Honeycrisp, Haralson), peonies, lilacs, daylilies, and hearty root crops.' },
  { id: 6, code: '3b', zoneNumber: 3, subzone: 'b', minTempF: -35, maxTempF: -30, color: '#3ea3c7', winterProfile: 'Deep Boreal Winter', gardeningNote: 'Dependable snow cover insulates perennials; excels with berries, asparagus, and spring bulbs.' },
  { id: 7, code: '4a', zoneNumber: 4, subzone: 'a', minTempF: -30, maxTempF: -25, color: '#39b0c2', winterProfile: 'Cold Continental', gardeningNote: 'Strong chill hours for cherries, plums, apples, coneflowers, hostas, and northern roses.' },
  { id: 8, code: '4b', zoneNumber: 4, subzone: 'b', minTempF: -25, maxTempF: -20, color: '#3bb8b5', winterProfile: 'Cold Continental', gardeningNote: 'Broad palette of hardy perennials, hydrangeas, maples, and full summer vegetable gardens.' },
  { id: 9, code: '5a', zoneNumber: 5, subzone: 'a', minTempF: -20, maxTempF: -15, color: '#45bf9f', winterProfile: 'Crisp Snowy Winter', gardeningNote: 'Classic four-season gardening: tulips, peonies, lavender (Munstead), grapes, and tomatoes.' },
  { id: 10, code: '5b', zoneNumber: 5, subzone: 'b', minTempF: -15, maxTempF: -10, color: '#52c488', winterProfile: 'Crisp Snowy Winter', gardeningNote: 'Supports peaches (hardy cultivars), wisteria, Japanese maples, and extended autumn harvests.' },
  { id: 11, code: '6a', zoneNumber: 6, subzone: 'a', minTempF: -10, maxTempF: -5, color: '#69c973', winterProfile: 'Moderate Winter Freeze', gardeningNote: 'Versatile temperate zone: roses, boxwood, clematis, cherries, herbs, and long summer crops.' },
  { id: 12, code: '6b', zoneNumber: 6, subzone: 'b', minTempF: -5, maxTempF: 0, color: '#82cc60', winterProfile: 'Moderate Winter Freeze', gardeningNote: 'Hardy figs (Chicago Hardy), magnolias, holly, rosemary in sheltered spots, and rich perennial borders.' },
  { id: 13, code: '7a', zoneNumber: 7, subzone: 'a', minTempF: 0, maxTempF: 5, color: '#9ed152', winterProfile: 'Mild-to-Cool Winter', gardeningNote: 'Generous growing season supporting crape myrtles, azaleas, winter kale, garlic, and figs.' },
  { id: 14, code: '7b', zoneNumber: 7, subzone: 'b', minTempF: 5, maxTempF: 10, color: '#b7d448', winterProfile: 'Mild-to-Cool Winter', gardeningNote: 'Camellias, gardenias (hardy), sweet bay, rosemary, pomegranates, and double-season vegetables.' },
  { id: 15, code: '8a', zoneNumber: 8, subzone: 'a', minTempF: 10, maxTempF: 15, color: '#cfd442', winterProfile: 'Mild Winter · Light Freezes', gardeningNote: 'Supports olives, rosemary, hardy palms (Trachycarpus), citrus with frost cloth, and year-round greens.' },
  { id: 16, code: '8b', zoneNumber: 8, subzone: 'b', minTempF: 15, maxTempF: 20, color: '#e3cf3f', winterProfile: 'Mild Winter · Light Freezes', gardeningNote: 'Broadleaf evergreens, figs, artichokes, Meyer lemon (sheltered), lavender, and cool-season salads all winter.' },
  { id: 17, code: '9a', zoneNumber: 9, subzone: 'a', minTempF: 20, maxTempF: 25, color: '#f0be3c', winterProfile: 'Gentle Subtropical Winter', gardeningNote: 'Citrus, olives, bougainvillea, agave, loquat, and tender salvias flourish; occasional radiation frosts.' },
  { id: 18, code: '9b', zoneNumber: 9, subzone: 'b', minTempF: 25, maxTempF: 30, color: '#f2a538', winterProfile: 'Gentle Subtropical Winter', gardeningNote: 'Avocados (cold-tolerant), citrus groves, jasmine, hibiscus, palms, and nearly year-round tomatoes.' },
  { id: 19, code: '10a', zoneNumber: 10, subzone: 'a', minTempF: 30, maxTempF: 35, color: '#f08b36', winterProfile: 'Rare Light Frost', gardeningNote: 'Frost-free most winters: bird of paradise, jacaranda, citrus, passionfruit, succulents, and winter vegetables.' },
  { id: 20, code: '10b', zoneNumber: 10, subzone: 'b', minTempF: 35, maxTempF: 40, color: '#eb7134', winterProfile: 'Virtually Frost-Free', gardeningNote: 'Subtropical & Mediterranean paradise: mangoes, avocados, frangipani, bougainvillea, and proteas.' },
  { id: 21, code: '11a', zoneNumber: 11, subzone: 'a', minTempF: 40, maxTempF: 45, color: '#e35834', winterProfile: 'Frost-Free Subtropical', gardeningNote: 'True frost-free growing: banana, papaya, monstera, royal palm, hibiscus, and tropical orchids.' },
  { id: 22, code: '11b', zoneNumber: 11, subzone: 'b', minTempF: 45, maxTempF: 50, color: '#d64438', winterProfile: 'Frost-Free Warm', gardeningNote: 'Continuous tropical foliage growth; requires low-chill fruit varieties and heat-tolerant vegetables.' },
  { id: 23, code: '12a', zoneNumber: 12, subzone: 'a', minTempF: 50, maxTempF: 55, color: '#c4353e', winterProfile: 'Warm Tropical', gardeningNote: 'Ideal for coconut palms, breadfruit, heliconia, ginger, and heat-loving tropical spices.' },
  { id: 24, code: '12b', zoneNumber: 12, subzone: 'b', minTempF: 55, maxTempF: 60, color: '#ad2a43', winterProfile: 'Warm Tropical', gardeningNote: 'Equatorial lowlands: cacao, vanilla, tropical ferns, and year-round warm-season crops.' },
  { id: 25, code: '13a', zoneNumber: 13, subzone: 'a', minTempF: 60, maxTempF: 65, color: '#912247', winterProfile: 'Equatorial Heat', gardeningNote: 'Consistently balmy nights above 15°C; supports ultra-tropical palms, orchids, and rainforest flora.' },
  { id: 26, code: '13b', zoneNumber: 13, subzone: 'b', minTempF: 65, maxTempF: 70, color: '#731b46', winterProfile: 'Equatorial Heat', gardeningNote: 'Warmest terrestrial climate zone; exclusively tropical lowland species thrive without cooling.' },
];

export const USDA_ZONES: UsdaZoneInfo[] = USDA_RAW.map((z) => ({
  ...z,
  minTempC: Number((((z.minTempF - 32) * 5) / 9).toFixed(1)),
  maxTempC: Number((((z.maxTempF - 32) * 5) / 9).toFixed(1)),
}));

export const USDA_BY_ID: Record<number, UsdaZoneInfo> = Object.fromEntries(
  USDA_ZONES.map((z) => [z.id, z])
);

export const USDA_BY_CODE: Record<UsdaZoneCode, UsdaZoneInfo> = Object.fromEntries(
  USDA_ZONES.map((z) => [z.code, z])
) as Record<UsdaZoneCode, UsdaZoneInfo>;
