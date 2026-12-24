import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import { geoGraticule10, geoPath } from 'd3-geo';
import { select } from 'd3-selection';
import 'd3-transition';
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from 'd3-zoom';
import {
  Plus,
  Minus,
  RotateCcw,
  Globe,
  Grid3X3,
  X,
  Sprout,
  Compass,
  MapPin,
  Eye,
  EyeOff,
  ExternalLink,
  Loader2,
  Calendar,
  Mountain,
} from 'lucide-react';
import { KOPPEN_BY_ID } from '../data/koppenZones';
import { MAP_ORIENTATION_CITIES } from '../data/mapCities';
import { USDA_BY_ID } from '../data/usdaZones';
import {
  GRID_W,
  getClimateAt,
  type ClimateAtlasDataset,
} from '../services/climateGridService';
import {
  fetchCountryWildSightings,
  fetchGbifOccurrenceDetail,
  type LocationClimateFilter,
} from '../services/globalFloraApi';
import {
  evaluatePlantAtLocation,
  getLocationClimateTwinRange,
  getPlantSuitabilityRange,
} from '../services/plantCompatibilityService';
import {
  BASE_MAP_H,
  BASE_MAP_W,
  buildProjectionLookup,
  buildViewportProjectionLookup,
  createBaseProjection,
  paintClimateRaster,
  putPixelsOnCanvas,
  type ProjectionGridLookup,
  type RasterPaintMode,
  type ViewportLookupParams,
} from '../utils/mapRenderer';
import type {
  MapRasterWorkerRequest,
  MapRasterWorkerResponse,
} from '../workers/mapRaster.worker';
import { formatCoords, formatTemp } from '../utils/temperature';
import type {
  ClimateLayerMode,
  ClimatePointData,
  TemperatureUnit,
} from '../types/climate';
import type {
  CountrySightingCluster,
  PlantProfile,
  SurvivalVerdict,
  WildSightingDetail,
} from '../types/plant';

interface WorldClimateMapProps {
  dataset: ClimateAtlasDataset;
  layerMode: ClimateLayerMode;
  tempUnit: TemperatureUnit;
  highlightedZoneIds: Set<number> | null;
  activeLocationFilter: LocationClimateFilter | null;
  selectedPlant: PlantProfile | null;
  pinnedLocation: ClimatePointData | null;
  flyToTarget: { lat: number; lon: number; zoomLevel?: number; seq: number } | null;
  onSelectLocation: (point: ClimatePointData) => void;
  onClearSelectedPlant: () => void;
  onClearLocationFilter: () => void;
  onLocatePlantOrigin: (plant: PlantProfile) => void;
  onHoverZoneChange?: (zoneId: number | null) => void;
  onOpenSightingDetail?: () => void;
}

interface HoverTooltipState {
  point: ClimatePointData;
  x: number;
  y: number;
  preferLeft: boolean;
  preferTop: boolean;
  plantVerdict?: SurvivalVerdict;
  twinVerdict?: 'exact' | 'close' | 'different';
}

interface ProjectedCountryCluster extends CountrySightingCluster {
  mx: number;
  my: number;
  label: string;
}

interface ProjectedSightingDot {
  mx: number;
  my: number;
  lat: number;
  lon: number;
  gbifKey?: number;
  countryName?: string;
}

interface ExpandedCountryState {
  countryCode: string;
  countryName: string;
  totalCount: number;
  rawFetched: number;
  points: ProjectedSightingDot[];
}

interface HoverClusterState {
  cluster: ProjectedCountryCluster;
  x: number;
  y: number;
  preferLeft: boolean;
  preferTop: boolean;
}

interface HoverSightingState {
  dot: ProjectedSightingDot;
  x: number;
  y: number;
  preferLeft: boolean;
  preferTop: boolean;
}

interface SelectedSightingState {
  plantId: string | null;
  dot: ProjectedSightingDot;
  loading: boolean;
  detail: WildSightingDetail | null;
  error: boolean;
  photoFailed: boolean;
}

interface ViewportMetrics {
  width: number;
  height: number;
  baseScale: number;
  offsetX: number;
  offsetY: number;
}

interface DetailRasterState {
  rawCanvas: HTMLCanvasElement;
  clippedCanvas: HTMLCanvasElement;
  lookup: ProjectionGridLookup | null;
  viewKey: string;
  detailScale: number;
  painted: boolean;
}

const DETAIL_ZOOM_THRESHOLD = 1.25;
const MAX_DETAIL_PIXELS = 950_000;
const MAX_WORKER_CUSTOM_GRIDS = 8;

function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

function supportsFineHover(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(hover: hover) and (pointer: fine)').matches
  );
}

function formatCompactSightingCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatBasisOfRecord(basis?: string): string {
  switch (basis) {
    case 'HUMAN_OBSERVATION':
      return 'Field observation';
    case 'PRESERVED_SPECIMEN':
      return 'Herbarium specimen';
    case 'MACHINE_OBSERVATION':
      return 'Sensor / automated observation';
    case 'MATERIAL_SAMPLE':
      return 'Material sample';
    case 'OBSERVATION':
      return 'Observation';
    default:
      return 'Wild sighting';
  }
}

function formatSightingDate(detail: WildSightingDetail): string | null {
  if (detail.eventDate) {
    const isoPart = detail.eventDate.split('T')[0];
    const parts = isoPart.split('-');
    const parsed = new Date(isoPart);
    if (!Number.isNaN(parsed.getTime())) {
      if (parts.length >= 3) {
        return parsed.toLocaleDateString('en-US', {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
      }
      if (parts.length === 2) {
        return parsed.toLocaleDateString('en-US', {
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        });
      }
    }
    return isoPart;
  }
  if (detail.year) {
    if (detail.month && detail.month >= 1 && detail.month <= 12) {
      const d = new Date(Date.UTC(detail.year, detail.month - 1, 1));
      return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
    }
    return String(detail.year);
  }
  return null;
}

function formatStatusBadge(raw?: string): string | null {
  if (!raw) return null;
  const clean = raw.replace(/_/g, ' ').toLowerCase();
  return clean.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function formatUncertainty(meters?: number): string | null {
  if (typeof meters !== 'number' || meters <= 0) return null;
  if (meters >= 1000) return `±${(meters / 1000).toFixed(1)} km`;
  return `±${Math.round(meters)} m`;
}

function makeViewKey(vp: ViewportMetrics, t: ZoomTransform): string {
  return `${vp.width}|${vp.height}|${vp.baseScale.toFixed(6)}|${vp.offsetX.toFixed(2)}|${vp.offsetY.toFixed(2)}|${t.k.toFixed(4)}|${t.x.toFixed(2)}|${t.y.toFixed(2)}`;
}

export function WorldClimateMap({
  dataset,
  layerMode,
  tempUnit,
  highlightedZoneIds,
  activeLocationFilter,
  selectedPlant,
  pinnedLocation,
  flyToTarget,
  onSelectLocation,
  onClearSelectedPlant,
  onClearLocationFilter,
  onLocatePlantOrigin,
  onHoverZoneChange,
  onOpenSightingDetail,
}: WorldClimateMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const zoomPercentElRef = useRef<HTMLSpanElement>(null);

  const rawRasterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const clippedRasterCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const baseRasterReadyRef = useRef(false);
  const detailRasterRef = useRef<DetailRasterState | null>(null);
  const fallbackBaseLookupRef = useRef<ProjectionGridLookup | null>(null);
  const rasterWorkerRef = useRef<Worker | null>(null);
  const workerCustomGridIdsRef = useRef<string[]>([]);
  const baseReqIdRef = useRef(0);
  const detailReqIdRef = useRef(0);
  const detailTimerRef = useRef<number | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const scheduleDrawRef = useRef<() => void>(() => {});
  const repaintOffscreenRasterRef = useRef<() => void>(() => {});
  const scheduleDetailRef = useRef<(delayMs: number) => void>(() => {});
  const zoomBehaviorRef = useRef<ZoomBehavior<HTMLCanvasElement, unknown> | null>(null);
  const transformRef = useRef<ZoomTransform>(zoomIdentity);
  const isDraggingRef = useRef(false);
  const viewportRef = useRef<ViewportMetrics>({
    width: 1200,
    height: 700,
    baseScale: 1,
    offsetX: 0,
    offsetY: 0,
  });
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const cityWidthCacheRef = useRef<Map<string, number>>(new Map());

  const [showBorders, setShowBorders] = useState(true);
  const [showGraticule, setShowGraticule] = useState(true);
  const [showWildDots, setShowWildDots] = useState(false);
  const [hoverInfo, setHoverInfo] = useState<HoverTooltipState | null>(null);
  const [hoverClusterState, setHoverClusterState] = useState<
    (HoverClusterState & { plantId: string | null }) | null
  >(null);
  const [hoverSightingState, setHoverSightingState] = useState<
    (HoverSightingState & { plantId: string | null }) | null
  >(null);
  const [selectedSightingState, setSelectedSightingState] = useState<SelectedSightingState | null>(
    null
  );
  const [expandedState, setExpandedState] = useState<{
    plantId: string | null;
    countries: Record<string, ExpandedCountryState>;
    loading: string[];
  }>({ plantId: null, countries: {}, loading: [] });
  const countryExpandAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const sightingAbortRef = useRef<AbortController | null>(null);

  const activePlantId = selectedPlant?.id ?? null;
  const hasSuitabilityModel =
    selectedPlant !== null && selectedPlant.preferredKoppenCodes.length > 0;

  const expandedCountries = useMemo<Record<string, ExpandedCountryState>>(
    () => (expandedState.plantId === activePlantId ? expandedState.countries : {}),
    [activePlantId, expandedState]
  );

  const loadingCountryCodes = useMemo<Set<string>>(
    () => new Set(expandedState.plantId === activePlantId ? expandedState.loading : []),
    [activePlantId, expandedState]
  );

  const hoverCluster =
    hoverClusterState && hoverClusterState.plantId === activePlantId ? hoverClusterState : null;

  const hoverSighting =
    hoverSightingState && hoverSightingState.plantId === activePlantId ? hoverSightingState : null;

  const selectedSighting =
    selectedSightingState && selectedSightingState.plantId === activePlantId
      ? selectedSightingState
      : null;

  const setHoverCluster = useCallback(
    (next: HoverClusterState | null) => {
      setHoverClusterState(next ? { ...next, plantId: activePlantId } : null);
    },
    [activePlantId]
  );

  const setHoverSighting = useCallback(
    (next: HoverSightingState | null) => {
      setHoverSightingState(next ? { ...next, plantId: activePlantId } : null);
    },
    [activePlantId]
  );

  // Abort any in-flight per-country or sighting detail fetches when active plant changes or on unmount
  useEffect(() => {
    const aborts = countryExpandAbortsRef.current;
    return () => {
      for (const ctrl of aborts.values()) ctrl.abort();
      aborts.clear();
      sightingAbortRef.current?.abort();
      sightingAbortRef.current = null;
    };
  }, [activePlantId]);

  // Build projection and precompiled Path2D vector layers ONCE (zero per-frame GeoJSON math!)
  // Note: the heavy 1600x840 pixel-to-grid lookup table is built inside mapRaster.worker.ts.
  const {
    projection,
    spherePath,
    graticulePath,
    landPath,
    bordersPath,
    projectedCities,
  } = useMemo(() => {
    const proj = createBaseProjection();
    const grat = geoGraticule10();
    const svgGen = geoPath(proj);

    const sphereP = new Path2D(svgGen({ type: 'Sphere' }) ?? '');
    const graticuleP = new Path2D(svgGen(grat) ?? '');
    const landP = new Path2D(svgGen(dataset.landFeature) ?? '');
    const bordersP = new Path2D(svgGen(dataset.countryBorders) ?? '');

    const cities: Array<{ name: string; mx: number; my: number; tier: 1 | 2 | 3 }> = [];
    for (const city of MAP_ORIENTATION_CITIES) {
      const pt = proj([city.lon, city.lat]);
      if (pt) {
        cities.push({ name: city.name, mx: pt[0], my: pt[1], tier: city.tier });
      }
    }

    return {
      projection: proj,
      spherePath: sphereP,
      graticulePath: graticuleP,
      landPath: landP,
      bordersPath: bordersP,
      projectedCities: cities,
    };
  }, [dataset.countryBorders, dataset.landFeature]);

  const landPathRef = useRef<Path2D>(landPath);
  useEffect(() => {
    landPathRef.current = landPath;
  }, [landPath]);

  // Pre-project country sighting cluster pins (100% of GBIF countries, sorted desc by count)
  const projectedCountryClusters = useMemo<ProjectedCountryCluster[]>(() => {
    const clusters = selectedPlant?.countrySightings;
    if (!clusters || clusters.length === 0) return [];
    const out: ProjectedCountryCluster[] = [];
    for (const c of clusters) {
      const pt = projection([c.lon, c.lat]);
      if (pt) {
        out.push({
          ...c,
          mx: pt[0],
          my: pt[1],
          label: formatCompactSightingCount(c.count),
        });
      }
    }
    return out;
  }, [projection, selectedPlant?.countrySightings]);

  // Pre-project fallback wild sightings once per selected plant (used for saved/non-faceted records)
  const projectedWildDots = useMemo<ProjectedSightingDot[]>(() => {
    const obs = selectedPlant?.wildObservations;
    if (!obs || obs.length === 0) return [];
    const pts: ProjectedSightingDot[] = [];
    for (const o of obs) {
      const pt = projection([o.lon, o.lat]);
      if (pt) {
        pts.push({ mx: pt[0], my: pt[1], lat: o.lat, lon: o.lon, gbifKey: o.gbifKey });
      }
    }
    return pts;
  }, [projection, selectedPlant?.wildObservations]);

  const hasCountryClusters = projectedCountryClusters.length > 0;

  const activeSightingDotGroups = useMemo<ProjectedSightingDot[][]>(() => {
    if (hasCountryClusters) {
      return Object.values(expandedCountries).map((entry) => entry.points);
    }
    return projectedWildDots.length > 0 ? [projectedWildDots] : [];
  }, [expandedCountries, hasCountryClusters, projectedWildDots]);

  const handleCloseSightingDetail = useCallback(() => {
    sightingAbortRef.current?.abort();
    sightingAbortRef.current = null;
    setSelectedSightingState(null);
  }, []);

  const handleSelectSightingDot = useCallback(
    (dot: ProjectedSightingDot) => {
      onOpenSightingDetail?.();
      sightingAbortRef.current?.abort();
      sightingAbortRef.current = null;

      if (!dot.gbifKey) {
        setSelectedSightingState({
          plantId: activePlantId,
          dot,
          loading: false,
          detail: null,
          error: false,
          photoFailed: false,
        });
        return;
      }

      const ctrl = new AbortController();
      sightingAbortRef.current = ctrl;
      setSelectedSightingState({
        plantId: activePlantId,
        dot,
        loading: true,
        detail: null,
        error: false,
        photoFailed: false,
      });

      fetchGbifOccurrenceDetail(dot.gbifKey, ctrl.signal)
        .then((detail) => {
          if (ctrl.signal.aborted) return;
          setSelectedSightingState((prev) =>
            prev && prev.dot.gbifKey === dot.gbifKey
              ? { ...prev, loading: false, detail, error: detail === null }
              : prev
          );
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setSelectedSightingState((prev) =>
            prev && prev.dot.gbifKey === dot.gbifKey
              ? { ...prev, loading: false, detail: null, error: true }
              : prev
          );
        });
    },
    [activePlantId, onOpenSightingDetail]
  );

  const handleToggleCountryCluster = useCallback(
    (cluster: ProjectedCountryCluster) => {
      if (!selectedPlant) return;
      const plantId = selectedPlant.id;
      const code = cluster.countryCode;

      if (expandedCountries[code]) {
        setExpandedState((prev) => {
          if (prev.plantId !== plantId) return prev;
          const nextCountries = { ...prev.countries };
          delete nextCountries[code];
          return { ...prev, countries: nextCountries };
        });
        setSelectedSightingState((prev) =>
          prev && prev.dot.countryName === cluster.countryName ? null : prev
        );
        return;
      }

      if (loadingCountryCodes.has(code)) return;

      const ctrl = new AbortController();
      countryExpandAbortsRef.current.set(code, ctrl);
      setExpandedState((prev) => {
        const base =
          prev.plantId === plantId
            ? prev
            : { plantId, countries: {}, loading: [] };
        return base.loading.includes(code)
          ? base
          : { ...base, loading: [...base.loading, code] };
      });

      fetchCountryWildSightings(
        { scientificName: selectedPlant.scientificName, gbifKey: selectedPlant.gbifKey },
        code,
        ctrl.signal
      )
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const pts: ProjectedSightingDot[] = [];
          for (const o of res.points) {
            const pt = projection([o.lon, o.lat]);
            if (pt) {
              pts.push({
                mx: pt[0],
                my: pt[1],
                lat: o.lat,
                lon: o.lon,
                gbifKey: o.gbifKey,
                countryName: cluster.countryName,
              });
            }
          }
          setExpandedState((prev) => {
            const base =
              prev.plantId === plantId
                ? prev
                : { plantId, countries: {}, loading: [] };
            return {
              ...base,
              countries: {
                ...base.countries,
                [code]: {
                  countryCode: code,
                  countryName: cluster.countryName,
                  totalCount: Math.max(cluster.count, res.totalCount),
                  rawFetched: res.rawFetched,
                  points: pts,
                },
              },
            };
          });
        })
        .catch(() => {
          // non-fatal network error
        })
        .finally(() => {
          if (countryExpandAbortsRef.current.get(code) === ctrl) {
            countryExpandAbortsRef.current.delete(code);
          }
          setExpandedState((prev) => {
            if (prev.plantId !== plantId || !prev.loading.includes(code)) return prev;
            return {
              ...prev,
              loading: prev.loading.filter((c) => c !== code),
            };
          });
        });
    },
    [expandedCountries, loadingCountryCodes, projection, selectedPlant]
  );

  const handleCollapseAllCountries = useCallback(() => {
    for (const ctrl of countryExpandAbortsRef.current.values()) ctrl.abort();
    countryExpandAbortsRef.current.clear();
    sightingAbortRef.current?.abort();
    sightingAbortRef.current = null;
    setExpandedState({ plantId: activePlantId, countries: {}, loading: [] });
    setSelectedSightingState(null);
  }, [activePlantId]);

  // Pre-project pinned location once per pin
  const projectedPin = useMemo<[number, number] | null>(() => {
    if (!pinnedLocation) return null;
    const pt = projection([pinnedLocation.lon, pinnedLocation.lat]);
    return pt ? [pt[0], pt[1]] : null;
  }, [pinnedLocation, projection]);

  // Climate Twin intersection summary (Köppen ∩ USDA) when filtering for a specific city
  const twinRange = useMemo(() => {
    if (!activeLocationFilter || hasSuitabilityModel) return null;
    return getLocationClimateTwinRange(
      dataset,
      activeLocationFilter.koppenId,
      activeLocationFilter.usdaId
    );
  }, [activeLocationFilter, dataset, hasSuitabilityModel]);

  // Active raster source: selected plant suitability, city Climate Twins (Köppen ∩ USDA), or climate layer
  const activeRasterSource = useMemo<{
    grid: Uint8Array;
    mode: RasterPaintMode;
    gridId?: string;
  }>(() => {
    if (hasSuitabilityModel && selectedPlant) {
      const range = getPlantSuitabilityRange(dataset, selectedPlant);
      return { grid: range.grid, mode: 'suitability', gridId: `suitability:${selectedPlant.id}` };
    }
    if (twinRange && activeLocationFilter) {
      return {
        grid: twinRange.grid,
        mode: 'twin',
        gridId: `twin:${activeLocationFilter.koppenId}:${activeLocationFilter.usdaId}`,
      };
    }
    return {
      grid: layerMode === 'koppen' ? dataset.koppenVisual : dataset.usdaVisual,
      mode: layerMode,
    };
  }, [activeLocationFilter, dataset, hasSuitabilityModel, layerMode, selectedPlant, twinRange]);

  const clipBaseRaster = useCallback((rawCanvas: HTMLCanvasElement, path: Path2D) => {
    if (!clippedRasterCanvasRef.current) {
      clippedRasterCanvasRef.current = document.createElement('canvas');
    }
    const clipped = clippedRasterCanvasRef.current;
    if (clipped.width !== BASE_MAP_W || clipped.height !== BASE_MAP_H) {
      clipped.width = BASE_MAP_W;
      clipped.height = BASE_MAP_H;
    }
    const cctx = clipped.getContext('2d');
    if (!cctx) return;

    cctx.clearRect(0, 0, BASE_MAP_W, BASE_MAP_H);
    cctx.save();
    cctx.clip(path);
    cctx.fillStyle = '#d9e0da';
    cctx.fillRect(0, 0, BASE_MAP_W, BASE_MAP_H);
    cctx.drawImage(rawCanvas, 0, 0);
    cctx.restore();
    baseRasterReadyRef.current = true;
  }, []);

  const clipDetailRaster = useCallback(
    (
      rawCanvas: HTMLCanvasElement,
      clippedCanvas: HTMLCanvasElement,
      dw: number,
      dh: number,
      detailScale: number,
      vp: ViewportMetrics,
      t: ZoomTransform,
      path: Path2D
    ) => {
      if (clippedCanvas.width !== dw || clippedCanvas.height !== dh) {
        clippedCanvas.width = dw;
        clippedCanvas.height = dh;
      }
      const cctx = clippedCanvas.getContext('2d');
      if (!cctx) return;

      cctx.clearRect(0, 0, dw, dh);
      cctx.save();
      cctx.scale(detailScale, detailScale);
      cctx.translate(t.x, t.y);
      cctx.scale(t.k, t.k);
      cctx.translate(vp.offsetX, vp.offsetY);
      cctx.scale(vp.baseScale, vp.baseScale);
      cctx.clip(path);
      cctx.setTransform(1, 0, 0, 1, 0, 0);
      cctx.fillStyle = '#d9e0da';
      cctx.fillRect(0, 0, dw, dh);
      cctx.drawImage(rawCanvas, 0, 0);
      cctx.restore();
    },
    []
  );

  // Keep custom grid cache mirrored between main thread and worker so repeated renders avoid 1MB copies
  const resolveWorkerGridPayload = useCallback(
    (source: { grid: Uint8Array; mode: RasterPaintMode; gridId?: string }) => {
      if (source.mode === 'koppen' || source.mode === 'usda') {
        return {};
      }
      const gridId = source.gridId;
      if (!gridId) return { grid: source.grid };

      const cache = workerCustomGridIdsRef.current;
      const existingIdx = cache.indexOf(gridId);
      if (existingIdx !== -1) {
        cache.splice(existingIdx, 1);
        cache.push(gridId);
        return { gridId };
      }
      cache.push(gridId);
      if (cache.length > MAX_WORKER_CUSTOM_GRIDS) {
        cache.shift();
      }
      return { gridId, grid: source.grid };
    },
    []
  );

  // Spin up dedicated Web Worker for off-main-thread raster lookup & 4x4 B-spline smoothing
  useEffect(() => {
    if (typeof Worker === 'undefined') return;

    let worker: Worker;
    try {
      worker = new Worker(new URL('../workers/mapRaster.worker.ts', import.meta.url), {
        type: 'module',
      });
    } catch {
      return;
    }

    workerCustomGridIdsRef.current = [];
    rasterWorkerRef.current = worker;

    worker.onmessage = (event: MessageEvent<MapRasterWorkerResponse>) => {
      const msg = event.data;
      if (msg.type !== 'raster-result') return;

      if (msg.kind === 'base') {
        if (msg.requestId !== baseReqIdRef.current) return;
        if (!rawRasterCanvasRef.current) {
          rawRasterCanvasRef.current = document.createElement('canvas');
        }
        putPixelsOnCanvas(
          rawRasterCanvasRef.current,
          new Uint8ClampedArray(msg.pixels),
          msg.width,
          msg.height
        );
        clipBaseRaster(rawRasterCanvasRef.current, landPathRef.current);
        scheduleDrawRef.current();
        return;
      }

      if (msg.kind === 'detail') {
        if (msg.requestId !== detailReqIdRef.current) return;
        const vp = viewportRef.current;
        const t = transformRef.current;
        if (t.k <= DETAIL_ZOOM_THRESHOLD || makeViewKey(vp, t) !== msg.viewKey) {
          return;
        }
        const prev = detailRasterRef.current;
        const rawCanvas = prev?.rawCanvas ?? document.createElement('canvas');
        const clippedCanvas = prev?.clippedCanvas ?? document.createElement('canvas');
        putPixelsOnCanvas(
          rawCanvas,
          new Uint8ClampedArray(msg.pixels),
          msg.width,
          msg.height
        );
        clipDetailRaster(
          rawCanvas,
          clippedCanvas,
          msg.width,
          msg.height,
          msg.detailScale,
          vp,
          t,
          landPathRef.current
        );
        detailRasterRef.current = {
          rawCanvas,
          clippedCanvas,
          lookup: prev?.lookup ?? null,
          viewKey: msg.viewKey,
          detailScale: msg.detailScale,
          painted: true,
        };
        scheduleDrawRef.current();
      }
    };

    worker.onerror = () => {
      // Gracefully fall back to synchronous main-thread painting if worker fails to load
      if (rasterWorkerRef.current === worker) {
        rasterWorkerRef.current = null;
      }
      worker.terminate();
      if (!baseRasterReadyRef.current) {
        repaintOffscreenRasterRef.current();
      }
    };

    const initMsg: MapRasterWorkerRequest = {
      type: 'init',
      koppenVisual: dataset.koppenVisual,
      usdaVisual: dataset.usdaVisual,
    };
    worker.postMessage(initMsg);

    return () => {
      if (rasterWorkerRef.current === worker) {
        rasterWorkerRef.current = null;
      }
      workerCustomGridIdsRef.current = [];
      worker.terminate();
    };
  }, [clipBaseRaster, clipDetailRaster, dataset.koppenVisual, dataset.usdaVisual]);

  // Repaint & pre-clip the offscreen 1600x840 base raster to landPath ONCE per layer/filter change
  const repaintOffscreenRaster = useCallback(() => {
    const activeSet = selectedPlant ? null : highlightedZoneIds;
    const reqId = ++baseReqIdRef.current;
    const worker = rasterWorkerRef.current;

    if (worker) {
      const gridPayload = resolveWorkerGridPayload(activeRasterSource);
      const msg: MapRasterWorkerRequest = {
        type: 'render-base',
        requestId: reqId,
        mode: activeRasterSource.mode,
        activeZoneIds: activeSet ? Array.from(activeSet) : null,
        ...gridPayload,
      };
      worker.postMessage(msg);
      return;
    }

    // Synchronous main-thread fallback if Web Workers are unavailable
    if (!rawRasterCanvasRef.current) {
      rawRasterCanvasRef.current = document.createElement('canvas');
    }
    if (!fallbackBaseLookupRef.current) {
      fallbackBaseLookupRef.current = buildProjectionLookup(projection);
    }
    paintClimateRaster(
      rawRasterCanvasRef.current,
      fallbackBaseLookupRef.current,
      activeRasterSource.grid,
      activeRasterSource.mode,
      activeSet
    );
    clipBaseRaster(rawRasterCanvasRef.current, landPath);
    scheduleDrawRef.current();
  }, [
    activeRasterSource,
    clipBaseRaster,
    highlightedZoneIds,
    landPath,
    projection,
    resolveWorkerGridPayload,
    selectedPlant,
  ]);

  useEffect(() => {
    repaintOffscreenRasterRef.current = repaintOffscreenRaster;
  }, [repaintOffscreenRaster]);

  // Build & pre-clip viewport-resolution smoothed raster when zoomed in and idle
  const paintDetailRaster = useCallback(() => {
    const vp = viewportRef.current;
    const t = transformRef.current;

    if (t.k <= DETAIL_ZOOM_THRESHOLD) {
      detailReqIdRef.current += 1;
      if (detailRasterRef.current) {
        detailRasterRef.current = { ...detailRasterRef.current, painted: false };
      }
      return;
    }

    const viewKey = makeViewKey(vp, t);
    const dpr = window.devicePixelRatio || 1;
    let detailScale = Math.min(dpr, 1.15);
    if (vp.width * vp.height * detailScale * detailScale > MAX_DETAIL_PIXELS) {
      detailScale = Math.sqrt(MAX_DETAIL_PIXELS / Math.max(1, vp.width * vp.height));
    }
    const detailWidth = Math.max(1, Math.round(vp.width * detailScale));
    const detailHeight = Math.max(1, Math.round(vp.height * detailScale));
    const pixelsPerCell = (BASE_MAP_W / GRID_W) * vp.baseScale * t.k * detailScale;
    const activeSet = selectedPlant ? null : highlightedZoneIds;
    const lookupParams: ViewportLookupParams = {
      detailWidth,
      detailHeight,
      detailScale,
      baseScale: vp.baseScale,
      offsetX: vp.offsetX,
      offsetY: vp.offsetY,
      tx: t.x,
      ty: t.y,
      tk: t.k,
    };

    const reqId = ++detailReqIdRef.current;
    const worker = rasterWorkerRef.current;
    if (worker) {
      const gridPayload = resolveWorkerGridPayload(activeRasterSource);
      const msg: MapRasterWorkerRequest = {
        type: 'render-detail',
        requestId: reqId,
        viewKey,
        lookupParams,
        mode: activeRasterSource.mode,
        activeZoneIds: activeSet ? Array.from(activeSet) : null,
        pixelsPerCell,
        ...gridPayload,
      };
      worker.postMessage(msg);
      return;
    }

    // Synchronous main-thread fallback if Web Workers are unavailable
    const prev = detailRasterRef.current;
    const rawCanvas = prev?.rawCanvas ?? document.createElement('canvas');
    const clippedCanvas = prev?.clippedCanvas ?? document.createElement('canvas');
    const lookup =
      prev && prev.viewKey === viewKey && prev.lookup
        ? prev.lookup
        : buildViewportProjectionLookup(projection, lookupParams);

    paintClimateRaster(
      rawCanvas,
      lookup,
      activeRasterSource.grid,
      activeRasterSource.mode,
      activeSet,
      pixelsPerCell
    );
    clipDetailRaster(
      rawCanvas,
      clippedCanvas,
      lookup.width,
      lookup.height,
      detailScale,
      vp,
      t,
      landPath
    );
    detailRasterRef.current = {
      rawCanvas,
      clippedCanvas,
      lookup,
      viewKey,
      detailScale,
      painted: true,
    };
    scheduleDrawRef.current();
  }, [
    activeRasterSource,
    clipDetailRaster,
    highlightedZoneIds,
    landPath,
    projection,
    resolveWorkerGridPayload,
    selectedPlant,
  ]);

  // Ultra-fast 60fps canvas composite draw (zero GeoJSON projection, zero per-frame land clipping!)
  const drawViewport = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const raster = clippedRasterCanvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    const { width, height, baseScale, offsetX, offsetY } = viewportRef.current;
    const t = transformRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Warm cartographic paper background outside the globe
    ctx.fillStyle = '#e5ecee';
    ctx.fillRect(0, 0, width, height);

    // Apply zoom transform + base fit transform into 1600x840 map space
    ctx.translate(t.x, t.y);
    ctx.scale(t.k, t.k);
    ctx.translate(offsetX, offsetY);
    ctx.scale(baseScale, baseScale);

    const invScale = 1 / (t.k * baseScale);

    // 1. Ocean sphere fill (compiled Path2D)
    ctx.fillStyle = '#eef4f6';
    ctx.fill(spherePath);

    // 2. Subtle graticule lines over ocean
    if (showGraticule) {
      ctx.strokeStyle = 'rgba(72, 98, 96, 0.14)';
      ctx.lineWidth = 0.75 * invScale;
      ctx.stroke(graticulePath);
    }

    // 3. Pre-clipped climate / suitability raster (zero runtime polygon clipping!)
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = isDraggingRef.current ? 'low' : 'high';

    const detail = detailRasterRef.current;
    const currentViewKey = makeViewKey(viewportRef.current, t);
    if (detail && detail.painted && detail.viewKey === currentViewKey) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.drawImage(detail.clippedCanvas, 0, 0, width, height);
      ctx.restore();
    } else if (baseRasterReadyRef.current && raster) {
      ctx.drawImage(raster, 0, 0, BASE_MAP_W, BASE_MAP_H);
    } else {
      ctx.fillStyle = '#d9e0da';
      ctx.fill(landPath);
    }

    // 4. Crisp interior country borders (compiled Path2D)
    if (showBorders) {
      ctx.strokeStyle = 'rgba(28, 42, 36, 0.28)';
      ctx.lineWidth = 0.72 * invScale;
      ctx.lineJoin = 'bevel';
      ctx.stroke(bordersPath);
    }

    // 5. Delicate coastline ink outline (compiled Path2D)
    ctx.strokeStyle = 'rgba(34, 52, 46, 0.42)';
    ctx.lineWidth = 0.8 * invScale;
    ctx.lineJoin = 'bevel';
    ctx.stroke(landPath);

    // 6. Outer Natural Earth sphere frame (compiled Path2D)
    ctx.strokeStyle = 'rgba(54, 78, 72, 0.28)';
    ctx.lineWidth = 1.2 * invScale;
    ctx.stroke(spherePath);

    // 6b. Wild & naturalized GBIF sighting dots (expanded countries, or fallback sample for legacy saved plants)
    if (showWildDots && activeSightingDotGroups.length > 0) {
      const zoomBoost = Math.min(1.45, 0.92 + Math.log2(Math.max(1, t.k)) * 0.22);
      const coreR = 2.6 * zoomBoost * invScale;
      const haloR = 5.0 * zoomBoost * invScale;

      ctx.fillStyle = 'rgba(192, 86, 33, 0.20)';
      for (let g = 0; g < activeSightingDotGroups.length; g++) {
        const pts = activeSightingDotGroups[g];
        for (let i = 0; i < pts.length; i++) {
          const d = pts[i];
          ctx.beginPath();
          ctx.arc(d.mx, d.my, haloR, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.fillStyle = 'rgba(192, 86, 33, 0.92)';
      ctx.strokeStyle = 'rgba(252, 250, 245, 0.94)';
      ctx.lineWidth = 0.85 * invScale;
      for (let g = 0; g < activeSightingDotGroups.length; g++) {
        const pts = activeSightingDotGroups[g];
        for (let i = 0; i < pts.length; i++) {
          const d = pts[i];
          ctx.beginPath();
          ctx.arc(d.mx, d.my, coreR, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }

      // Highlight hovered or active clicked sighting dot with crisp focus ring
      const focusDot = selectedSighting?.dot ?? hoverSighting?.dot ?? null;
      if (focusDot) {
        const isSelected = Boolean(selectedSighting);
        ctx.beginPath();
        ctx.arc(focusDot.mx, focusDot.my, (isSelected ? 8.5 : 7.0) * invScale, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? 'rgba(20, 34, 28, 0.16)' : 'rgba(192, 86, 33, 0.28)';
        ctx.fill();

        ctx.beginPath();
        ctx.arc(focusDot.mx, focusDot.my, (isSelected ? 4.8 : 4.1) * invScale, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? '#1a2e25' : '#9c3f14';
        ctx.fill();
        ctx.lineWidth = 1.9 * invScale;
        ctx.strokeStyle = '#fcfaf5';
        ctx.stroke();
      }
    }

    // 6c. Progressive tiered orientation city labels with cached widths
    if (t.k > 2.0) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      const tier1Alpha = Math.min(1, (t.k - 2.0) / 0.6);
      const tier2Alpha = t.k > 4.2 ? Math.min(1, (t.k - 4.2) / 0.8) : 0;
      const tier3Alpha = t.k > 7.5 ? Math.min(1, (t.k - 7.5) / 1.1) : 0;

      const widthCache = cityWidthCacheRef.current;
      const placedBoxes: Array<[number, number, number, number]> = [];
      const pad = 8;
      let currentFont = '';

      for (let i = 0; i < projectedCities.length; i++) {
        const city = projectedCities[i];
        const alpha =
          city.tier === 1 ? tier1Alpha : city.tier === 2 ? tier2Alpha : tier3Alpha;
        if (alpha <= 0) continue;

        const sx = t.x + t.k * (offsetX + city.mx * baseScale);
        const sy = t.y + t.k * (offsetY + city.my * baseScale);
        if (sx < -40 || sx > width + 40 || sy < -20 || sy > height + 20) continue;

        const isTier1 = city.tier === 1;
        const isTier2 = city.tier === 2;
        const nextFont = isTier1
          ? '700 12px "Plus Jakarta Sans", sans-serif'
          : isTier2
            ? '600 11px "Plus Jakarta Sans", sans-serif'
            : '500 10.5px "Plus Jakarta Sans", sans-serif';

        if (nextFont !== currentFont) {
          ctx.font = nextFont;
          currentFont = nextFont;
        }

        const wKey = `${city.tier}:${city.name}`;
        let textW = widthCache.get(wKey);
        if (textW === undefined) {
          textW = ctx.measureText(city.name).width;
          widthCache.set(wKey, textW);
        }

        const boxX1 = sx - 4;
        const boxY1 = sy - 9;
        const boxX2 = sx + 8 + textW + pad;
        const boxY2 = sy + 9;

        let overlaps = false;
        for (let b = 0; b < placedBoxes.length; b++) {
          const [x1, y1, x2, y2] = placedBoxes[b];
          if (boxX1 < x2 && boxX2 > x1 && boxY1 < y2 && boxY2 > y1) {
            overlaps = true;
            break;
          }
        }
        if (overlaps) continue;
        placedBoxes.push([boxX1, boxY1, boxX2, boxY2]);

        ctx.globalAlpha = alpha;

        ctx.beginPath();
        ctx.arc(sx, sy, isTier1 ? 3.1 : isTier2 ? 2.5 : 2.0, 0, Math.PI * 2);
        ctx.fillStyle = isTier1 ? '#182821' : isTier2 ? '#243830' : '#3a5046';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(252, 250, 245, 0.94)';
        ctx.stroke();

        ctx.lineWidth = 3.4;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(252, 250, 245, 0.9)';
        ctx.strokeText(city.name, sx + 7, sy);
        ctx.fillStyle = isTier1 ? '#14221c' : isTier2 ? '#22362e' : '#324a40';
        ctx.fillText(city.name, sx + 7, sy);
      }

      ctx.restore();
    }

    // 6d. Expandable GBIF country sighting cluster pins (screen-space badges, largest drawn on top)
    if (showWildDots && hasCountryClusters) {
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      const drawCapsule = (cx: number, cy: number, halfW: number, r: number) => {
        const inner = Math.max(0, halfW - r);
        ctx.beginPath();
        if (inner <= 0.5) {
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
        } else {
          ctx.arc(cx - inner, cy, r, Math.PI * 0.5, Math.PI * 1.5);
          ctx.arc(cx + inner, cy, r, -Math.PI * 0.5, Math.PI * 0.5);
          ctx.closePath();
        }
      };

      const hoveredCode = hoverCluster?.cluster.countryCode ?? null;

      // Draw smallest-count countries first so major distribution countries sit cleanly on top
      for (let i = projectedCountryClusters.length - 1; i >= 0; i--) {
        const c = projectedCountryClusters[i];
        const sx = t.x + t.k * (offsetX + c.mx * baseScale);
        const sy = t.y + t.k * (offsetY + c.my * baseScale);
        if (sx < -44 || sx > width + 44 || sy < -30 || sy > height + 30) continue;

        const isExpanded = Boolean(expandedCountries[c.countryCode]);
        const isLoading = loadingCountryCodes.has(c.countryCode);
        const isHovered = hoveredCode === c.countryCode;

        if (isExpanded) {
          // Subtle compact collapse pill at centroid so expanded sightings stay unobstructed
          ctx.font = '700 9.5px "JetBrains Mono", monospace';
          const pillLabel = `${c.countryCode} −`;
          const r = isHovered ? 9.5 : 8.5;
          const halfW = Math.max(r, ctx.measureText(pillLabel).width / 2 + 6);

          drawCapsule(sx, sy, halfW, r);
          ctx.fillStyle = isHovered ? 'rgba(192, 86, 33, 0.95)' : 'rgba(252, 250, 245, 0.88)';
          ctx.fill();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = isHovered ? '#fcfaf5' : 'rgba(192, 86, 33, 0.85)';
          ctx.stroke();

          ctx.fillStyle = isHovered ? '#fcfaf5' : '#9c3f14';
          ctx.fillText(pillLabel, sx, sy + 0.5);
          continue;
        }

        const label = isLoading ? '…' : c.label;
        const baseR =
          c.count >= 10_000 ? 12.5 : c.count >= 1_000 ? 11.5 : c.count >= 100 ? 10.5 : 9.5;
        const r = isHovered ? baseR + 1.5 : baseR;
        ctx.font = '700 10px "JetBrains Mono", monospace';
        const textW = ctx.measureText(label).width;
        const halfW = Math.max(r, textW / 2 + 6.5);

        // Soft outer halo
        drawCapsule(sx, sy, halfW + 3.5, r + 3.5);
        ctx.fillStyle = isHovered ? 'rgba(192, 86, 33, 0.34)' : 'rgba(192, 86, 33, 0.20)';
        ctx.fill();

        // Main terracotta cluster badge
        drawCapsule(sx, sy, halfW, r);
        ctx.fillStyle = isLoading
          ? '#8c3b15'
          : isHovered
            ? '#a34416'
            : 'rgba(192, 86, 33, 0.94)';
        ctx.fill();
        ctx.lineWidth = isHovered ? 2 : 1.5;
        ctx.strokeStyle = '#fcfaf5';
        ctx.stroke();

        ctx.fillStyle = '#fcfaf5';
        ctx.fillText(label, sx, sy + 0.5);
      }

      ctx.restore();
    }

    // 7. Pinned botanical location marker (constant screen size)
    if (projectedPin) {
      const [mx, my] = projectedPin;
      ctx.beginPath();
      ctx.arc(mx, my, 13 * invScale, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(192, 86, 33, 0.22)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(mx, my, 6.2 * invScale, 0, Math.PI * 2);
      ctx.fillStyle = '#c05621';
      ctx.fill();
      ctx.lineWidth = 2.2 * invScale;
      ctx.strokeStyle = '#fcfaf5';
      ctx.stroke();
    }

    ctx.restore();
  }, [
    activeSightingDotGroups,
    bordersPath,
    expandedCountries,
    graticulePath,
    hasCountryClusters,
    hoverCluster,
    hoverSighting,
    landPath,
    loadingCountryCodes,
    projectedCities,
    projectedCountryClusters,
    projectedPin,
    selectedSighting,
    showBorders,
    showGraticule,
    showWildDots,
    spherePath,
  ]);

  // Coalesce high-frequency mouse/wheel zoom events to 1 draw per display frame
  const scheduleDraw = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      drawViewport();
    });
  }, [drawViewport]);

  useEffect(() => {
    scheduleDrawRef.current = scheduleDraw;
  }, [scheduleDraw]);

  // Schedule high-res viewport smoothing pass after zoom/pan/resize settles
  useEffect(() => {
    scheduleDetailRef.current = (delayMs: number) => {
      if (detailTimerRef.current !== null) {
        window.clearTimeout(detailTimerRef.current);
        detailTimerRef.current = null;
      }
      if (transformRef.current.k <= DETAIL_ZOOM_THRESHOLD) {
        detailReqIdRef.current += 1;
        if (detailRasterRef.current) {
          detailRasterRef.current = { ...detailRasterRef.current, painted: false };
        }
        return;
      }
      detailTimerRef.current = window.setTimeout(() => {
        detailTimerRef.current = null;
        paintDetailRaster();
      }, delayMs);
    };
  }, [paintDetailRaster]);

  useEffect(() => {
    return () => {
      if (detailTimerRef.current !== null) {
        window.clearTimeout(detailTimerRef.current);
      }
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  // Repaint climate/suitability raster ONLY when layer, filter, plant, or twin overlay changes
  useEffect(() => {
    repaintOffscreenRaster();
    if (transformRef.current.k > DETAIL_ZOOM_THRESHOLD) {
      paintDetailRaster();
    }
  }, [repaintOffscreenRaster, paintDetailRaster]);

  // Redraw vector overlays (borders, graticule, pin, wild dots) without touching the climate raster
  useEffect(() => {
    drawViewport();
  }, [drawViewport]);

  // Handle responsive container sizing
  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(320, rect.width);
      const height = Math.max(320, rect.height);
      const dpr = window.devicePixelRatio || 1;

      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;

      const isCompact = width <= 768;
      const topPad = isCompact ? 64 : 76;
      const bottomPad = isCompact ? 74 : 56;
      const leftPad = width >= 1024 ? 326 : isCompact ? 10 : 20;
      const rightPad = isCompact ? 10 : 24;
      const availW = Math.max(240, width - leftPad - rightPad);
      const availH = Math.max(220, height - topPad - bottomPad);
      const baseScale = Math.min(availW / BASE_MAP_W, availH / BASE_MAP_H);
      const offsetX = leftPad + (availW - BASE_MAP_W * baseScale) / 2;
      const offsetY = topPad + (availH - BASE_MAP_H * baseScale) / 2;

      viewportRef.current = { width, height, baseScale, offsetX, offsetY };
      drawViewport();
      scheduleDetailRef.current(120);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(container);
    return () => ro.disconnect();
  }, [drawViewport]);

  // Attach d3-zoom behavior (zero React setState during drag/zoom!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const zoomBehavior = zoom<HTMLCanvasElement, unknown>()
      .scaleExtent([0.8, 25])
      .on('start', () => {
        isDraggingRef.current = true;
        canvas.classList.add('is-dragging');
        setHoverInfo(null);
        setHoverClusterState(null);
        setHoverSightingState(null);
      })
      .on('zoom', (event) => {
        transformRef.current = event.transform;
        if (zoomPercentElRef.current) {
          zoomPercentElRef.current.textContent = `${Math.round(event.transform.k * 100)}%`;
        }
        scheduleDraw();
        scheduleDetailRef.current(220);
      })
      .on('end', () => {
        isDraggingRef.current = false;
        canvas.classList.remove('is-dragging');
        scheduleDraw();
        scheduleDetailRef.current(120);
      });

    zoomBehaviorRef.current = zoomBehavior;
    const sel = select(canvas);
    sel.call(zoomBehavior);

    return () => {
      sel.on('.zoom', null);
    };
  }, [scheduleDraw]);

  // Smooth fly-to when user searches a city or clicks a plant's native region
  useEffect(() => {
    if (!flyToTarget || !canvasRef.current || !zoomBehaviorRef.current) return;
    const pt = projection([flyToTarget.lon, flyToTarget.lat]);
    if (!pt) return;

    const { width, height, baseScale, offsetX, offsetY } = viewportRef.current;
    const targetK = flyToTarget.zoomLevel ?? 4.5;
    const mapScreenX = offsetX + pt[0] * baseScale;
    const mapScreenY = offsetY + pt[1] * baseScale;

    const tx = width / 2 - mapScreenX * targetK;
    const targetCenterY = width <= 768 ? height * 0.31 : height / 2;
    const ty = targetCenterY - mapScreenY * targetK;
    const nextTransform = zoomIdentity.translate(tx, ty).scale(targetK);

    select(canvasRef.current)
      .transition()
      .duration(600)
      .call(zoomBehaviorRef.current.transform as never, nextTransform);
  }, [flyToTarget, projection]);

  // Convert screen mouse coordinates -> geographic [lon, lat]
  const screenToGeo = useCallback(
    (clientX: number, clientY: number): [number, number] | null => {
      const canvas = canvasRef.current;
      if (!canvas || !projection.invert) return null;

      const rect = canvas.getBoundingClientRect();
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;

      const t = transformRef.current;
      const { baseScale, offsetX, offsetY } = viewportRef.current;

      const mapX = ((sx - t.x) / t.k - offsetX) / baseScale;
      const mapY = ((sy - t.y) / t.k - offsetY) / baseScale;

      const coords = projection.invert([mapX, mapY]);
      if (!coords) return null;

      const [lon, lat] = coords;
      if (lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;

      const fwd = projection([lon, lat]);
      if (!fwd || Math.abs(fwd[0] - mapX) > 2.5 || Math.abs(fwd[1] - mapY) > 2.5) {
        return null;
      }
      return [lon, lat];
    },
    [projection]
  );

  // Hit-test screen-space country sighting cluster pins (largest-count pins checked first to match draw z-order)
  const hitTestCountryCluster = useCallback(
    (clientX: number, clientY: number): ProjectedCountryCluster | null => {
      if (!showWildDots || !hasCountryClusters) return null;
      const canvas = canvasRef.current;
      if (!canvas) return null;

      const rect = canvas.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const t = transformRef.current;
      const { baseScale, offsetX, offsetY } = viewportRef.current;
      const touchPad = isCoarsePointer() ? 8 : 0;

      for (let i = 0; i < projectedCountryClusters.length; i++) {
        const c = projectedCountryClusters[i];
        const sx = t.x + t.k * (offsetX + c.mx * baseScale);
        const sy = t.y + t.k * (offsetY + c.my * baseScale);
        const isExpanded = Boolean(expandedCountries[c.countryCode]);
        const halfH = (isExpanded ? 11 : 14) + touchPad;
        const halfW = (isExpanded ? 22 : Math.max(15, c.label.length * 4 + 10)) + touchPad;
        if (Math.abs(px - sx) <= halfW && Math.abs(py - sy) <= halfH) {
          return c;
        }
      }
      return null;
    },
    [expandedCountries, hasCountryClusters, projectedCountryClusters, showWildDots]
  );

  // Hit-test screen-space expanded wild sighting dots (picks closest dot within 9.5px desktop / 18px touch)
  const hitTestSightingDot = useCallback(
    (clientX: number, clientY: number): ProjectedSightingDot | null => {
      if (!showWildDots || activeSightingDotGroups.length === 0) return null;
      const canvas = canvasRef.current;
      if (!canvas) return null;

      const rect = canvas.getBoundingClientRect();
      const px = clientX - rect.left;
      const py = clientY - rect.top;
      const t = transformRef.current;
      const { baseScale, offsetX, offsetY } = viewportRef.current;

      const maxDist = isCoarsePointer() ? 18 : 9.5;
      const maxDistSq = maxDist * maxDist;
      let bestDot: ProjectedSightingDot | null = null;
      let bestDistSq = maxDistSq;

      for (const group of activeSightingDotGroups) {
        for (let i = 0; i < group.length; i++) {
          const d = group[i];
          const sx = t.x + t.k * (offsetX + d.mx * baseScale);
          const sy = t.y + t.k * (offsetY + d.my * baseScale);
          const dx = px - sx;
          const dy = py - sy;
          const distSq = dx * dx + dy * dy;
          if (distSq <= bestDistSq) {
            bestDistSq = distSq;
            bestDot = d;
          }
        }
      }
      return bestDot;
    },
    [activeSightingDotGroups, showWildDots]
  );

  const handleMouseMove = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (isDraggingRef.current || !supportsFineHover()) return;

      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;

      const hitCluster = hitTestCountryCluster(e.clientX, e.clientY);
      if (hitCluster) {
        setHoverCluster({
          cluster: hitCluster,
          x,
          y,
          preferLeft: x > rect.width - 270,
          preferTop: y > rect.height - 140,
        });
        if (hoverSighting) setHoverSighting(null);
        setHoverInfo(null);
        onHoverZoneChange?.(null);
        return;
      }
      if (hoverCluster) {
        setHoverCluster(null);
      }

      const hitDot = hitTestSightingDot(e.clientX, e.clientY);
      if (hitDot) {
        setHoverSighting({
          dot: hitDot,
          x,
          y,
          preferLeft: x > rect.width - 270,
          preferTop: y > rect.height - 130,
        });
        setHoverInfo(null);
        onHoverZoneChange?.(null);
        return;
      }
      if (hoverSighting) {
        setHoverSighting(null);
      }

      const geo = screenToGeo(e.clientX, e.clientY);
      if (!geo) {
        setHoverInfo(null);
        onHoverZoneChange?.(null);
        return;
      }
      const [lon, lat] = geo;
      const pt = getClimateAt(dataset, lat, lon, { includeCountry: false });
      if (!pt) {
        setHoverInfo(null);
        onHoverZoneChange?.(null);
        return;
      }

      const plantVerdict =
        hasSuitabilityModel && selectedPlant
          ? evaluatePlantAtLocation(selectedPlant, pt).verdict
          : undefined;
      const twinVerdict: 'exact' | 'close' | 'different' | undefined =
        !selectedPlant && activeLocationFilter
          ? pt.koppen.id === activeLocationFilter.koppenId &&
            pt.usda.id === activeLocationFilter.usdaId
            ? 'exact'
            : pt.koppen.id === activeLocationFilter.koppenId &&
                Math.abs(pt.usda.id - activeLocationFilter.usdaId) === 1
              ? 'close'
              : 'different'
          : undefined;

      setHoverInfo({
        point: pt,
        x,
        y,
        preferLeft: x > rect.width - 270,
        preferTop: y > rect.height - 150,
        plantVerdict,
        twinVerdict,
      });
      onHoverZoneChange?.(layerMode === 'koppen' ? pt.koppen.id : pt.usda.id);
    },
    [
      activeLocationFilter,
      dataset,
      hasSuitabilityModel,
      hitTestCountryCluster,
      hitTestSightingDot,
      hoverCluster,
      hoverSighting,
      layerMode,
      onHoverZoneChange,
      screenToGeo,
      selectedPlant,
      setHoverCluster,
      setHoverSighting,
    ]
  );

  const handleMouseLeave = useCallback(() => {
    setHoverInfo(null);
    setHoverClusterState(null);
    setHoverSightingState(null);
    onHoverZoneChange?.(null);
  }, [onHoverZoneChange]);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.isPrimary) return;
    dragStartRef.current = { x: e.clientX, y: e.clientY };
  }, []);

  const handleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const start = dragStartRef.current;
      dragStartRef.current = null;
      if (start) {
        const dx = e.clientX - start.x;
        const dy = e.clientY - start.y;
        const maxSlopSq = isCoarsePointer() ? 144 : 25;
        if (dx * dx + dy * dy > maxSlopSq) return;
      }

      const hitCluster = hitTestCountryCluster(e.clientX, e.clientY);
      if (hitCluster) {
        handleToggleCountryCluster(hitCluster);
        return;
      }

      const hitDot = hitTestSightingDot(e.clientX, e.clientY);
      if (hitDot) {
        handleSelectSightingDot(hitDot);
        return;
      }

      const geo = screenToGeo(e.clientX, e.clientY);
      if (!geo) return;
      const [lon, lat] = geo;
      const point = getClimateAt(dataset, lat, lon, {
        includeCountry: true,
        snapCoastal: true,
      });
      if (point) {
        onSelectLocation(point);
      }
    },
    [
      dataset,
      handleSelectSightingDot,
      handleToggleCountryCluster,
      hitTestCountryCluster,
      hitTestSightingDot,
      onSelectLocation,
      screenToGeo,
    ]
  );

  const handleInspectSightingClimate = useCallback(
    (lat: number, lon: number) => {
      const point = getClimateAt(dataset, lat, lon, {
        includeCountry: true,
        snapCoastal: true,
      });
      if (point) {
        onSelectLocation(point);
      }
    },
    [dataset, onSelectLocation]
  );

  const handleZoomBy = (factor: number) => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    if (!canvas || !zb) return;
    select(canvas).transition().duration(240).call(zb.scaleBy as never, factor);
  };

  const handleResetView = () => {
    const canvas = canvasRef.current;
    const zb = zoomBehaviorRef.current;
    if (!canvas || !zb) return;
    select(canvas).transition().duration(420).call(zb.transform as never, zoomIdentity);
  };

  const tooltipStyle = useMemo(() => {
    if (!hoverInfo) return undefined;
    return {
      left: `${hoverInfo.preferLeft ? hoverInfo.x - 16 : hoverInfo.x + 16}px`,
      top: `${hoverInfo.preferTop ? hoverInfo.y - 16 : hoverInfo.y + 16}px`,
      transform: `translate(${hoverInfo.preferLeft ? '-100%' : '0'}, ${hoverInfo.preferTop ? '-100%' : '0'})`,
    };
  }, [hoverInfo]);

  const clusterTooltipStyle = useMemo(() => {
    if (!hoverCluster) return undefined;
    return {
      left: `${hoverCluster.preferLeft ? hoverCluster.x - 16 : hoverCluster.x + 16}px`,
      top: `${hoverCluster.preferTop ? hoverCluster.y - 16 : hoverCluster.y + 16}px`,
      transform: `translate(${hoverCluster.preferLeft ? '-100%' : '0'}, ${hoverCluster.preferTop ? '-100%' : '0'})`,
    };
  }, [hoverCluster]);

  const sightingTooltipStyle = useMemo(() => {
    if (!hoverSighting) return undefined;
    return {
      left: `${hoverSighting.preferLeft ? hoverSighting.x - 16 : hoverSighting.x + 16}px`,
      top: `${hoverSighting.preferTop ? hoverSighting.y - 16 : hoverSighting.y + 16}px`,
      transform: `translate(${hoverSighting.preferLeft ? '-100%' : '0'}, ${hoverSighting.preferTop ? '-100%' : '0'})`,
    };
  }, [hoverSighting]);

  const expandedList = Object.values(expandedCountries);
  const hasAnySightings =
    hasCountryClusters ||
    Boolean(selectedPlant?.wildObservations && selectedPlant.wildObservations.length > 0);

  const sightingDetail = selectedSighting?.detail ?? null;
  const sightingPlace = useMemo(() => {
    if (!selectedSighting) return null;
    const parts: string[] = [];
    const candidates = [
      sightingDetail?.locality,
      sightingDetail?.stateProvince,
      sightingDetail?.country ?? selectedSighting.dot.countryName,
    ];
    for (const part of candidates) {
      const trimmed = part?.trim();
      if (trimmed && !parts.some((p) => p.toLowerCase() === trimmed.toLowerCase())) {
        parts.push(trimmed);
      }
    }
    return parts.length > 0 ? parts.join(', ') : null;
  }, [selectedSighting, sightingDetail]);

  const sightingDateLabel = sightingDetail ? formatSightingDate(sightingDetail) : null;
  const sightingUncertainty = sightingDetail
    ? formatUncertainty(sightingDetail.coordinateUncertaintyInMeters)
    : null;
  const sightingStatusBadges = useMemo(() => {
    if (!sightingDetail) return [];
    const out: string[] = [];
    const est = formatStatusBadge(sightingDetail.establishmentMeans);
    const deg = formatStatusBadge(sightingDetail.degreeOfEstablishment);
    if (est) out.push(est);
    if (deg && deg.toLowerCase() !== est?.toLowerCase()) out.push(deg);
    return out;
  }, [sightingDetail]);

  return (
    <div ref={containerRef} className="map-stage" id="world-climate-map-stage">
      <canvas
        ref={canvasRef}
        id="world-climate-canvas"
        className={`map-canvas ${hoverInfo || hoverCluster || hoverSighting ? 'is-land' : ''}`}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onPointerDown={handlePointerDown}
        onClick={handleClick}
        aria-label="Interactive world climate zones and plant suitability map"
      />

      {/* Active Plant Suitability Overlay Floating Banner */}
      {selectedPlant && (
        <div className="suitability-banner" role="status" aria-live="polite">
          <div className="suitability-banner__title">
            <Sprout size={14} className="suitability-banner__icon" />
            <span>
              {hasSuitabilityModel ? 'Range for ' : 'Viewing '}
              <strong>{selectedPlant.commonName}</strong>
            </span>
          </div>
          {hasSuitabilityModel && (
            <div className="suitability-legend">
              <span className="suitability-key">
                <span className="suitability-dot suitability-dot--thrives" />
                Thrives
              </span>
              <span className="suitability-key">
                <span className="suitability-dot suitability-dot--care" />
                With care
              </span>
              <span className="suitability-key">
                <span className="suitability-dot suitability-dot--unlikely" />
                Unlikely
              </span>
            </div>
          )}
          {hasAnySightings && (
            <button
              type="button"
              id="toggle-wild-sightings-btn"
              className={`suitability-clear-btn ${showWildDots ? 'is-active' : ''}`}
              onClick={() => {
                if (showWildDots) {
                  handleCloseSightingDetail();
                  setHoverSightingState(null);
                  setHoverClusterState(null);
                }
                setShowWildDots(!showWildDots);
              }}
              aria-pressed={showWildDots}
              title={
                hasCountryClusters
                  ? showWildDots
                    ? 'Hide wild & naturalized GBIF sightings (click any country pin on the map to expand)'
                    : 'Show wild & naturalized GBIF country clusters on map'
                  : showWildDots
                    ? 'Hide wild & naturalized GBIF sightings on map'
                    : 'Show wild & naturalized GBIF sightings on map'
              }
            >
              <span className="suitability-dot suitability-dot--wild" />
              {showWildDots ? <Eye size={11} /> : <EyeOff size={11} />}
              <span>
                {hasCountryClusters
                  ? `Wild & naturalized · ${projectedCountryClusters.length} ${
                      projectedCountryClusters.length === 1 ? 'country' : 'countries'
                    }`
                  : `Wild & naturalized (${selectedPlant.wildObservations?.length ?? 0})`}
              </span>
            </button>
          )}
          {showWildDots && expandedList.length > 0 && (
            <div className="expanded-country-chips">
              {expandedList.map((entry) => (
                <button
                  key={entry.countryCode}
                  type="button"
                  className="suitability-clear-btn is-active"
                  onClick={() => {
                    const cluster = projectedCountryClusters.find(
                      (c) => c.countryCode === entry.countryCode
                    );
                    if (cluster) handleToggleCountryCluster(cluster);
                  }}
                  title={`Showing ${entry.points.length} distinct locations (${entry.rawFetched.toLocaleString()} fetched of ${entry.totalCount.toLocaleString()} GBIF sightings in ${entry.countryName}). Click to collapse.`}
                >
                  <span>
                    {entry.countryName} ({entry.points.length}/
                    {formatCompactSightingCount(entry.totalCount)})
                  </span>
                  <X size={11} />
                </button>
              ))}
              {expandedList.length > 1 && (
                <button
                  type="button"
                  className="suitability-clear-btn"
                  onClick={handleCollapseAllCountries}
                  title="Collapse all expanded country pins"
                >
                  <span>Collapse all</span>
                </button>
              )}
            </div>
          )}
          <button
            type="button"
            className="suitability-clear-btn"
            onClick={() => onLocatePlantOrigin(selectedPlant)}
            title={`Fly to ${selectedPlant.nativeOriginLabel}`}
          >
            <Compass size={12} />
            <span>{selectedPlant.originRegion}</span>
          </button>
          <button
            type="button"
            className="suitability-clear-btn"
            onClick={onClearSelectedPlant}
            title="Return to climate map"
          >
            <X size={13} />
            <span>Climate map</span>
          </button>
        </div>
      )}

      {/* Active City Climate Twins Overlay Floating Banner (Köppen ∩ USDA Intersection) */}
      {!selectedPlant && activeLocationFilter && twinRange && (
        <div className="suitability-banner" role="status" aria-live="polite">
          <div className="suitability-banner__title">
            <MapPin size={14} className="suitability-banner__icon" />
            <span>
              Climate twins for <strong>{activeLocationFilter.label}</strong>
              <span className="twin-banner-codes">
                {' '}
                ({KOPPEN_BY_ID[activeLocationFilter.koppenId]?.code ?? ''} ∩{' '}
                {USDA_BY_ID[activeLocationFilter.usdaId]?.code ?? ''})
              </span>
            </span>
          </div>
          <div className="suitability-legend">
            <span className="suitability-key">
              <span className="suitability-dot suitability-dot--thrives" />
              Exact ({twinRange.exactPct.toFixed(1)}%)
            </span>
            <span className="suitability-key">
              <span className="suitability-dot suitability-dot--twin-close" />
              ±1 half-zone ({twinRange.closePct.toFixed(1)}%)
            </span>
          </div>
          <button
            type="button"
            className="suitability-clear-btn"
            onClick={onClearLocationFilter}
            title="Clear city climate twin overlay"
          >
            <X size={13} />
            <span>Climate map</span>
          </button>
        </div>
      )}

      {/* Country Sighting Cluster Hover Tooltip */}
      {hoverCluster && clusterTooltipStyle && (
        <div className="map-tooltip" style={clusterTooltipStyle} role="status" aria-live="polite">
          <div className="map-tooltip__header">
            <span className="suitability-dot suitability-dot--wild" />
            <span className="map-tooltip__code">{hoverCluster.cluster.countryName}</span>
            <span className="map-tooltip__name">({hoverCluster.cluster.countryCode})</span>
          </div>
          <div className="map-tooltip__meta">
            <span>
              <strong>{hoverCluster.cluster.count.toLocaleString()}</strong> wild &amp; naturalized
              sightings (GBIF)
            </span>
          </div>
          <div className="map-tooltip__hint">
            {loadingCountryCodes.has(hoverCluster.cluster.countryCode)
              ? 'Loading sightings in this country…'
              : expandedCountries[hoverCluster.cluster.countryCode]
                ? `Showing ${expandedCountries[hoverCluster.cluster.countryCode].points.length} locations · Click to collapse`
                : 'Click pin to expand sightings in this country'}
          </div>
        </div>
      )}

      {/* Individual Wild Sighting Dot Hover Tooltip */}
      {!hoverCluster && hoverSighting && sightingTooltipStyle && (
        <div className="map-tooltip" style={sightingTooltipStyle} role="status" aria-live="polite">
          <div className="map-tooltip__header">
            <span className="suitability-dot suitability-dot--wild" />
            <span className="map-tooltip__code">
              {hoverSighting.dot.countryName ?? 'Wild & naturalized sighting'}
            </span>
          </div>
          <div className="map-tooltip__meta">
            <span className="mono-coords">
              {formatCoords(hoverSighting.dot.lat, hoverSighting.dot.lon)}
            </span>
          </div>
          <div className="map-tooltip__hint">
            {hoverSighting.dot.gbifKey
              ? 'Click dot to load full GBIF record'
              : 'Click dot to inspect coordinates'}
          </div>
        </div>
      )}

      {/* Featherlight Cursor Tooltip */}
      {!hoverCluster && !hoverSighting && hoverInfo && tooltipStyle && (
        <div className="map-tooltip" style={tooltipStyle} role="status" aria-live="polite">
          {selectedPlant && hoverInfo.plantVerdict && (
            <div className={`map-tooltip__verdict map-tooltip__verdict--${hoverInfo.plantVerdict}`}>
              <span>
                {selectedPlant.commonName}:{' '}
                <strong>
                  {hoverInfo.plantVerdict === 'thrives'
                    ? 'Thrives here'
                    : hoverInfo.plantVerdict === 'survives-with-care'
                      ? 'Survives with care'
                      : 'Unlikely here'}
                </strong>
              </span>
            </div>
          )}
          {!selectedPlant && activeLocationFilter && hoverInfo.twinVerdict && (
            <div
              className={`map-tooltip__verdict map-tooltip__verdict--${
                hoverInfo.twinVerdict === 'exact'
                  ? 'thrives'
                  : hoverInfo.twinVerdict === 'close'
                    ? 'survives-with-care'
                    : 'unlikely'
              }`}
            >
              <span>
                {activeLocationFilter.label}:{' '}
                <strong>
                  {hoverInfo.twinVerdict === 'exact'
                    ? 'Exact climate twin'
                    : hoverInfo.twinVerdict === 'close'
                      ? 'Close twin (±1 half-zone)'
                      : 'Different climate'}
                </strong>
              </span>
            </div>
          )}
          <div className="map-tooltip__header">
            <span
              className="swatch-dot"
              style={{
                backgroundColor:
                  layerMode === 'koppen'
                    ? hoverInfo.point.koppen.color
                    : hoverInfo.point.usda.color,
              }}
            />
            <span className="map-tooltip__code">
              {layerMode === 'koppen'
                ? hoverInfo.point.koppen.code
                : `Zone ${hoverInfo.point.usda.code}`}
            </span>
            <span className="map-tooltip__name">
              {layerMode === 'koppen'
                ? hoverInfo.point.koppen.name
                : hoverInfo.point.usda.winterProfile}
            </span>
          </div>
          <div className="map-tooltip__meta">
            <span>
              {layerMode === 'koppen'
                ? `USDA ${hoverInfo.point.usda.code}`
                : `Köppen ${hoverInfo.point.koppen.code}`}
            </span>
            <span className="meta-sep">·</span>
            <span>Min {formatTemp(hoverInfo.point.vitals.extremeMinC, tempUnit, 0)}</span>
            <span className="meta-sep">·</span>
            <span className="mono-coords">
              {formatCoords(hoverInfo.point.lat, hoverInfo.point.lon)}
            </span>
          </div>
          <div className="map-tooltip__hint">Click to inspect climate &amp; matching flora</div>
        </div>
      )}

      {/* Lazy-Loaded GBIF Wild Sighting Detail Card */}
      {showWildDots && selectedSighting && (
        <aside
          className="sighting-popover"
          aria-label="Wild sighting record details"
          role="dialog"
        >
          <div className="sighting-popover__header">
            <div className="sighting-popover__title">
              <span className="suitability-dot suitability-dot--wild" />
              <strong>
                {sightingDetail
                  ? formatBasisOfRecord(sightingDetail.basisOfRecord)
                  : 'Wild sighting (GBIF)'}
              </strong>
              {selectedSighting.dot.gbifKey && (
                <span className="sighting-popover__id">#{selectedSighting.dot.gbifKey}</span>
              )}
            </div>
            <button
              type="button"
              className="sighting-popover__close"
              onClick={handleCloseSightingDetail}
              aria-label="Close sighting details"
              title="Close sighting details"
            >
              <X size={14} />
            </button>
          </div>

          {selectedSighting.loading ? (
            <div className="sighting-popover__loading">
              <Loader2 size={15} className="sighting-popover__spin" />
              <span>Loading GBIF occurrence record…</span>
            </div>
          ) : selectedSighting.error ? (
            <div className="sighting-popover__body">
              <p className="sighting-popover__error">
                Could not fetch full GBIF details right now.
              </p>
              <div className="sighting-popover__meta">
                {selectedSighting.dot.countryName && (
                  <span>{selectedSighting.dot.countryName}</span>
                )}
                <span className="mono-coords">
                  {formatCoords(selectedSighting.dot.lat, selectedSighting.dot.lon)}
                </span>
              </div>
            </div>
          ) : (
            <div className="sighting-popover__body">
              <div className="sighting-popover__main">
                {sightingDetail?.photoUrl && !selectedSighting.photoFailed && (
                  <a
                    href={sightingDetail.photoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="sighting-popover__thumb-link"
                    title="Open full observation photo"
                  >
                    <img
                      src={sightingDetail.photoUrl}
                      alt={`${selectedPlant?.commonName ?? 'Plant'} sighting`}
                      className="sighting-popover__thumb"
                      loading="lazy"
                      onError={() =>
                        setSelectedSightingState((prev) =>
                          prev ? { ...prev, photoFailed: true } : prev
                        )
                      }
                    />
                  </a>
                )}

                <div className="sighting-popover__info">
                  {sightingPlace && (
                    <div className="sighting-popover__place">{sightingPlace}</div>
                  )}

                  <div className="sighting-popover__meta">
                    {sightingDateLabel && (
                      <span className="sighting-popover__meta-item">
                        <Calendar size={11} />
                        {sightingDateLabel}
                      </span>
                    )}
                    {typeof sightingDetail?.elevation === 'number' && (
                      <span className="sighting-popover__meta-item">
                        <Mountain size={11} />
                        {Math.round(sightingDetail.elevation).toLocaleString()} m
                      </span>
                    )}
                    <span className="mono-coords">
                      {formatCoords(selectedSighting.dot.lat, selectedSighting.dot.lon)}
                    </span>
                    {sightingUncertainty && (
                      <span className="sighting-popover__uncertainty" title="Coordinate uncertainty">
                        {sightingUncertainty}
                      </span>
                    )}
                  </div>

                  {sightingStatusBadges.length > 0 && (
                    <div className="sighting-popover__badges">
                      {sightingStatusBadges.map((badge) => (
                        <span key={badge} className="sighting-popover__badge">
                          {badge}
                        </span>
                      ))}
                    </div>
                  )}

                  {(sightingDetail?.recordedBy ||
                    sightingDetail?.datasetName ||
                    sightingDetail?.institutionCode) && (
                    <dl className="sighting-popover__facts">
                      {sightingDetail.recordedBy && (
                        <div>
                          <dt>Observer</dt>
                          <dd>{sightingDetail.recordedBy}</dd>
                        </div>
                      )}
                      {(sightingDetail.datasetName || sightingDetail.institutionCode) && (
                        <div>
                          <dt>Dataset</dt>
                          <dd>
                            {sightingDetail.datasetName ?? sightingDetail.institutionCode}
                          </dd>
                        </div>
                      )}
                    </dl>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="sighting-popover__footer">
            <button
              type="button"
              className="sighting-popover__action"
              onClick={() =>
                handleInspectSightingClimate(selectedSighting.dot.lat, selectedSighting.dot.lon)
              }
            >
              <MapPin size={12} />
              <span>Inspect climate here</span>
            </button>
            <div className="sighting-popover__links">
              {selectedSighting.error && selectedSighting.dot.gbifKey && (
                <button
                  type="button"
                  className="sighting-popover__retry"
                  onClick={() => handleSelectSightingDot(selectedSighting.dot)}
                >
                  Retry
                </button>
              )}
              {sightingDetail?.referenceUrl && (
                <a
                  href={sightingDetail.referenceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sighting-popover__link"
                >
                  <span>Source</span>
                  <ExternalLink size={11} />
                </a>
              )}
              {(sightingDetail?.gbifUrl || selectedSighting.dot.gbifKey) && (
                <a
                  href={
                    sightingDetail?.gbifUrl ??
                    `https://www.gbif.org/occurrence/${selectedSighting.dot.gbifKey}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="sighting-popover__link"
                >
                  <span>GBIF</span>
                  <ExternalLink size={11} />
                </a>
              )}
            </div>
          </div>
        </aside>
      )}

      {/* Bottom-Center Map Controls */}
      <div className="map-controls" aria-label="Map navigation controls">
        <div className="map-control-group">
          <button
            type="button"
            id="map-zoom-in"
            className="map-ctrl-btn"
            onClick={() => handleZoomBy(1.55)}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            id="map-zoom-out"
            className="map-ctrl-btn"
            onClick={() => handleZoomBy(1 / 1.55)}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <Minus size={16} />
          </button>
          <button
            type="button"
            id="map-reset-view"
            className="map-ctrl-btn"
            onClick={handleResetView}
            title="Reset world view"
            aria-label="Reset world view"
          >
            <RotateCcw size={15} />
          </button>
        </div>

        <div className="map-control-group">
          <button
            type="button"
            id="toggle-borders-btn"
            className={`map-ctrl-btn ${showBorders ? 'is-active' : ''}`}
            onClick={() => setShowBorders((v) => !v)}
            title="Toggle country borders"
            aria-label="Toggle country borders"
            aria-pressed={showBorders}
          >
            <Globe size={15} />
          </button>
          <button
            type="button"
            id="toggle-graticule-btn"
            className={`map-ctrl-btn ${showGraticule ? 'is-active' : ''}`}
            onClick={() => setShowGraticule((v) => !v)}
            title="Toggle latitude/longitude grid"
            aria-label="Toggle latitude and longitude graticule"
            aria-pressed={showGraticule}
          >
            <Grid3X3 size={15} />
          </button>
        </div>
      </div>

      {/* Bottom-Right Attribution */}
      <div className="map-attribution">
        <span>Natural Earth Projection</span>
        <span className="meta-sep">·</span>
        <span ref={zoomPercentElRef}>100%</span>
        <span className="meta-sep">·</span>
        <span>Köppen-Geiger (Rubel et al.) &amp; NASA GLDAS 0.25°</span>
      </div>
    </div>
  );
}
