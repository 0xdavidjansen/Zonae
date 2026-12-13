import { KOPPEN_BY_ID } from '../data/koppenZones';
import { USDA_BY_ID } from '../data/usdaZones';
import { REFERENCE_CITIES } from '../data/referenceCities';
import {
  GRID_H,
  GRID_W,
  getClimateAt,
  getCountryAnchor,
  type ClimateAtlasDataset,
} from './climateGridService';
import type { ClimateLayerMode, KoppenCode, UsdaZoneCode } from '../types/climate';
import type {
  CountrySightingCluster,
  EncyclopediaGroup,
  FrostTolerance,
  OriginRegion,
  PlantProfile,
  WildObservationPoint,
  WildSightingDetail,
} from '../types/plant';

/**
 * Live Global Plantae Encyclopedia Service
 * Connects Zonae to ALL ~400,000+ known plant species on Earth via:
 *  - iNaturalist API v1 (Plantae taxon_id 47126: search, photos, common names, conservation status, families)
 *  - GBIF API v1 (Backbone taxonomy & georeferenced global occurrences)
 *  - Wikipedia REST API v1 (Encyclopedia descriptions & botanical photography)
 *
 * Uses Zonae's in-memory 0.25° climate & USDA grids to infer any plant's real
 * global climate & hardiness envelope directly from wild observations.
 */

export interface LocationClimateFilter {
  label: string;
  lat: number;
  lon: number;
  koppenId: number;
  usdaId: number;
}

export interface GlobalPlantSearchResult {
  id: string;
  inatId?: number;
  gbifKey?: number;
  commonName: string;
  scientificName: string;
  rank: string;
  thumbnailUrl?: string;
  mediumImageUrl?: string;
  imageAttribution?: string;
  wikipediaUrl?: string;
  observationsCount: number;
  conservationStatus?: string;
  family?: string;
  /** Verified empirical USDA range when filtered by climate zone (e.g. "7a–9b") */
  verifiedUsdaRange?: string;
}

export type BotanicalRank =
  | 'kingdom'
  | 'phylum'
  | 'subphylum'
  | 'class'
  | 'order'
  | 'family'
  | 'genus';

export interface BotanicalTaxonNode {
  id: number;
  name: string;
  commonName: string;
  rank: BotanicalRank;
  childRank: BotanicalRank | null;
  speciesCount?: number;
}

export const PLANTAE_ROOT_TAXON: BotanicalTaxonNode = {
  id: 47126,
  name: 'Plantae',
  commonName: 'All Plants',
  rank: 'kingdom',
  childRank: 'phylum',
  speciesCount: 285352,
};

/** Official top-level botanical divisions of Land Plants (Embryophyta) matching APG IV / PPG I */
export const LAND_PLANT_DIVISIONS: BotanicalTaxonNode[] = [
  { id: 47125, name: 'Angiospermae', commonName: 'Flowering Plants', rank: 'subphylum', childRank: 'class', speciesCount: 260045 },
  { id: 136329, name: 'Pinopsida', commonName: 'Conifers', rank: 'class', childRank: 'order', speciesCount: 699 },
  { id: 121943, name: 'Polypodiopsida', commonName: 'Ferns & Horsetails', rank: 'class', childRank: 'order', speciesCount: 8829 },
  { id: 311249, name: 'Bryophyta', commonName: 'Mosses', rank: 'phylum', childRank: 'class', speciesCount: 5375 },
  { id: 64615, name: 'Marchantiophyta', commonName: 'Liverworts', rank: 'phylum', childRank: 'class', speciesCount: 3010 },
  { id: 47623, name: 'Lycopodiopsida', commonName: 'Clubmosses & Spikemosses', rank: 'class', childRank: 'order', speciesCount: 1369 },
  { id: 136336, name: 'Cycadopsida', commonName: 'Cycads', rank: 'class', childRank: 'order', speciesCount: 375 },
  { id: 151882, name: 'Ginkgoopsida', commonName: 'Ginkgos', rank: 'class', childRank: 'order', speciesCount: 1 },
  { id: 151883, name: 'Gnetopsida', commonName: 'Gnetophytes', rank: 'class', childRank: 'order', speciesCount: 117 },
  { id: 56327, name: 'Anthocerotophyta', commonName: 'Hornworts', rank: 'phylum', childRank: 'class', speciesCount: 232 },
];

function getNextBotanicalRank(rank: BotanicalRank): BotanicalRank | null {
  switch (rank) {
    case 'kingdom':
      return 'phylum';
    case 'phylum':
    case 'subphylum':
      return 'class';
    case 'class':
      return 'order';
    case 'order':
      return 'family';
    case 'family':
      return 'genus';
    case 'genus':
      return null;
  }
}

interface INatTaxonRaw {
  id: number;
  name: string;
  rank?: string;
  iconic_taxon_name?: string;
  ancestor_ids?: number[];
  preferred_common_name?: string;
  observations_count?: number;
  wikipedia_url?: string;
  wikipedia_summary?: string;
  default_photo?: {
    square_url?: string;
    medium_url?: string;
    attribution?: string;
  };
  conservation_status?: {
    status_name?: string;
  };
}

interface GbifSpeciesRaw {
  key: number;
  nubKey?: number;
  kingdom?: string;
  kingdomKey?: number;
  scientificName?: string;
  canonicalName?: string;
  family?: string;
  order?: string;
  class?: string;
  vernacularNames?: Array<{ vernacularName?: string; language?: string }>;
}

/** Strict kingdom guard ensuring only Kingdom Plantae (taxon_id 47126) ever enters Zonae */
function isPlantaeTaxon(t: INatTaxonRaw): boolean {
  if (t.iconic_taxon_name) {
    return t.iconic_taxon_name === 'Plantae';
  }
  if (Array.isArray(t.ancestor_ids) && t.ancestor_ids.length > 0) {
    return t.ancestor_ids.includes(PLANTAE_ROOT_TAXON.id);
  }
  return true;
}

function isPlantaeGbif(item: GbifSpeciesRaw): boolean {
  if (typeof item.kingdomKey === 'number') return item.kingdomKey === 6;
  if (item.kingdom) return item.kingdom === 'Plantae';
  return true;
}

interface InferredClimateEnvelope {
  sampleCount: number;
  minUsdaId: number;
  maxUsdaId: number;
  minUsdaCode: UsdaZoneCode;
  maxUsdaCode: UsdaZoneCode;
  preferredKoppenCodes: KoppenCode[];
  tolerableKoppenCodes: KoppenCode[];
  dedupedPoints: WildObservationPoint[];
  centerLat: number;
  centerLon: number;
  countrySightings?: CountrySightingCluster[];
  totalWildSightings?: number;
  stratified?: boolean;
}

export interface CountrySightingsExpansion {
  countryCode: string;
  points: WildObservationPoint[];
  rawFetched: number;
  totalCount: number;
}

/** Excludes botanical-garden (LIVING_SPECIMEN) & fossil (FOSSIL_SPECIMEN) records server-side in GBIF */
const WILD_BASIS_OF_RECORD_QUERY =
  'basisOfRecord=HUMAN_OBSERVATION&basisOfRecord=PRESERVED_SPECIMEN&basisOfRecord=OBSERVATION&basisOfRecord=MACHINE_OBSERVATION&basisOfRecord=MATERIAL_SAMPLE&basisOfRecord=OCCURRENCE';

/** Compact persisted envelope (without raw coordinate dots) for instant repeat filtering */
interface CompactPersistedEnvelope {
  n: number;
  u0: number;
  u1: number;
  pk: KoppenCode[];
  tk: KoppenCode[];
  lat: number;
  lon: number;
}

const ENVELOPE_STORAGE_KEY = 'zonae:climate-envelopes:v2';
const LEGACY_ENVELOPE_STORAGE_KEY = 'zonae:climate-envelopes:v1';
const MAX_PERSISTED_ENVELOPES = 1200;

const TAXONOMY_STORAGE_KEY = 'zonae:taxonomy-cache:v1';
const TAXONOMY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_PERSISTED_TAXONOMY_PAGES = 150;
const MAX_PERSISTED_CHILD_COUNTS = 150;
const MAX_PERSISTED_RESOLVED_TAXA = 250;
const MAX_PERSISTED_GBIF_KEYS = 300;

interface PersistedTaxonomyStore {
  children: Record<string, { ts: number; total: number; items: BotanicalTaxonNode[] }>;
  childCounts: Record<string, { ts: number; counts: Record<string, number> }>;
  resolved: Record<string, { ts: number; node: BotanicalTaxonNode | null }>;
  gbifKeys: Record<string, { ts: number; key: number | null }>;
}

interface InFlightEntry<T> {
  promise: Promise<T>;
  controller: AbortController;
  subscribers: number;
}

type CircleSpeciesBucket = {
  total: number;
  items: Array<{ count: number; taxon: INatTaxonRaw }>;
  rateLimited: boolean;
};

const taxonomyChildrenCache = new Map<
  string,
  { items: BotanicalTaxonNode[]; total: number; ts: number }
>();
const resolvedTaxonByNameCache = new Map<string, { node: BotanicalTaxonNode | null; ts: number }>();
const circleSpeciesCache = new Map<
  string,
  { total: number; items: Array<{ count: number; taxon: INatTaxonRaw }> }
>();
const gbifSpeciesMetaCache = new Map<number, GlobalPlantSearchResult | null>();
const hydratedPlantCache = new Map<string, PlantProfile>();
const envelopeCache = new Map<string, InferredClimateEnvelope>();
const compactEnvelopeCache = new Map<string, CompactPersistedEnvelope>();
const countrySightingsCache = new Map<
  string,
  { totalCount: number; clusters: CountrySightingCluster[] }
>();
const countryExpandedSightingsCache = new Map<string, CountrySightingsExpansion>();
const occurrenceDetailCache = new Map<number, WildSightingDetail>();

const GBIF_BACKBONE_KEY = 'd7dddbf4-2cf0-4f39-9b2a-bb099caae36c';
const gbifChildCountsCache = new Map<string, { counts: Map<string, number>; ts: number }>();
const gbifTaxonKeyCache = new Map<string, { key: number | null; ts: number }>();

// In-flight deduplication registries (ref-counted abort so concurrent callers never cancel each other)
const inFlightGbifTaxonKey = new Map<string, InFlightEntry<number | null>>();
const inFlightGbifChildCounts = new Map<string, InFlightEntry<Map<string, number>>>();
const inFlightTaxonomyChildren = new Map<
  string,
  InFlightEntry<{ items: BotanicalTaxonNode[]; total: number }>
>();
const inFlightResolvedTaxon = new Map<string, InFlightEntry<BotanicalTaxonNode | null>>();
const inFlightCircleSpecies = new Map<string, InFlightEntry<CircleSpeciesBucket>>();
const inFlightEnvelope = new Map<string, InFlightEntry<InferredClimateEnvelope>>();
const inFlightCountrySightings = new Map<
  string,
  InFlightEntry<{ totalCount: number; clusters: CountrySightingCluster[] }>
>();
const inFlightCountryExpansion = new Map<string, InFlightEntry<CountrySightingsExpansion>>();
const inFlightOccurrenceDetail = new Map<string, InFlightEntry<WildSightingDetail | null>>();
const inFlightHydratePlant = new Map<string, InFlightEntry<PlantProfile>>();

let inatRateLimitedUntil = 0;

function createAbortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(createAbortError());
  return new Promise((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(createAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(4000, Math.round(secs * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.min(4000, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

/**
 * Rate-limit-aware fetch wrapper for iNaturalist & GBIF:
 *  - Tracks short iNaturalist 429 cooldowns so batch probes skip directly to GBIF fallback
 *  - Optionally retries once on transient HTTP 429 / 503 with jittered backoff (abortable)
 */
async function fetchWithBackoff(
  url: string,
  options?: {
    signal?: AbortSignal;
    source?: 'inat' | 'gbif' | 'wiki';
    retries?: number;
    allowFastSkipOnCooldown?: boolean;
  }
): Promise<Response> {
  const signal = options?.signal;
  const source = options?.source ?? 'gbif';
  const maxRetries = options?.retries ?? 1;

  if (source === 'inat') {
    const remaining = inatRateLimitedUntil - Date.now();
    if (remaining > 0) {
      if (options?.allowFastSkipOnCooldown) {
        return new Response(null, { status: 429, statusText: 'Rate Limit Cooldown' });
      }
      await sleepAbortable(Math.min(remaining, 3500), signal);
    }
  }

  let attempt = 0;
  while (true) {
    const res = await fetch(url, { signal });
    const isTransient = res.status === 429 || res.status === 503;
    if (!isTransient) return res;

    const retryHeaderMs = parseRetryAfterMs(res.headers.get('Retry-After'));
    const waitMs =
      retryHeaderMs ??
      (res.status === 429 ? 1100 + Math.floor(Math.random() * 450) : 550);

    if (source === 'inat' && res.status === 429) {
      inatRateLimitedUntil = Math.max(inatRateLimitedUntil, Date.now() + Math.max(waitMs, 3500));
    }

    if (attempt >= maxRetries || signal?.aborted) {
      return res;
    }

    attempt += 1;
    await sleepAbortable(waitMs, signal);
  }
}

/**
 * Deduplicates concurrent identical async lookups with ref-counted AbortController cancellation.
 * A single caller aborting rejects only that caller; the underlying network fetch aborts only
 * if every active subscriber has aborted.
 */
function shareInFlight<T>(
  map: Map<string, InFlightEntry<T>>,
  key: string,
  factory: (signal: AbortSignal) => Promise<T>,
  callerSignal?: AbortSignal
): Promise<T> {
  if (callerSignal?.aborted) {
    return Promise.reject(createAbortError());
  }

  let entry = map.get(key);
  if (!entry) {
    const controller = new AbortController();
    const promise = factory(controller.signal).finally(() => {
      if (map.get(key)?.promise === promise) {
        map.delete(key);
      }
    });
    // Suppress unhandled rejections if all subscribers abort before the underlying promise settles
    promise.catch(() => {});
    entry = { promise, controller, subscribers: 0 };
    map.set(key, entry);
  }

  entry.subscribers += 1;
  const activeEntry = entry;

  if (!callerSignal) {
    return activeEntry.promise.finally(() => {
      activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
    });
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false;

    const onAbort = () => {
      if (settled) return;
      settled = true;
      activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
      if (activeEntry.subscribers === 0) {
        activeEntry.controller.abort();
      }
      reject(createAbortError());
    };

    callerSignal.addEventListener('abort', onAbort, { once: true });

    activeEntry.promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        resolve(value);
      },
      (err) => {
        if (settled) return;
        settled = true;
        callerSignal.removeEventListener('abort', onAbort);
        activeEntry.subscribers = Math.max(0, activeEntry.subscribers - 1);
        reject(err);
      }
    );
  });
}

// Hydrate compact climate envelope cache & TTL-backed taxonomy cache once from localStorage
(() => {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEGACY_ENVELOPE_STORAGE_KEY);
    const raw = window.localStorage.getItem(ENVELOPE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, CompactPersistedEnvelope>;
      if (parsed && typeof parsed === 'object') {
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v.u0 === 'number' && typeof v.u1 === 'number' && Array.isArray(v.pk)) {
            compactEnvelopeCache.set(k, v);
          }
        }
      }
    }
  } catch {
    // ignore corrupted storage
  }

  try {
    const rawTax = window.localStorage.getItem(TAXONOMY_STORAGE_KEY);
    if (!rawTax) return;
    const parsed = JSON.parse(rawTax) as Partial<PersistedTaxonomyStore>;
    const now = Date.now();
    const isFresh = (ts: unknown): ts is number =>
      typeof ts === 'number' && now - ts >= 0 && now - ts < TAXONOMY_CACHE_TTL_MS;

    if (parsed.children && typeof parsed.children === 'object') {
      for (const [k, v] of Object.entries(parsed.children)) {
        if (v && isFresh(v.ts) && Array.isArray(v.items) && typeof v.total === 'number') {
          taxonomyChildrenCache.set(k, { items: v.items, total: v.total, ts: v.ts });
        }
      }
    }
    if (parsed.childCounts && typeof parsed.childCounts === 'object') {
      for (const [k, v] of Object.entries(parsed.childCounts)) {
        if (v && isFresh(v.ts) && v.counts && typeof v.counts === 'object') {
          const m = new Map<string, number>();
          for (const [name, cnt] of Object.entries(v.counts)) {
            if (typeof cnt === 'number' && cnt > 0) m.set(name, cnt);
          }
          gbifChildCountsCache.set(k, { counts: m, ts: v.ts });
        }
      }
    }
    if (parsed.resolved && typeof parsed.resolved === 'object') {
      for (const [k, v] of Object.entries(parsed.resolved)) {
        if (v && isFresh(v.ts) && (v.node === null || typeof v.node === 'object')) {
          resolvedTaxonByNameCache.set(k, { node: v.node, ts: v.ts });
        }
      }
    }
    if (parsed.gbifKeys && typeof parsed.gbifKeys === 'object') {
      for (const [k, v] of Object.entries(parsed.gbifKeys)) {
        if (v && isFresh(v.ts) && (v.key === null || typeof v.key === 'number')) {
          gbifTaxonKeyCache.set(k, { key: v.key, ts: v.ts });
        }
      }
    }
  } catch {
    // ignore corrupted storage
  }
})();

let persistTimer: number | null = null;
function schedulePersistEnvelopes() {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    persistTimer = null;
    try {
      const entries = Array.from(compactEnvelopeCache.entries()).slice(-MAX_PERSISTED_ENVELOPES);
      const obj: Record<string, CompactPersistedEnvelope> = {};
      for (const [k, v] of entries) {
        obj[k] = v;
      }
      window.localStorage.setItem(ENVELOPE_STORAGE_KEY, JSON.stringify(obj));
    } catch {
      // ignore quota errors
    }
  }, 1200);
}

let persistTaxonomyTimer: number | null = null;
function schedulePersistTaxonomyCache() {
  if (typeof window === 'undefined') return;
  if (persistTaxonomyTimer !== null) return;
  persistTaxonomyTimer = window.setTimeout(() => {
    persistTaxonomyTimer = null;
    try {
      const store: PersistedTaxonomyStore = {
        children: {},
        childCounts: {},
        resolved: {},
        gbifKeys: {},
      };
      for (const [k, v] of Array.from(taxonomyChildrenCache.entries()).slice(
        -MAX_PERSISTED_TAXONOMY_PAGES
      )) {
        store.children[k] = { ts: v.ts, total: v.total, items: v.items };
      }
      for (const [k, v] of Array.from(gbifChildCountsCache.entries()).slice(
        -MAX_PERSISTED_CHILD_COUNTS
      )) {
        const counts: Record<string, number> = {};
        for (const [name, cnt] of v.counts.entries()) {
          counts[name] = cnt;
        }
        store.childCounts[k] = { ts: v.ts, counts };
      }
      for (const [k, v] of Array.from(resolvedTaxonByNameCache.entries()).slice(
        -MAX_PERSISTED_RESOLVED_TAXA
      )) {
        store.resolved[k] = { ts: v.ts, node: v.node };
      }
      for (const [k, v] of Array.from(gbifTaxonKeyCache.entries()).slice(
        -MAX_PERSISTED_GBIF_KEYS
      )) {
        store.gbifKeys[k] = { ts: v.ts, key: v.key };
      }
      window.localStorage.setItem(TAXONOMY_STORAGE_KEY, JSON.stringify(store));
    } catch {
      // ignore quota errors
    }
  }, 1200);
}

function toFullEnvelope(c: CompactPersistedEnvelope): InferredClimateEnvelope {
  return {
    sampleCount: c.n,
    minUsdaId: c.u0,
    maxUsdaId: c.u1,
    minUsdaCode: (USDA_BY_ID[c.u0]?.code ?? '8a') as UsdaZoneCode,
    maxUsdaCode: (USDA_BY_ID[c.u1]?.code ?? '11a') as UsdaZoneCode,
    preferredKoppenCodes: c.pk,
    tolerableKoppenCodes: c.tk,
    dedupedPoints: [],
    centerLat: c.lat,
    centerLon: c.lon,
  };
}

function titleCase(str: string): string {
  return str.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function mapInatTaxon(t: INatTaxonRaw): GlobalPlantSearchResult {
  const common = t.preferred_common_name ? titleCase(t.preferred_common_name) : t.name;
  return {
    id: `inat-${t.id}`,
    inatId: t.id,
    commonName: common,
    scientificName: t.name,
    rank: t.rank ?? 'species',
    thumbnailUrl: t.default_photo?.square_url,
    mediumImageUrl: t.default_photo?.medium_url,
    imageAttribution: t.default_photo?.attribution,
    wikipediaUrl: t.wikipedia_url,
    observationsCount: t.observations_count ?? 0,
    conservationStatus: t.conservation_status?.status_name,
  };
}

async function resolveGbifTaxonKey(
  scientificName: string,
  signal?: AbortSignal
): Promise<number | null> {
  const clean = scientificName.trim();
  const key = clean.toLowerCase();
  if (key === 'angiospermae') return 7707728; // Tracheophyta in GBIF Backbone
  const cached = gbifTaxonKeyCache.get(key);
  if (cached) return cached.key;

  return shareInFlight(
    inFlightGbifTaxonKey,
    key,
    async (sharedSignal) => {
      try {
        const res = await fetchWithBackoff(
          `https://api.gbif.org/v1/species/match?name=${encodeURIComponent(clean)}&kingdom=Plantae`,
          { signal: sharedSignal, source: 'gbif', retries: 1 }
        );
        if (!res.ok) return null;
        const json = (await res.json()) as { usageKey?: number; kingdomKey?: number };
        const found =
          typeof json.usageKey === 'number' && (!json.kingdomKey || json.kingdomKey === 6)
            ? json.usageKey
            : null;
        gbifTaxonKeyCache.set(key, { key: found, ts: Date.now() });
        schedulePersistTaxonomyCache();
        return found;
      } catch {
        return null;
      }
    },
    signal
  );
}

/**
 * Fetches accepted species counts for every child taxon under a parent in 2 fast GBIF calls (cached),
 * avoiding extra iNaturalist quota usage.
 */
async function fetchGbifChildSpeciesCounts(
  parentName: string | undefined,
  childRank: BotanicalRank,
  signal?: AbortSignal
): Promise<Map<string, number>> {
  const empty = new Map<string, number>();
  if (!parentName) return empty;
  const cacheKey = `${parentName.toLowerCase()}:${childRank}`;
  const cached = gbifChildCountsCache.get(cacheKey);
  if (cached) return cached.counts;

  return shareInFlight(
    inFlightGbifChildCounts,
    cacheKey,
    async (sharedSignal) => {
      const parentKey = await resolveGbifTaxonKey(parentName, sharedSignal);
      if (!parentKey) return empty;

      const gbifRank = childRank.toUpperCase();
      try {
        const [childrenRes, facetRes] = await Promise.all([
          fetchWithBackoff(
            `https://api.gbif.org/v1/species/search?datasetKey=${GBIF_BACKBONE_KEY}&highertaxon_key=${parentKey}&rank=${gbifRank}&status=ACCEPTED&limit=300`,
            { signal: sharedSignal, source: 'gbif', retries: 1 }
          ),
          fetchWithBackoff(
            `https://api.gbif.org/v1/species/search?datasetKey=${GBIF_BACKBONE_KEY}&highertaxon_key=${parentKey}&rank=SPECIES&status=ACCEPTED&facet=highertaxon_key&facetLimit=500&limit=0`,
            { signal: sharedSignal, source: 'gbif', retries: 1 }
          ),
        ]);

        const facetCounts = new Map<number, number>();
        if (facetRes.ok) {
          const fJson = (await facetRes.json()) as {
            facets?: Array<{ counts?: Array<{ name?: string; count?: number }> }>;
          };
          for (const entry of fJson.facets?.[0]?.counts ?? []) {
            const k = Number(entry.name);
            if (Number.isFinite(k) && typeof entry.count === 'number') {
              facetCounts.set(k, entry.count);
            }
          }
        }

        const byName = new Map<string, number>();
        if (childrenRes.ok) {
          const cJson = (await childrenRes.json()) as {
            results?: Array<{ key?: number; canonicalName?: string; numDescendants?: number }>;
          };
          for (const child of cJson.results ?? []) {
            const name = child.canonicalName?.toLowerCase();
            if (!name || typeof child.key !== 'number') continue;
            const exactSpecies = facetCounts.get(child.key);
            if (typeof exactSpecies === 'number' && exactSpecies > 0) {
              byName.set(name, exactSpecies);
            } else if (typeof child.numDescendants === 'number' && child.numDescendants > 0) {
              byName.set(name, child.numDescendants);
            }
          }
        }

        if (byName.size > 0) {
          gbifChildCountsCache.set(cacheKey, { counts: byName, ts: Date.now() });
          schedulePersistTaxonomyCache();
        }
        return byName;
      } catch {
        return empty;
      }
    },
    signal
  );
}

/**
 * Fetches official child taxa at the next botanical rank (class -> order -> family -> genus)
 * directly from iNaturalist's APG IV / PPG I taxonomy tree, ordered by observations_count,
 * enriched in parallel with accepted GBIF species counts.
 */
export async function fetchBotanicalChildren(
  parentId: number,
  childRank: BotanicalRank,
  options?: { parentName?: string; page?: number; perPage?: number; signal?: AbortSignal }
): Promise<{ items: BotanicalTaxonNode[]; total: number; hasMore: boolean }> {
  const page = options?.page ?? 1;
  const perPage = options?.perPage ?? 18;
  const cacheKey = `${parentId}:${childRank}:${page}:${perPage}`;

  const cached = taxonomyChildrenCache.get(cacheKey);
  if (cached) {
    return {
      items: cached.items,
      total: cached.total,
      hasMore: page * perPage < cached.total,
    };
  }

  const fetched = await shareInFlight(
    inFlightTaxonomyChildren,
    cacheKey,
    async (sharedSignal) => {
      const params = new URLSearchParams({
        taxon_id: String(parentId),
        rank: childRank,
        is_active: 'true',
        order_by: 'observations_count',
        page: String(page),
        per_page: String(perPage),
      });

      const [res, speciesCounts] = await Promise.all([
        fetchWithBackoff(`https://api.inaturalist.org/v1/taxa?${params.toString()}`, {
          signal: sharedSignal,
          source: 'inat',
          retries: 1,
        }),
        fetchGbifChildSpeciesCounts(options?.parentName, childRank, sharedSignal),
      ]);

      if (!res.ok) {
        throw new Error(`Unable to load ${childRank} list (HTTP ${res.status})`);
      }

      const json = (await res.json()) as {
        total_results?: number;
        results?: INatTaxonRaw[];
      };

      const nextRank = getNextBotanicalRank(childRank);
      const items: BotanicalTaxonNode[] = (json.results ?? []).filter(isPlantaeTaxon).map((t) => ({
        id: t.id,
        name: t.name,
        commonName: t.preferred_common_name ? titleCase(t.preferred_common_name) : t.name,
        rank: childRank,
        childRank: nextRank,
        speciesCount: speciesCounts.get(t.name.toLowerCase()),
      }));

      const total = json.total_results ?? items.length;
      taxonomyChildrenCache.set(cacheKey, { items, total, ts: Date.now() });
      schedulePersistTaxonomyCache();
      return { items, total };
    },
    options?.signal
  );

  return {
    items: fetched.items,
    total: fetched.total,
    hasMore: page * perPage < fetched.total,
  };
}

/**
 * Resolves a botanical family, genus, or order scientific name to its official
 * iNaturalist BotanicalTaxonNode (cached) for click-to-browse relatives.
 */
export async function resolveBotanicalTaxonByName(
  scientificName: string,
  rank: 'order' | 'family' | 'genus',
  signal?: AbortSignal
): Promise<BotanicalTaxonNode | null> {
  const clean = scientificName.trim();
  if (!clean) return null;
  const cacheKey = `${rank}:${clean.toLowerCase()}`;
  const cached = resolvedTaxonByNameCache.get(cacheKey);
  if (cached) {
    return cached.node;
  }

  return shareInFlight(
    inFlightResolvedTaxon,
    cacheKey,
    async (sharedSignal) => {
      const params = new URLSearchParams({
        q: clean,
        rank,
        taxon_id: String(PLANTAE_ROOT_TAXON.id),
        is_active: 'true',
        per_page: '6',
      });

      const [res, gbifKey] = await Promise.all([
        fetchWithBackoff(`https://api.inaturalist.org/v1/taxa?${params.toString()}`, {
          signal: sharedSignal,
          source: 'inat',
          retries: 1,
        }),
        resolveGbifTaxonKey(clean, sharedSignal),
      ]);
      if (!res.ok) return null;

      const json = (await res.json()) as { results?: INatTaxonRaw[] };
      const plantResults = (json.results ?? []).filter(isPlantaeTaxon);
      const exact =
        plantResults.find((t) => t.name.toLowerCase() === clean.toLowerCase()) ?? plantResults[0];
      if (!exact) {
        resolvedTaxonByNameCache.set(cacheKey, { node: null, ts: Date.now() });
        schedulePersistTaxonomyCache();
        return null;
      }

      let speciesCount: number | undefined;
      if (gbifKey) {
        try {
          const spRes = await fetchWithBackoff(
            `https://api.gbif.org/v1/species/search?datasetKey=${GBIF_BACKBONE_KEY}&highertaxon_key=${gbifKey}&rank=SPECIES&status=ACCEPTED&limit=0`,
            { signal: sharedSignal, source: 'gbif', retries: 1 }
          );
          if (spRes.ok) {
            const spJson = (await spRes.json()) as { count?: number };
            if (typeof spJson.count === 'number' && spJson.count > 0) {
              speciesCount = spJson.count;
            }
          }
        } catch {
          // non-fatal
        }
      }

      const node: BotanicalTaxonNode = {
        id: exact.id,
        name: exact.name,
        commonName: exact.preferred_common_name ? titleCase(exact.preferred_common_name) : exact.name,
        rank,
        childRank: getNextBotanicalRank(rank),
        speciesCount,
      };
      resolvedTaxonByNameCache.set(cacheKey, { node, ts: Date.now() });
      schedulePersistTaxonomyCache();
      return node;
    },
    signal
  );
}

/** Extra ecological hotspots ensuring every Köppen & USDA zone has a rich sampling anchor */
const ECOLOGICAL_ANCHORS: Array<{ lat: number; lon: number }> = [
  { lat: -33.99, lon: 18.43 }, // Cape Town (Csb)
  { lat: -33.6, lon: 19.0 },   // Paarl/Winelands (Csa)
  { lat: -29.66, lon: 17.88 }, // Namaqualand (BWk)
  { lat: -28.45, lon: 21.26 }, // Upington (BWh)
  { lat: -24.99, lon: 31.59 }, // Kruger / Lowveld (BSh)
  { lat: -26.20, lon: 28.05 }, // Johannesburg (Cwb)
  { lat: -34.04, lon: 23.05 }, // Knysna (Cfb)
  { lat: -29.86, lon: 31.02 }, // Durban (Cfa)
  { lat: 37.77, lon: -122.42 }, // San Francisco (Csb)
  { lat: 32.22, lon: -110.97 }, // Tucson Sonoran (BSh/BWh)
  { lat: 36.11, lon: -115.17 }, // Mojave (BWh)
  { lat: 38.72, lon: -9.14 },  // Lisbon (Csa)
  { lat: 41.90, lon: 12.50 },  // Rome (Csa)
  { lat: 51.48, lon: -0.29 },  // London (Cfb)
  { lat: 47.37, lon: 8.54 },   // Zurich (Cfb/Dfb)
  { lat: 46.55, lon: 7.98 },   // Swiss Alps (ET/Dfc)
  { lat: 59.33, lon: 18.07 },  // Stockholm (Dfb)
  { lat: 64.15, lon: -21.94 }, // Reykjavik (Cfc/ET)
  { lat: 69.65, lon: 18.96 },  // Tromso (Dfc/ET)
  { lat: 64.84, lon: -147.72 }, // Fairbanks (Dfc)
  { lat: 62.04, lon: 129.68 }, // Yakutsk (Dfd)
  { lat: 44.98, lon: -93.27 }, // Minneapolis (Dfa)
  { lat: 39.74, lon: -104.99 }, // Denver (BSk)
  { lat: 35.68, lon: 139.69 }, // Tokyo (Cfa)
  { lat: 39.90, lon: 116.41 }, // Beijing (Dwa)
  { lat: 45.75, lon: 126.63 }, // Harbin (Dwa/Dwb)
  { lat: 25.04, lon: 102.71 }, // Kunming (Cwb)
  { lat: 1.35, lon: 103.82 },  // Singapore (Af)
  { lat: -3.12, lon: -60.02 }, // Manaus (Am/Af)
  { lat: 13.76, lon: 100.50 }, // Bangkok (Aw)
  { lat: 19.08, lon: 72.88 },  // Mumbai (Am)
  { lat: 25.76, lon: -80.19 }, // Miami (Am/Aw)
  { lat: 21.31, lon: -157.86 }, // Honolulu (As)
  { lat: -16.50, lon: -68.15 }, // La Paz (Cwc/ET)
  { lat: -33.45, lon: -70.67 }, // Santiago (Csb/BSk)
  { lat: -54.80, lon: -68.30 }, // Ushuaia (Cfc/ET)
  { lat: -31.95, lon: 115.86 }, // Perth (Csa)
  { lat: -33.87, lon: 151.21 }, // Sydney (Cfa)
  { lat: -23.70, lon: 133.88 }, // Alice Springs (BWh)
  { lat: -1.29, lon: 36.82 },  // Nairobi (Cwb)
  { lat: 43.24, lon: 76.89 },  // Almaty (Dfa/BSk)
  { lat: 41.30, lon: 69.24 },  // Tashkent (Csa/Dsa)
  { lat: 38.56, lon: 68.78 },  // Dushanbe (Dsa/Dsb)
  { lat: 40.18, lon: 44.51 },  // Yerevan (BSk/Dfa)
  { lat: 36.80, lon: -119.40 }, // Sierra/Central Valley (Csa/Dsb)
  { lat: 44.06, lon: -121.31 }, // Bend Oregon (Dsb/Csb)
];

interface ZoneSampleCircle {
  zoneId: number;
  lat: number;
  lng: number;
  radiusKm: number;
}

const zoneSampleCache = new WeakMap<ClimateAtlasDataset, Map<string, ZoneSampleCircle[]>>();

function countMatchingNeighborhood(
  grid: Uint8Array,
  gx: number,
  gy: number,
  zoneId: number
): number {
  let count = 0;
  for (let dy = -1; dy <= 1; dy++) {
    const ny = gy + dy;
    if (ny < 0 || ny >= GRID_H) continue;
    const rowOff = ny * GRID_W;
    for (let dx = -1; dx <= 1; dx++) {
      const nx = (gx + dx + GRID_W) % GRID_W;
      if (grid[rowOff + nx] === zoneId) count++;
    }
  }
  return count;
}

/**
 * Finds up to `maxCircles` geographically diverse, tight interior sampling circles
 * strictly inside a specific Köppen or USDA zone so multiple continents/regions are
 * represented without neighboring zones bleeding in.
 */
function findSampleCirclesForZone(
  dataset: ClimateAtlasDataset,
  mode: ClimateLayerMode,
  zoneId: number,
  maxCircles = 3
): ZoneSampleCircle[] {
  let cache = zoneSampleCache.get(dataset);
  if (!cache) {
    cache = new Map();
    zoneSampleCache.set(dataset, cache);
  }
  const key = `${mode}:${zoneId}`;
  const cached = cache.get(key);
  if (cached) return cached.slice(0, maxCircles);

  const grid = mode === 'koppen' ? dataset.koppenGrid : dataset.usdaGrid;

  // 1. Gather all biodiversity-rich anchors inside this zone and rank by 3x3 interior purity
  const candidates = [
    ...ECOLOGICAL_ANCHORS,
    ...REFERENCE_CITIES.map((c) => ({ lat: c.lat, lon: c.lon })),
  ];

  const scored: Array<{ lat: number; lon: number; purity: number }> = [];
  for (const pt of candidates) {
    const gx = Math.min(GRID_W - 1, Math.max(0, Math.floor((pt.lon + 180) * 4)));
    const gy = Math.min(GRID_H - 1, Math.max(0, Math.floor((90 - pt.lat) * 4)));
    if (grid[gy * GRID_W + gx] !== zoneId) continue;

    const purity = countMatchingNeighborhood(grid, gx, gy, zoneId);
    scored.push({ lat: pt.lat, lon: pt.lon, purity });
  }

  scored.sort((a, b) => b.purity - a.purity);

  const picked: ZoneSampleCircle[] = [];
  for (const pt of scored) {
    if (picked.length >= 3) break;
    // Keep sampling circles geographically spread out (at least ~12° apart)
    const tooClose = picked.some(
      (p) => Math.abs(p.lat - pt.lat) < 10 && Math.abs(p.lng - pt.lon) < 12
    );
    if (tooClose) continue;
    picked.push({
      zoneId,
      lat: pt.lat,
      lng: pt.lon,
      radiusKm: pt.purity >= 7 ? 32 : 20,
    });
  }

  if (picked.length > 0) {
    cache.set(key, picked);
    return picked.slice(0, maxCircles);
  }

  // 2. Fallback: scan the 0.25° global grid for an interior land cell matching this zoneId
  let bestLat = 0;
  let bestLon = 0;
  let bestPurity = -1;

  for (let gy = 8; gy < GRID_H - 8; gy += 2) {
    const rowOff = gy * GRID_W;
    for (let gx = 4; gx < GRID_W - 4; gx += 2) {
      if (grid[rowOff + gx] !== zoneId) continue;
      const purity = countMatchingNeighborhood(grid, gx, gy, zoneId);
      if (purity > bestPurity) {
        bestPurity = purity;
        bestLat = 90 - (gy + 0.5) / 4;
        bestLon = (gx + 0.5) / 4 - 180;
        if (purity === 9) break;
      }
    }
    if (bestPurity === 9) break;
  }

  if (bestPurity >= 0) {
    const fallback: ZoneSampleCircle[] = [
      {
        zoneId,
        lat: bestLat,
        lng: bestLon,
        radiusKm: bestPurity >= 7 ? 55 : 30,
      },
    ];
    cache.set(key, fallback);
    return fallback.slice(0, maxCircles);
  }

  cache.set(key, []);
  return [];
}

function buildGbifOccurrenceBase(item: { scientificName: string; gbifKey?: number }): string {
  const taxonQuery = item.gbifKey
    ? `taxonKey=${item.gbifKey}`
    : `scientificName=${encodeURIComponent(item.scientificName)}&kingdomKey=6`;
  return `https://api.gbif.org/v1/occurrence/search?${taxonQuery}&hasCoordinate=true&hasGeospatialIssue=false&occurrenceStatus=PRESENT&${WILD_BASIS_OF_RECORD_QUERY}`;
}

/**
 * Fetches exact total wild & naturalized GBIF sighting counts per country (100% of GBIF records)
 * in a single lightweight facet request and anchors each country to its mainland centroid.
 */
async function fetchGbifCountrySightings(
  item: { scientificName: string; gbifKey?: number },
  dataset: ClimateAtlasDataset,
  signal?: AbortSignal
): Promise<{ totalCount: number; clusters: CountrySightingCluster[] }> {
  const cacheKey = item.gbifKey ? `k:${item.gbifKey}` : `n:${item.scientificName.toLowerCase()}`;
  const cached = countrySightingsCache.get(cacheKey);
  if (cached) return cached;

  return shareInFlight(
    inFlightCountrySightings,
    cacheKey,
    async (sharedSignal) => {
      try {
        const url = `${buildGbifOccurrenceBase(item)}&facet=country&facetLimit=250&limit=0`;
        const res = await fetchWithBackoff(url, {
          signal: sharedSignal,
          source: 'gbif',
          retries: 1,
        });
        if (!res.ok) return { totalCount: 0, clusters: [] };

        const json = (await res.json()) as {
          count?: number;
          facets?: Array<{ field?: string; counts?: Array<{ name?: string; count?: number }> }>;
        };
        const rawCounts = json.facets?.[0]?.counts ?? [];
        const clusters: CountrySightingCluster[] = [];
        let facetSum = 0;

        for (const entry of rawCounts) {
          const code = entry.name?.trim().toUpperCase();
          const count = entry.count ?? 0;
          if (!code || count <= 0) continue;
          facetSum += count;
          const anchor = getCountryAnchor(dataset, code);
          if (!anchor) continue;
          clusters.push({
            countryCode: code,
            countryName: anchor.name,
            count,
            lat: anchor.lat,
            lon: anchor.lon,
          });
        }

        clusters.sort((a, b) => b.count - a.count);
        const result = {
          totalCount: Math.max(json.count ?? 0, facetSum),
          clusters,
        };
        if (!sharedSignal.aborted && clusters.length > 0) {
          countrySightingsCache.set(cacheKey, result);
        }
        return result;
      } catch {
        return { totalCount: 0, clusters: [] };
      }
    },
    signal
  );
}

/**
 * Picks up to `maxCountries` geographically spread countries that were underrepresented
 * in the initial unstratified GBIF sample so dense reporting hubs (e.g. Waarneming.nl)
 * never skew a species' modeled global climate range.
 */
export function selectStratifiedSupplementCountries(
  clusters: CountrySightingCluster[],
  sampledCounts: Map<string, number>,
  maxCountries = 6
): CountrySightingCluster[] {
  const candidates = clusters.filter(
    (c) => c.count >= 3 && (sampledCounts.get(c.countryCode) ?? 0) < 6
  );
  if (candidates.length === 0) return [];

  // Seed occupied anchors with countries already well-represented in the initial sample
  const occupied: Array<{ lat: number; lon: number }> = clusters
    .filter((c) => (sampledCounts.get(c.countryCode) ?? 0) >= 6)
    .map((c) => ({ lat: c.lat, lon: c.lon }));

  const isTooClose = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): boolean => {
    const midLatRad = (((a.lat + b.lat) / 2) * Math.PI) / 180;
    const dLat = a.lat - b.lat;
    const dLon = (a.lon - b.lon) * Math.cos(midLatRad);
    return dLat * dLat + dLon * dLon < 6 * 6; // ~660 km separation in pass 1
  };

  const picked: CountrySightingCluster[] = [];
  // Pass 1: maximize geographic breadth across climates (~660 km separation from hubs & picks)
  for (const cand of candidates) {
    if (picked.length >= maxCountries) break;
    if (occupied.some((p) => isTooClose(p, cand))) continue;
    picked.push(cand);
    occupied.push({ lat: cand.lat, lon: cand.lon });
  }
  // Pass 2: fill any remaining slots by highest count
  if (picked.length < maxCountries) {
    const pickedCodes = new Set(picked.map((p) => p.countryCode));
    for (const cand of candidates) {
      if (picked.length >= maxCountries) break;
      if (!pickedCodes.has(cand.countryCode)) {
        picked.push(cand);
        pickedCodes.add(cand.countryCode);
      }
    }
  }
  return picked;
}

/**
 * On-demand expansion of a single country cluster pin into up to 600 wild & naturalized GBIF
 * sightings inside that country (deduplicated onto ~0.04° / ~4 km cells for crisp 60fps rendering).
 */
export async function fetchCountryWildSightings(
  plant: { scientificName: string; gbifKey?: number },
  countryCode: string,
  signal?: AbortSignal
): Promise<CountrySightingsExpansion> {
  const code = countryCode.trim().toUpperCase();
  const cacheKey = `${plant.gbifKey ?? plant.scientificName.toLowerCase()}:${code}`;
  const cached = countryExpandedSightingsCache.get(cacheKey);
  if (cached) return cached;

  return shareInFlight(
    inFlightCountryExpansion,
    cacheKey,
    async (sharedSignal) => {
      const base = `${buildGbifOccurrenceBase(plant)}&country=${encodeURIComponent(code)}`;
      const page1Res = await fetchWithBackoff(`${base}&limit=300&offset=0`, {
        signal: sharedSignal,
        source: 'gbif',
        retries: 1,
      });

      const rawRows: Array<{
        key?: number;
        decimalLatitude?: number;
        decimalLongitude?: number;
        basisOfRecord?: string;
      }> = [];
      let totalCount = 0;

      if (page1Res.ok) {
        const json1 = (await page1Res.json()) as {
          count?: number;
          results?: Array<{
            key?: number;
            decimalLatitude?: number;
            decimalLongitude?: number;
            basisOfRecord?: string;
          }>;
        };
        totalCount = json1.count ?? 0;
        rawRows.push(...(json1.results ?? []));
      }

      // Fetch a second 300-row page for dense countries so regional spread is well represented
      if (totalCount > 300 && !sharedSignal.aborted) {
        try {
          const page2Res = await fetchWithBackoff(`${base}&limit=300&offset=300`, {
            signal: sharedSignal,
            source: 'gbif',
            retries: 1,
          });
          if (page2Res.ok) {
            const json2 = (await page2Res.json()) as {
              results?: Array<{
                key?: number;
                decimalLatitude?: number;
                decimalLongitude?: number;
                basisOfRecord?: string;
              }>;
            };
            rawRows.push(...(json2.results ?? []));
          }
        } catch {
          // keep page 1 rows
        }
      }

      const cellSeen = new Set<string>();
      const points: WildObservationPoint[] = [];
      for (const r of rawRows) {
        if (r.basisOfRecord === 'LIVING_SPECIMEN' || r.basisOfRecord === 'FOSSIL_SPECIMEN') {
          continue;
        }
        if (typeof r.decimalLatitude !== 'number' || typeof r.decimalLongitude !== 'number') {
          continue;
        }
        // Deduplicate to ~0.04° (~4 km) so dense areas stay crisp without overplotting
        const cellKey = `${Math.round(r.decimalLatitude * 25)},${Math.round(r.decimalLongitude * 25)}`;
        if (cellSeen.has(cellKey)) continue;
        cellSeen.add(cellKey);
        points.push({
          lat: r.decimalLatitude,
          lon: r.decimalLongitude,
          gbifKey: typeof r.key === 'number' ? r.key : undefined,
        });
      }

      const expansion: CountrySightingsExpansion = {
        countryCode: code,
        points,
        rawFetched: rawRows.length,
        totalCount: Math.max(totalCount, rawRows.length),
      };
      if (!sharedSignal.aborted && points.length > 0) {
        countryExpandedSightingsCache.set(cacheKey, expansion);
      }
      return expansion;
    },
    signal
  );
}

interface GbifOccurrenceRaw {
  key?: number;
  decimalLatitude?: number;
  decimalLongitude?: number;
  eventDate?: string;
  year?: number;
  month?: number;
  basisOfRecord?: string;
  country?: string;
  stateProvince?: string;
  locality?: string;
  verbatimLocality?: string;
  elevation?: number;
  recordedBy?: string;
  datasetName?: string;
  institutionCode?: string;
  establishmentMeans?: string;
  degreeOfEstablishment?: string;
  coordinateUncertaintyInMeters?: number;
  references?: string;
  media?: Array<{ type?: string; identifier?: string; format?: string }>;
}

export function parseGbifOccurrenceDetail(
  raw: GbifOccurrenceRaw,
  fallbackKey: number
): WildSightingDetail | null {
  const key = typeof raw.key === 'number' ? raw.key : fallbackKey;
  if (typeof raw.decimalLatitude !== 'number' || typeof raw.decimalLongitude !== 'number') {
    return null;
  }

  const imageMedia = raw.media?.find(
    (m) =>
      typeof m.identifier === 'string' &&
      /^https?:\/\//i.test(m.identifier) &&
      (!m.type || m.type === 'StillImage' || (m.format && m.format.startsWith('image/')))
  );

  const referenceUrl =
    typeof raw.references === 'string' && /^https?:\/\//i.test(raw.references.trim())
      ? raw.references.trim()
      : undefined;

  return {
    gbifKey: key,
    lat: raw.decimalLatitude,
    lon: raw.decimalLongitude,
    eventDate: raw.eventDate?.trim() || undefined,
    year: typeof raw.year === 'number' ? raw.year : undefined,
    month: typeof raw.month === 'number' ? raw.month : undefined,
    basisOfRecord: raw.basisOfRecord?.trim() || undefined,
    country: raw.country?.trim() || undefined,
    stateProvince: raw.stateProvince?.trim() || undefined,
    locality: raw.locality?.trim() || raw.verbatimLocality?.trim() || undefined,
    elevation: typeof raw.elevation === 'number' ? raw.elevation : undefined,
    recordedBy: raw.recordedBy?.trim() || undefined,
    datasetName: raw.datasetName?.trim() || undefined,
    institutionCode: raw.institutionCode?.trim() || undefined,
    establishmentMeans: raw.establishmentMeans?.trim() || undefined,
    degreeOfEstablishment: raw.degreeOfEstablishment?.trim() || undefined,
    coordinateUncertaintyInMeters:
      typeof raw.coordinateUncertaintyInMeters === 'number'
        ? raw.coordinateUncertaintyInMeters
        : undefined,
    photoUrl: imageMedia?.identifier,
    referenceUrl,
    gbifUrl: `https://www.gbif.org/occurrence/${key}`,
  };
}

/**
 * Lazily fetches full metadata (date, locality, elevation, observer, dataset, field photo,
 * and source link) for a single clicked GBIF sighting on demand.
 */
export async function fetchGbifOccurrenceDetail(
  gbifKey: number,
  signal?: AbortSignal
): Promise<WildSightingDetail | null> {
  const cached = occurrenceDetailCache.get(gbifKey);
  if (cached) return cached;

  return shareInFlight(
    inFlightOccurrenceDetail,
    String(gbifKey),
    async (sharedSignal) => {
      try {
        const res = await fetchWithBackoff(`https://api.gbif.org/v1/occurrence/${gbifKey}`, {
          signal: sharedSignal,
          source: 'gbif',
          retries: 1,
        });
        if (!res.ok) return null;
        const json = (await res.json()) as GbifOccurrenceRaw;
        const detail = parseGbifOccurrenceDetail(json, gbifKey);
        if (detail && !sharedSignal.aborted) {
          occurrenceDetailCache.set(gbifKey, detail);
        }
        return detail;
      } catch {
        return null;
      }
    },
    signal
  );
}

/**
 * Fetches wild georeferenced coordinates (GBIF + iNaturalist fallback) and computes the
 * exact empirical USDA & Köppen climate envelope (8th–92nd percentile).
 * When `stratifyCountries` is enabled (used for plant monographs), also fetches the full
 * GBIF country facet and supplements underrepresented countries to prevent regional reporting bias.
 */
async function getOrInferClimateEnvelope(
  item: { scientificName: string; inatId?: number; gbifKey?: number },
  dataset: ClimateAtlasDataset,
  signal?: AbortSignal,
  options?: { needCoordinates?: boolean; stratifyCountries?: boolean }
): Promise<InferredClimateEnvelope> {
  const cacheKey = item.scientificName.toLowerCase();
  const needStratify = options?.stratifyCountries ?? false;
  const cachedFull = envelopeCache.get(cacheKey);
  if (cachedFull && (!needStratify || cachedFull.stratified)) return cachedFull;

  if (!options?.needCoordinates && !needStratify) {
    const cachedCompact = compactEnvelopeCache.get(cacheKey);
    if (cachedCompact) return toFullEnvelope(cachedCompact);
  }

  return shareInFlight(
    inFlightEnvelope,
    `${cacheKey}:${needStratify ? 'strat' : 'base'}`,
    async (sharedSignal) => {
      const rawPoints: WildObservationPoint[] = [];
      const sampledCountryCounts = new Map<string, number>();
      const gbifLimit = 120;
      const gbifBase = buildGbifOccurrenceBase(item);

      // 1. Primary: GBIF occurrence search (+ parallel full country facet when hydrating a monograph)
      const countryFacetPromise = needStratify
        ? fetchGbifCountrySightings(item, dataset, sharedSignal)
        : Promise.resolve<{ totalCount: number; clusters: CountrySightingCluster[] } | null>(null);

      const initialFetchPromise = (async () => {
        try {
          const occRes = await fetchWithBackoff(`${gbifBase}&limit=${gbifLimit}`, {
            signal: sharedSignal,
            source: 'gbif',
            retries: 1,
          });
          if (occRes.ok) {
            const occJson = (await occRes.json()) as {
              results?: Array<{
                key?: number;
                decimalLatitude?: number;
                decimalLongitude?: number;
                basisOfRecord?: string;
                countryCode?: string;
              }>;
            };
            for (const r of occJson.results ?? []) {
              if (r.basisOfRecord === 'LIVING_SPECIMEN' || r.basisOfRecord === 'FOSSIL_SPECIMEN') {
                continue;
              }
              if (typeof r.decimalLatitude === 'number' && typeof r.decimalLongitude === 'number') {
                rawPoints.push({
                  lat: r.decimalLatitude,
                  lon: r.decimalLongitude,
                  gbifKey: typeof r.key === 'number' ? r.key : undefined,
                });
                if (r.countryCode) {
                  const cc = r.countryCode.toUpperCase();
                  sampledCountryCounts.set(cc, (sampledCountryCounts.get(cc) ?? 0) + 1);
                }
              }
            }
          }
        } catch {
          // Fallback below
        }
      })();

      const [countryFacet] = await Promise.all([countryFacetPromise, initialFetchPromise]);

      // 1b. Geographically stratified multi-country supplement so high-density reporting hubs
      //     (e.g. Waarneming.nl in NL or Artportalen in SE) don't skew the climate envelope
      if (needStratify && countryFacet && countryFacet.clusters.length > 1 && !sharedSignal.aborted) {
        const supplementCountries = selectStratifiedSupplementCountries(
          countryFacet.clusters,
          sampledCountryCounts,
          6
        );
        if (supplementCountries.length > 0) {
          await Promise.all(
            supplementCountries.map(async (cluster) => {
              try {
                const res = await fetchWithBackoff(
                  `${gbifBase}&country=${encodeURIComponent(cluster.countryCode)}&limit=25`,
                  { signal: sharedSignal, source: 'gbif', retries: 0 }
                );
                if (!res.ok) return;
                const json = (await res.json()) as {
                  results?: Array<{
                    key?: number;
                    decimalLatitude?: number;
                    decimalLongitude?: number;
                    basisOfRecord?: string;
                  }>;
                };
                for (const r of json.results ?? []) {
                  if (
                    r.basisOfRecord === 'LIVING_SPECIMEN' ||
                    r.basisOfRecord === 'FOSSIL_SPECIMEN'
                  ) {
                    continue;
                  }
                  if (
                    typeof r.decimalLatitude === 'number' &&
                    typeof r.decimalLongitude === 'number'
                  ) {
                    rawPoints.push({
                      lat: r.decimalLatitude,
                      lon: r.decimalLongitude,
                      gbifKey: typeof r.key === 'number' ? r.key : undefined,
                    });
                  }
                }
              } catch {
                // non-fatal supplement
              }
            })
          );
        }
      }

      // 2. Only fall back to slower iNaturalist observations if GBIF had very few points (< 8)
      if (rawPoints.length < 8 && item.inatId && !sharedSignal.aborted) {
        try {
          const inatObsRes = await fetchWithBackoff(
            `https://api.inaturalist.org/v1/observations?taxon_id=${item.inatId}&quality_grade=research&geo=true&per_page=80`,
            {
              signal: sharedSignal,
              source: 'inat',
              retries: 0,
              allowFastSkipOnCooldown: true,
            }
          );
          if (inatObsRes.ok) {
            const inatObsJson = (await inatObsRes.json()) as {
              results?: Array<{ geojson?: { coordinates?: [number, number] } }>;
            };
            for (const obs of inatObsJson.results ?? []) {
              const coords = obs.geojson?.coordinates;
              if (coords && coords.length === 2) {
                rawPoints.push({ lat: coords[1], lon: coords[0] });
              }
            }
          }
        } catch {
          // ignore
        }
      }

      // Deduplicate onto 0.25° climate cells
      const cellSeen = new Set<string>();
      const dedupedPoints: WildObservationPoint[] = [];
      const usdaSamples: number[] = [];
      const koppenCounts = new Map<KoppenCode, number>();

      for (const pt of rawPoints) {
        const cellKey = `${Math.round(pt.lat * 4)},${Math.round(pt.lon * 4)}`;
        if (cellSeen.has(cellKey)) continue;
        cellSeen.add(cellKey);

        const climate = getClimateAt(dataset, pt.lat, pt.lon, {
          includeCountry: false,
          snapCoastal: true,
        });
        if (!climate) continue;

        dedupedPoints.push(pt);
        usdaSamples.push(climate.usda.id);
        koppenCounts.set(climate.koppen.code, (koppenCounts.get(climate.koppen.code) ?? 0) + 1);
      }

      usdaSamples.sort((a, b) => a - b);
      const sampleCount = usdaSamples.length;

      let minUsdaId = 15;
      let maxUsdaId = 21;
      let preferredKoppenCodes: KoppenCode[] = [];
      let tolerableKoppenCodes: KoppenCode[] = [];

      if (sampleCount > 0) {
        const pLow = usdaSamples[Math.floor(sampleCount * 0.08)];
        const pHigh = usdaSamples[Math.min(sampleCount - 1, Math.floor(sampleCount * 0.92))];
        minUsdaId = Math.max(1, pLow);
        maxUsdaId = Math.min(26, Math.max(minUsdaId, pHigh));

        const sortedKoppen = Array.from(koppenCounts.entries()).sort((a, b) => b[1] - a[1]);
        // Never allow a single stray/border observation (count === 1) to add a Köppen zone
        const minZoneCells = sampleCount >= 20 ? 3 : 2;
        preferredKoppenCodes = sortedKoppen
          .filter(
            ([, count], idx) =>
              idx === 0 || (count >= minZoneCells && count / sampleCount >= 0.08)
          )
          .slice(0, 6)
          .map(([code]) => code);
        tolerableKoppenCodes = sortedKoppen
          .filter(
            ([code, count]) =>
              !preferredKoppenCodes.includes(code) &&
              count >= minZoneCells &&
              count / sampleCount >= 0.04
          )
          .slice(0, 5)
          .map(([code]) => code);
      }

      let centerLat = 20;
      let centerLon = 10;
      if (dedupedPoints.length > 0) {
        const lats = dedupedPoints.map((p) => p.lat).sort((a, b) => a - b);
        const lons = dedupedPoints.map((p) => p.lon).sort((a, b) => a - b);
        centerLat = lats[Math.floor(lats.length / 2)];
        centerLon = lons[Math.floor(lons.length / 2)];
      }

      const envelope: InferredClimateEnvelope = {
        sampleCount,
        minUsdaId,
        maxUsdaId,
        minUsdaCode: (USDA_BY_ID[minUsdaId]?.code ?? '8a') as UsdaZoneCode,
        maxUsdaCode: (USDA_BY_ID[maxUsdaId]?.code ?? '11a') as UsdaZoneCode,
        preferredKoppenCodes,
        tolerableKoppenCodes,
        dedupedPoints,
        centerLat,
        centerLon,
        countrySightings: countryFacet?.clusters,
        totalWildSightings: countryFacet?.totalCount,
        stratified: needStratify,
      };

      if (!sharedSignal.aborted) {
        envelopeCache.set(cacheKey, envelope);
        compactEnvelopeCache.set(cacheKey, {
          n: sampleCount,
          u0: minUsdaId,
          u1: maxUsdaId,
          pk: preferredKoppenCodes,
          tk: tolerableKoppenCodes,
          lat: Number(centerLat.toFixed(2)),
          lon: Number(centerLon.toFixed(2)),
        });
        schedulePersistEnvelopes();
      }
      return envelope;
    },
    signal
  );
}

function envelopeMatchesZoneFilter(
  env: InferredClimateEnvelope,
  mode: ClimateLayerMode,
  selectedZoneIds: number[],
  locationFilter?: LocationClimateFilter
): boolean {
  if (env.sampleCount === 0) return false;

  // When filtering for a specific city/location, require BOTH its Köppen climate AND its USDA hardiness
  // so frost-tender tropical/subtropical plants (e.g. Cfb + USDA 10b cycads) never appear in cold Cfb cities!
  if (locationFilter) {
    const inHardiness =
      locationFilter.usdaId >= env.minUsdaId && locationFilter.usdaId <= env.maxUsdaId;
    if (!inHardiness) return false;
    const kCode = KOPPEN_BY_ID[locationFilter.koppenId]?.code;
    if (!kCode) return false;
    return env.preferredKoppenCodes.includes(kCode) || env.tolerableKoppenCodes.includes(kCode);
  }

  if (mode === 'usda') {
    return selectedZoneIds.some((zId) => zId >= env.minUsdaId && zId <= env.maxUsdaId);
  }
  return selectedZoneIds.some((zId) => {
    const code = KOPPEN_BY_ID[zId]?.code;
    if (!code) return false;
    return env.preferredKoppenCodes.includes(code) || env.tolerableKoppenCodes.includes(code);
  });
}

/**
 * Automatic GBIF geographic bounding-box facet fallback for Plantae species around a circle.
 * Guarantees cities/zones always surface rich plant candidates even if iNaturalist rate-limits (HTTP 429).
 */
async function fetchGbifCircleCandidates(
  circle: ZoneSampleCircle,
  page: number,
  limit: number,
  signal?: AbortSignal
): Promise<{ total: number; items: GlobalPlantSearchResult[] }> {
  try {
    const dLat = Math.max(0.25, circle.radiusKm / 111);
    const cosLat = Math.max(0.25, Math.cos((circle.lat * Math.PI) / 180));
    const dLon = Math.max(0.25, circle.radiusKm / (111 * cosLat));
    const minLat = Math.max(-89, circle.lat - dLat).toFixed(3);
    const maxLat = Math.min(89, circle.lat + dLat).toFixed(3);
    const minLon = Math.max(-180, circle.lng - dLon).toFixed(3);
    const maxLon = Math.min(180, circle.lng + dLon).toFixed(3);
    const facetOffset = (page - 1) * limit;

    const url = `https://api.gbif.org/v1/occurrence/search?kingdomKey=6&hasCoordinate=true&hasGeospatialIssue=false&occurrenceStatus=PRESENT&decimalLatitude=${minLat},${maxLat}&decimalLongitude=${minLon},${maxLon}&facet=speciesKey&facetOffset=${facetOffset}&facetLimit=${limit}&limit=0`;
    const res = await fetch(url, { signal });
    if (!res.ok) return { total: 0, items: [] };

    const json = (await res.json()) as {
      count?: number;
      facets?: Array<{ field?: string; counts?: Array<{ name?: string; count?: number }> }>;
    };
    const counts = json.facets?.[0]?.counts ?? [];
    if (counts.length === 0) return { total: 0, items: [] };

    const resolved = await Promise.all(
      counts.map(async (entry): Promise<GlobalPlantSearchResult | null> => {
        const key = Number(entry.name);
        if (!Number.isFinite(key) || key <= 0) return null;
        if (gbifSpeciesMetaCache.has(key)) {
          const cached = gbifSpeciesMetaCache.get(key);
          return cached ? { ...cached, observationsCount: entry.count ?? cached.observationsCount } : null;
        }
        try {
          const spRes = await fetch(`https://api.gbif.org/v1/species/${key}`, { signal });
          if (!spRes.ok) return null;
          const sp = (await spRes.json()) as GbifSpeciesRaw & {
            vernacularName?: string;
            rank?: string;
          };
          if (!isPlantaeGbif(sp)) {
            gbifSpeciesMetaCache.set(key, null);
            return null;
          }
          const sci = sp.canonicalName ?? sp.scientificName;
          if (!sci || (sp.rank && sp.rank !== 'SPECIES')) {
            gbifSpeciesMetaCache.set(key, null);
            return null;
          }
          const mapped: GlobalPlantSearchResult = {
            id: `gbif-${sp.nubKey ?? key}`,
            gbifKey: sp.nubKey ?? key,
            commonName: sp.vernacularName ? titleCase(sp.vernacularName) : sci,
            scientificName: sci,
            rank: 'species',
            observationsCount: entry.count ?? 0,
            family: sp.family,
          };
          gbifSpeciesMetaCache.set(key, mapped);
          return mapped;
        } catch {
          return null;
        }
      })
    );

    const items = resolved.filter((x): x is GlobalPlantSearchResult => x !== null);
    return { total: Math.max(items.length, counts.length >= limit ? (page + 1) * limit : facetOffset + items.length), items };
  } catch {
    return { total: 0, items: [] };
  }
}

/**
 * Searches ALL ~400,000+ known plant species on Earth, strictly filtered to species whose
 * empirical USDA / Köppen climate envelope overlaps the user's selected zone(s) or city.
 * Supports progressive streaming via `onProgress` so verified plants appear in ~0.5s!
 */
export async function searchAllEarthPlants(
  query: string,
  options?: {
    taxonId?: number;
    page?: number;
    perPage?: number;
    excludeIds?: ReadonlySet<string>;
    signal?: AbortSignal;
    onProgress?: (partialResults: GlobalPlantSearchResult[], totalResults: number) => void;
    zoneFilter?: {
      dataset: ClimateAtlasDataset;
      mode: ClimateLayerMode;
      zoneIds: number[];
      locationFilter?: LocationClimateFilter;
    };
  }
): Promise<{ results: GlobalPlantSearchResult[]; totalResults: number; hasMore: boolean }> {
  const trimmed = query.trim();
  const page = options?.page ?? 1;
  const perPage = options?.perPage ?? 20;
  const excludeIds = options?.excludeIds;
  const signal = options?.signal;
  const zoneFilter = options?.zoneFilter;
  const activeTaxonId = options?.taxonId ?? PLANTAE_ROOT_TAXON.id;

  // Zone-filtered mode:
  //  - If user typed a search query (`trimmed`), search ALL matching taxa globally first,
  //    then strictly verify each match against the selected zones (so any matching species on
  //    Earth like "Verbascum thapsus" is found if its climate range overlaps the selected zones).
  //  - If browsing with no search query, sample strict interior circles of the selected zones
  //    and strictly verify each candidate's climate range.
  if (zoneFilter && zoneFilter.zoneIds.length > 0) {
    let candidates: GlobalPlantSearchResult[] = [];
    let rawTotal = 0;
    let hasMoreRaw = false;

    if (trimmed) {
      // Search global Plantae taxa matching the text query (+ optional taxon branch), then verify zones
      // Note: iNaturalist /v1/taxa requires `taxon_id` (47126 = Plantae) because it ignores `iconic_taxa`!
      const searchPerPage = 28;
      const params = new URLSearchParams({
        taxon_id: String(activeTaxonId),
        rank: 'species',
        is_active: 'true',
        q: trimmed,
        page: String(page),
        per_page: String(searchPerPage),
        order_by: 'observations_count',
      });

      const inatRes = await fetchWithBackoff(
        `https://api.inaturalist.org/v1/taxa?${params.toString()}`,
        { signal, source: 'inat', retries: 1 }
      );
      if (inatRes.ok) {
        const json = (await inatRes.json()) as {
          total_results?: number;
          results?: INatTaxonRaw[];
        };
        rawTotal = json.total_results ?? 0;
        candidates = (json.results ?? []).filter(isPlantaeTaxon).map(mapInatTaxon);
      }

      // Supplement rare queries from GBIF Backbone (when searching all Plantae)
      if (activeTaxonId === PLANTAE_ROOT_TAXON.id && candidates.length < 4 && page === 1 && !signal?.aborted) {
        try {
          const gbifRes = await fetchWithBackoff(
            `https://api.gbif.org/v1/species/search?q=${encodeURIComponent(
              trimmed
            )}&highertaxon_key=6&rank=SPECIES&status=ACCEPTED&limit=12`,
            { signal, source: 'gbif', retries: 1 }
          );
          if (gbifRes.ok) {
            const gJson = (await gbifRes.json()) as {
              count?: number;
              results?: GbifSpeciesRaw[];
            };
            const existingSci = new Set(candidates.map((r) => r.scientificName.toLowerCase()));
            for (const item of gJson.results ?? []) {
              if (!isPlantaeGbif(item)) continue;
              const sci = item.canonicalName ?? item.scientificName;
              if (!sci || existingSci.has(sci.toLowerCase())) continue;
              existingSci.add(sci.toLowerCase());
              const engVernacular = item.vernacularNames?.find(
                (v) => v.language === 'eng' && v.vernacularName
              )?.vernacularName;
              candidates.push({
                id: `gbif-${item.nubKey ?? item.key}`,
                gbifKey: item.nubKey ?? item.key,
                commonName: engVernacular ? titleCase(engVernacular) : sci,
                scientificName: sci,
                rank: 'species',
                observationsCount: 0,
                family: item.family,
              });
            }
            rawTotal = Math.max(rawTotal, gJson.count ?? candidates.length);
          }
        } catch {
          // non-fatal
        }
      }

      hasMoreRaw = page * searchPerPage < Math.min(rawTotal, 5000);
    } else {
      // Browse mode (no text query): sample diverse interior circles across selected zones,
      // AND when browsing a specific botanical taxon (e.g. Clubmosses, Ginkgos, Roses) or if
      // local circles are sparse, also include globally observed species from that taxon so
      // niche/forest/montane lineages are never missed by urban sampling circles.
      const selectedIds = zoneFilter.zoneIds;
      const sampledIds: number[] = [];
      if (selectedIds.length <= 4) {
        sampledIds.push(...selectedIds);
      } else {
        const step = (selectedIds.length - 1) / 3;
        for (let i = 0; i < 4; i++) {
          sampledIds.push(selectedIds[Math.round(i * step)]);
        }
      }

      const circlesPerZone = sampledIds.length === 1 ? 3 : sampledIds.length === 2 ? 2 : 1;
      const baseCircles = sampledIds.flatMap((zId) =>
        findSampleCirclesForZone(zoneFilter.dataset, zoneFilter.mode, zId, circlesPerZone)
      );
      const circles: ZoneSampleCircle[] = zoneFilter.locationFilter
        ? [
            {
              zoneId:
                zoneFilter.mode === 'koppen'
                  ? zoneFilter.locationFilter.koppenId
                  : zoneFilter.locationFilter.usdaId,
              lat: zoneFilter.locationFilter.lat,
              lng: zoneFilter.locationFilter.lon,
              radiusKm: 45,
            },
            ...baseCircles
              .filter((c) => {
                // Skip circles right on top of the pinned city (avoids duplicate iNat calls)
                const tooCloseToCity =
                  Math.abs(c.lat - zoneFilter.locationFilter!.lat) < 4 &&
                  Math.abs(c.lng - zoneFilter.locationFilter!.lon) < 4;
                if (tooCloseToCity) return false;
                // Keep only additional circles whose climate also matches the city's partner axis
                const pt = getClimateAt(zoneFilter.dataset, c.lat, c.lng, {
                  includeCountry: false,
                  snapCoastal: true,
                });
                if (!pt) return false;
                return (
                  pt.koppen.id === zoneFilter.locationFilter!.koppenId &&
                  Math.abs(pt.usda.id - zoneFilter.locationFilter!.usdaId) <= 1
                );
              })
              .slice(0, 2),
          ]
        : baseCircles;

      const isSubTaxon = activeTaxonId !== PLANTAE_ROOT_TAXON.id;
      const candidateTarget = isSubTaxon
        ? Math.max(perPage + 18, 40)
        : Math.min(34, Math.max(perPage + 8, 28));
      const perCircle =
        circles.length > 0 ? Math.max(10, Math.ceil(candidateTarget / circles.length) + 3) : 0;

      const circleFetches = circles.map((circle) => {
        const cacheKey = `${activeTaxonId}:${circle.lat.toFixed(2)}:${circle.lng.toFixed(2)}:${circle.radiusKm}:${page}:${perCircle}`;
        const cached = circleSpeciesCache.get(cacheKey);
        if (cached) return Promise.resolve({ ...cached, rateLimited: false });

        return shareInFlight(
          inFlightCircleSpecies,
          cacheKey,
          async (sharedSignal): Promise<CircleSpeciesBucket> => {
            const params = new URLSearchParams({
              iconic_taxa: 'Plantae',
              taxon_id: String(activeTaxonId),
              verifiable: 'true',
              quality_grade: 'research',
              lat: circle.lat.toFixed(3),
              lng: circle.lng.toFixed(3),
              radius: String(circle.radiusKm),
              page: String(page),
              per_page: String(perCircle),
            });

            try {
              const res = await fetchWithBackoff(
                `https://api.inaturalist.org/v1/observations/species_counts?${params.toString()}`,
                {
                  signal: sharedSignal,
                  source: 'inat',
                  retries: 0,
                  allowFastSkipOnCooldown: true,
                }
              );
              if (!res.ok) {
                return {
                  total: 0,
                  items: [] as Array<{ count: number; taxon: INatTaxonRaw }>,
                  rateLimited: res.status === 429,
                };
              }
              const json = (await res.json()) as {
                total_results?: number;
                results?: Array<{ count: number; taxon: INatTaxonRaw }>;
              };
              const out = {
                total: json.total_results ?? 0,
                items: (json.results ?? []).filter(
                  (r) => r.taxon && r.taxon.rank === 'species' && isPlantaeTaxon(r.taxon)
                ),
              };
              circleSpeciesCache.set(cacheKey, out);
              return { ...out, rateLimited: false };
            } catch {
              return {
                total: 0,
                items: [] as Array<{ count: number; taxon: INatTaxonRaw }>,
                rateLimited: false,
              };
            }
          },
          signal
        ).catch(() => ({
          total: 0,
          items: [] as Array<{ count: number; taxon: INatTaxonRaw }>,
          rateLimited: false,
        }));
      });

      // Run global taxon species query in parallel when filtering a specific botanical branch
      // so specialized lineages (Clubmosses, Ginkgos, Cycads, Roses, etc.) are always found!
      const globalTaxonPerPage = 36;
      const globalTaxonPromise = isSubTaxon
        ? (async () => {
            const tParams = new URLSearchParams({
              iconic_taxa: 'Plantae',
              taxon_id: String(activeTaxonId),
              rank: 'species',
              is_active: 'true',
              order_by: 'observations_count',
              page: String(page),
              per_page: String(globalTaxonPerPage),
            });
            const res = await fetchWithBackoff(
              `https://api.inaturalist.org/v1/taxa?${tParams.toString()}`,
              { signal, source: 'inat', retries: 1 }
            );
            if (!res.ok) return { total: 0, items: [] as GlobalPlantSearchResult[] };
            const json = (await res.json()) as {
              total_results?: number;
              results?: INatTaxonRaw[];
            };
            return {
              total: json.total_results ?? 0,
              items: (json.results ?? []).filter(isPlantaeTaxon).map(mapInatTaxon),
            };
          })()
        : Promise.resolve({ total: 0, items: [] as GlobalPlantSearchResult[] });

      const [settled, globalTaxonRes] = await Promise.all([
        Promise.all(circleFetches),
        globalTaxonPromise,
      ]);
      if (signal?.aborted) {
        return { results: [], totalResults: 0, hasMore: false };
      }

      const mergedMap = new Map<number, GlobalPlantSearchResult>();
      const orderedIds: number[] = [];
      let maxLen = 0;

      for (const bucket of settled) {
        rawTotal = Math.max(rawTotal, bucket.total);
        maxLen = Math.max(maxLen, bucket.items.length);
      }

      for (let idx = 0; idx < maxLen; idx++) {
        for (const bucket of settled) {
          const entry = bucket.items[idx];
          if (!entry) continue;
          const t = entry.taxon;
          const existing = mergedMap.get(t.id);
          if (existing) {
            existing.observationsCount += entry.count;
          } else {
            const mapped = mapInatTaxon(t);
            mapped.observationsCount = entry.count;
            mergedMap.set(t.id, mapped);
            orderedIds.push(t.id);
          }
        }
      }

      // Append global taxon candidates (deduplicated) so non-urban/regional species aren't missed
      for (const item of globalTaxonRes.items) {
        if (item.inatId && !mergedMap.has(item.inatId)) {
          mergedMap.set(item.inatId, item);
          orderedIds.push(item.inatId);
        }
      }

      let allMerged = orderedIds.map((id) => mergedMap.get(id)!);

      // Automatic GBIF geographic fallback if iNaturalist rate-limited (429) or returned no circle hits
      if (!isSubTaxon && allMerged.length < 6 && circles.length > 0 && !signal?.aborted) {
        const gbifFallback = await fetchGbifCircleCandidates(
          circles[0],
          page,
          Math.max(24, perPage + 4),
          signal
        );
        if (gbifFallback.items.length > 0) {
          const seenSci = new Set(allMerged.map((x) => x.scientificName.toLowerCase()));
          for (const gItem of gbifFallback.items) {
            if (!seenSci.has(gItem.scientificName.toLowerCase())) {
              seenSci.add(gItem.scientificName.toLowerCase());
              allMerged.push(gItem);
            }
          }
          rawTotal = Math.max(rawTotal, gbifFallback.total);
        } else if (settled.some((s) => s.rateLimited) && allMerged.length === 0) {
          throw new Error('iNaturalist rate limit reached briefly — please wait a few seconds and retry.');
        }
      }

      const filteredNew = excludeIds
        ? allMerged.filter((item) => !excludeIds.has(item.id))
        : allMerged;
      candidates = filteredNew.slice(0, candidateTarget);
      const hasMoreCircles = perCircle > 0 && page * perCircle < Math.min(rawTotal, 5000);
      const hasMoreGlobalTaxon =
        isSubTaxon && page * globalTaxonPerPage < Math.min(globalTaxonRes.total, 5000);
      hasMoreRaw = hasMoreCircles || hasMoreGlobalTaxon;
      if (isSubTaxon && globalTaxonRes.total > 0) {
        rawTotal = Math.max(rawTotal, Math.min(globalTaxonRes.total, allMerged.length));
      }
    }

    if (excludeIds && trimmed) {
      candidates = candidates.filter((item) => !excludeIds.has(item.id));
    }

    if (signal?.aborted) {
      return { results: [], totalResults: 0, hasMore: false };
    }
    if (candidates.length === 0) {
      return { results: [], totalResults: rawTotal, hasMore: hasMoreRaw };
    }

    // Stream verified plants progressively with 10x concurrency + early stop at `perPage`
    const verifiedSlots = new Array<GlobalPlantSearchResult | null>(candidates.length).fill(null);
    let verifiedCount = 0;
    let nextIdx = 0;
    let lastEmitCount = 0;

    const emitSnapshot = () => {
      if (signal?.aborted || !options?.onProgress) return;
      const list: GlobalPlantSearchResult[] = [];
      for (let i = 0; i < verifiedSlots.length && list.length < perPage; i++) {
        const slot = verifiedSlots[i];
        if (slot) list.push(slot);
      }
      if (list.length > lastEmitCount) {
        lastEmitCount = list.length;
        options.onProgress(list, rawTotal);
      }
    };

    const runWorker = async () => {
      while (nextIdx < candidates.length) {
        if (signal?.aborted || verifiedCount >= perPage) return;
        const idx = nextIdx++;
        const cand = candidates[idx];
        const env = await getOrInferClimateEnvelope(cand, zoneFilter.dataset, signal, {
          needCoordinates: false,
        });
        if (signal?.aborted) return;
        if (
          envelopeMatchesZoneFilter(
            env,
            zoneFilter.mode,
            zoneFilter.zoneIds,
            zoneFilter.locationFilter
          )
        ) {
          verifiedSlots[idx] = {
            ...cand,
            verifiedUsdaRange: `${env.minUsdaCode}–${env.maxUsdaCode}`,
          };
          verifiedCount++;
          if (verifiedCount <= 4 || verifiedCount % 3 === 0 || verifiedCount >= perPage) {
            emitSnapshot();
          }
        }
      }
    };

    const concurrency = Math.min(10, candidates.length);
    await Promise.all(Array.from({ length: concurrency }, () => runWorker()));

    if (signal?.aborted) {
      return { results: [], totalResults: 0, hasMore: false };
    }

    const finalResults: GlobalPlantSearchResult[] = [];
    for (let i = 0; i < verifiedSlots.length && finalResults.length < perPage; i++) {
      const slot = verifiedSlots[i];
      if (slot) finalResults.push(slot);
    }

    return {
      results: finalResults,
      totalResults:
        trimmed || activeTaxonId !== PLANTAE_ROOT_TAXON.id
          ? Math.max(finalResults.length, hasMoreRaw ? rawTotal : finalResults.length)
          : rawTotal,
      hasMore: hasMoreRaw,
    };
  }

  // Unfiltered mode (no zones selected): browse/search all ~400,000+ Plantae species on Earth
  // Always pass `taxon_id` (47126 = Plantae or selected branch) because /v1/taxa ignores `iconic_taxa`!
  const params = new URLSearchParams({
    taxon_id: String(activeTaxonId),
    rank: 'species',
    is_active: 'true',
    page: String(page),
    per_page: String(perPage),
    order_by: 'observations_count',
  });

  if (trimmed) {
    params.set('q', trimmed);
  }

  const inatUrl = `https://api.inaturalist.org/v1/taxa?${params.toString()}`;
  const inatRes = await fetchWithBackoff(inatUrl, { signal, source: 'inat', retries: 1 });

  let results: GlobalPlantSearchResult[] = [];
  let totalResults = 0;

  if (inatRes.ok) {
    const json = (await inatRes.json()) as {
      total_results?: number;
      results?: INatTaxonRaw[];
    };
    totalResults = json.total_results ?? 0;
    results = (json.results ?? []).filter(isPlantaeTaxon).map(mapInatTaxon);
  }

  // Fall back to GBIF (~400k+ Plantae) for rare botanical names not in iNaturalist OR if iNaturalist rate-limited (429)
  const shouldUseGbifFallback =
    activeTaxonId === PLANTAE_ROOT_TAXON.id &&
    ((trimmed && results.length < 4 && page === 1) || (!inatRes.ok && results.length === 0));

  if (shouldUseGbifFallback && !signal?.aborted) {
    try {
      const gbifParams = new URLSearchParams({
        datasetKey: GBIF_BACKBONE_KEY,
        highertaxon_key: '6',
        rank: 'SPECIES',
        status: 'ACCEPTED',
        limit: String(trimmed ? 15 : perPage),
        offset: String((page - 1) * perPage),
      });
      if (trimmed) {
        gbifParams.set('q', trimmed);
      }
      const gbifUrl = `https://api.gbif.org/v1/species/search?${gbifParams.toString()}`;
      const gbifRes = await fetchWithBackoff(gbifUrl, { signal, source: 'gbif', retries: 1 });
      if (gbifRes.ok) {
        const gJson = (await gbifRes.json()) as {
          count?: number;
          results?: GbifSpeciesRaw[];
        };
        const existingSci = new Set(results.map((r) => r.scientificName.toLowerCase()));
        for (const item of gJson.results ?? []) {
          if (!isPlantaeGbif(item)) continue;
          const sci = item.canonicalName ?? item.scientificName;
          if (!sci || existingSci.has(sci.toLowerCase())) continue;
          existingSci.add(sci.toLowerCase());

          const engVernacular = item.vernacularNames?.find(
            (v) => v.language === 'eng' && v.vernacularName
          )?.vernacularName;

          results.push({
            id: `gbif-${item.nubKey ?? item.key}`,
            gbifKey: item.nubKey ?? item.key,
            commonName: engVernacular ? titleCase(engVernacular) : sci,
            scientificName: sci,
            rank: 'species',
            observationsCount: 0,
            family: item.family,
          });
        }
        totalResults = Math.max(totalResults, gJson.count ?? results.length);
      }
    } catch {
      // Non-fatal fallback
    }
  }

  return {
    results,
    totalResults,
    hasMore: page * perPage < Math.min(totalResults, 10000),
  };
}

function inferOriginRegionFromCoords(lat: number, lon: number): OriginRegion {
  if (lat <= -22 && lat >= -36 && lon >= 15 && lon <= 34) return 'South Africa';
  if (lat >= 30 && lat <= 46 && lon >= -10 && lon <= 40) return 'Mediterranean';
  if (Math.abs(lat) <= 23.5) return 'Tropical';
  if (lon >= 60 && lon <= 155 && lat > 15) return 'Asia';
  if (lon <= -30) return 'Americas';
  return 'Temperate';
}

function inferEncyclopediaGroup(family?: string): EncyclopediaGroup {
  const f = (family ?? '').toLowerCase();
  if (f === 'proteaceae' || f === 'restionaceae') return 'proteas';
  if (
    f === 'cactaceae' ||
    f === 'asphodelaceae' ||
    f === 'crassulaceae' ||
    f === 'aizoaceae' ||
    f === 'agavaceae'
  ) {
    return 'succulents';
  }
  if (
    f === 'fagaceae' ||
    f === 'pinaceae' ||
    f === 'cupressaceae' ||
    f === 'betulaceae' ||
    f === 'podocarpaceae' ||
    f === 'salicaceae' ||
    f === 'aceraceae' ||
    f === 'sapindaceae'
  ) {
    return 'trees';
  }
  if (f === 'lamiaceae' || f === 'apiaceae') return 'herbs';
  if (f === 'rutaceae' || f === 'musaceae' || f === 'arecaceae' || f === 'anacardiaceae') {
    return 'fruits';
  }
  if (f === 'ericaceae' || f === 'rosaceae' || f === 'hydrangeaceae') return 'shrubs';
  return 'perennials';
}

function inferFrostTolerance(minUsdaId: number): FrostTolerance {
  if (minUsdaId <= 9) return 'Extreme frost';
  if (minUsdaId <= 16) return 'Frost-hardy';
  if (minUsdaId <= 19) return 'Light frost';
  return 'Frost-tender';
}

/**
 * Hydrates ANY species from Earth's ~400,000+ Plantae into a complete Zonae PlantProfile:
 *  1. Matches GBIF Backbone Taxonomy for family/order/class & taxonKey
 *  2. Fetches up to 300 real wild georeferenced occurrences from GBIF (or iNaturalist fallback)
 *  3. Samples Zonae's in-memory 0.25° climate grid at every wild coordinate to empirically
 *     infer the plant's USDA Hardiness Range & Köppen-Geiger climate envelope
 *  4. Fetches an encyclopedia summary & photo from Wikipedia / iNaturalist
 */
export async function hydrateGlobalPlant(
  item: GlobalPlantSearchResult,
  dataset: ClimateAtlasDataset,
  signal?: AbortSignal
): Promise<PlantProfile> {
  const cached = hydratedPlantCache.get(item.id);
  if (cached) return cached;

  return shareInFlight(
    inFlightHydratePlant,
    item.id,
    async (sharedSignal) => {
      // Step 1: Parallel GBIF taxonomic match + Wikipedia summary
      const [gbifMatch, wikiSummary] = await Promise.all([
        fetchWithBackoff(
          `https://api.gbif.org/v1/species/match?kingdom=Plantae&name=${encodeURIComponent(
            item.scientificName
          )}`,
          { signal: sharedSignal, source: 'gbif', retries: 1 }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null) as Promise<{
          usageKey?: number;
          genus?: string;
          family?: string;
          order?: string;
          class?: string;
          canonicalName?: string;
        } | null>,
        fetchWithBackoff(
          `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
            item.scientificName.replace(/\s+/g, '_')
          )}`,
          { signal: sharedSignal, source: 'wiki', retries: 1 }
        )
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null) as Promise<{
          extract?: string;
          thumbnail?: { source?: string };
          content_urls?: { desktop?: { page?: string } };
        } | null>,
      ]);

      const gbifKey = item.gbifKey ?? gbifMatch?.usageKey;
      const genus = gbifMatch?.genus ?? item.scientificName.trim().split(/\s+/)[0];
      const family = gbifMatch?.family ?? item.family;
      const order = gbifMatch?.order;
      const className = gbifMatch?.class;

      // Step 2 & 3: Compute geographically stratified climate envelope + full GBIF country sighting clusters
      const env = await getOrInferClimateEnvelope(
        { scientificName: item.scientificName, inatId: item.inatId, gbifKey },
        dataset,
        sharedSignal,
        { needCoordinates: true, stratifyCountries: true }
      );

      const {
        sampleCount,
        minUsdaId,
        maxUsdaId,
        minUsdaCode,
        maxUsdaCode,
        preferredKoppenCodes,
        tolerableKoppenCodes,
        dedupedPoints,
        centerLat,
        centerLon,
        countrySightings,
        totalWildSightings,
      } = env;

      // Infer watering & moisture heuristic from dominant Köppen group
      const dominantKoppen = preferredKoppenCodes[0];
      const water =
        dominantKoppen && dominantKoppen.startsWith('B')
          ? 'low'
          : dominantKoppen === 'Af' || dominantKoppen === 'Am' || dominantKoppen === 'Cfb'
            ? 'high'
            : 'moderate';

      const originRegion = inferOriginRegionFromCoords(centerLat, centerLon);
      const encyclopediaGroup = inferEncyclopediaGroup(family);

      const wikiExtract = wikiSummary?.extract?.trim();
      const summarySource: 'wikipedia' | 'generated' = wikiExtract ? 'wikipedia' : 'generated';
      const summary =
        wikiExtract ||
        `${item.commonName} (${item.scientificName}) is a plant species${
          family ? ` in the family ${family}` : ''
        }${order ? ` (order ${order})` : ''}. Its global growing envelope on Zonae is modeled directly from ${
          sampleCount > 0 ? `${sampleCount} unique wild & naturalized climate grid sightings` : 'global taxonomic records'
        }.`;

      const highlights: string[] = [];
      if (family) highlights.push(`Family: ${family}`);
      if (order) highlights.push(order);
      if (item.conservationStatus) highlights.push(titleCase(item.conservationStatus));
      if (countrySightings && countrySightings.length > 0) {
        highlights.push(`${countrySightings.length} countries (GBIF)`);
      } else if (sampleCount > 0) {
        highlights.push(`${sampleCount} climate samples`);
      }

      const profile: PlantProfile = {
        id: item.id,
        commonName: item.commonName,
        scientificName: item.scientificName,
        encyclopediaGroup,
        category: encyclopediaGroup === 'trees' ? 'tree' : 'perennial',
        originRegion,
        nativeOriginLabel: family ? `${family} · Global Wild Distribution` : 'Global Wild Distribution',
        biome:
          sampleCount > 0 && dominantKoppen
            ? `Modeled from wild ${dominantKoppen} habitats`
            : 'Global Biodiversity Record',
        accentColor: '#2d7a55',
        bloomSeason: 'Wild species',
        frostTolerance: inferFrostTolerance(minUsdaId),
        heightLabel: className ?? 'Plantae',
        nativeCenter: { lat: centerLat, lon: centerLon, zoomLevel: 3.4 },
        hardiness: {
          minUsdaZoneId: minUsdaId,
          maxUsdaZoneId: maxUsdaId,
          minUsdaCode,
          maxUsdaCode,
        },
        preferredKoppenCodes,
        tolerableKoppenCodes,
        sunlight: ['full-sun', 'part-shade'],
        water,
        summary,
        summarySource,
        cultivationTip:
          sampleCount > 0
            ? `Climate envelope inferred from ${sampleCount} distinct 0.25° wild & naturalized occurrences (USDA ${minUsdaCode}–${maxUsdaCode}${
                preferredKoppenCodes.length > 0 ? `, primary climates: ${preferredKoppenCodes.join(', ')}` : ''
              }). Match local soil pH and seasonal rainfall to its wild habitat.`
            : 'Few georeferenced wild coordinates are currently available in GBIF/iNaturalist for this rare species.',
        highlights,
        source: 'global-api',
        imageUrl: item.mediumImageUrl ?? wikiSummary?.thumbnail?.source ?? item.thumbnailUrl,
        fallbackImageUrl: item.thumbnailUrl ?? wikiSummary?.thumbnail?.source,
        imageAttribution: item.imageAttribution,
        wikipediaUrl: item.wikipediaUrl ?? wikiSummary?.content_urls?.desktop?.page,
        gbifKey,
        inatId: item.inatId,
        taxonomy: { genus, family, order, className },
        conservationStatus: item.conservationStatus,
        observationsCount: item.observationsCount,
        wildObservations: dedupedPoints,
        countrySightings,
        totalWildSightings,
        inferredFromObservations: sampleCount,
      };

      if (!sharedSignal.aborted) {
        hydratedPlantCache.set(item.id, profile);
      }
      return profile;
    },
    signal
  );
}
