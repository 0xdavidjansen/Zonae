import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Globe2,
  Heart,
  Layers,
  Leaf,
  Loader2,
  PanelLeftClose,
  RotateCcw,
  Search,
  Sprout,
  X,
} from 'lucide-react';
import { KOPPEN_BY_ID, KOPPEN_GROUPS, KOPPEN_GROUP_ORDER, KOPPEN_ZONES } from '../data/koppenZones';
import { USDA_BY_ID, USDA_ZONES } from '../data/usdaZones';
import { useMobileSheetDrag } from '../hooks/useMobileSheetDrag';
import type { ClimateAtlasDataset, CoverageStats } from '../services/climateGridService';
import {
  PLANTAE_ROOT_TAXON,
  searchAllEarthPlants,
  type BotanicalTaxonNode,
  type GlobalPlantSearchResult,
  type LocationClimateFilter,
} from '../services/globalFloraApi';
import { BotanicalTaxonomyTree } from './BotanicalTaxonomyTree';
import { evaluatePlantAtLocation } from '../services/plantCompatibilityService';
import type {
  ClimateLayerMode,
  ClimatePointData,
  KoppenGroupId,
  TemperatureUnit,
} from '../types/climate';
import type { PlantProfile, SurvivalVerdict } from '../types/plant';
import { formatTempRange } from '../utils/temperature';

export type LeftDrawerTab = 'plants' | 'zones';
export type FloraScope = 'earth' | 'saved';

interface ZoneLegendProps {
  dataset: ClimateAtlasDataset;
  activeTab: LeftDrawerTab;
  onTabChange: (tab: LeftDrawerTab) => void;
  floraScope: FloraScope;
  onFloraScopeChange: (scope: FloraScope) => void;
  selectedTaxon: BotanicalTaxonNode;
  onSelectTaxon: (taxon: BotanicalTaxonNode) => void;
  isCollapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  layerMode: ClimateLayerMode;
  tempUnit: TemperatureUnit;
  coverage: CoverageStats;
  selectedZoneIds: number[];
  activeLocationFilter: LocationClimateFilter | null;
  mapHoveredZoneId: number | null;
  selectedPlantId: string | null;
  loadingPlantId: string | null;
  savingPlantIds: Set<string>;
  savedPlants: PlantProfile[];
  savedPlantIdSet: Set<string>;
  pinnedLocation: ClimatePointData | null;
  onSelectGlobalPlant: (item: GlobalPlantSearchResult) => void;
  onSelectSavedPlant: (plant: PlantProfile) => void;
  onClearPlant: () => void;
  onToggleSaveGlobalItem: (item: GlobalPlantSearchResult) => void;
  onToggleSaveProfile: (plant: PlantProfile) => void;
  onToggleZone: (zoneId: number) => void;
  onToggleZoneRange: (zoneIds: number[]) => void;
  onToggleKoppenGroup: (group: KoppenGroupId) => void;
  onHoverLegendZone: (zoneId: number | null) => void;
  onRemoveLocationAxis: (removedMode: ClimateLayerMode) => void;
  onClearFilter: () => void;
}

const USDA_BANDS = [
  { id: 'polar', label: '1–3', title: 'Polar & Boreal (1a–3b)', ids: [1, 2, 3, 4, 5, 6] },
  { id: 'cold', label: '4–6', title: 'Cold Winter (4a–6b)', ids: [7, 8, 9, 10, 11, 12] },
  { id: 'mild', label: '7–9', title: 'Mild Temperate (7a–9b)', ids: [13, 14, 15, 16, 17, 18] },
  {
    id: 'warm',
    label: '10–13',
    title: 'Subtropical & Tropical (10a–13b)',
    ids: [19, 20, 21, 22, 23, 24, 25, 26],
  },
];

function formatCompactCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function plantMatchesSelectedZones(
  plant: PlantProfile,
  mode: ClimateLayerMode,
  selectedZoneIds: number[],
  locationFilter: LocationClimateFilter | null
): boolean {
  if (locationFilter) {
    if (plant.preferredKoppenCodes.length === 0) return false;
    const inHardiness =
      locationFilter.usdaId >= plant.hardiness.minUsdaZoneId &&
      locationFilter.usdaId <= plant.hardiness.maxUsdaZoneId;
    if (!inHardiness) return false;
    const code = KOPPEN_BY_ID[locationFilter.koppenId]?.code;
    if (!code) return false;
    return (
      plant.preferredKoppenCodes.includes(code) ||
      (plant.tolerableKoppenCodes?.includes(code) ?? false)
    );
  }

  if (selectedZoneIds.length === 0) return true;
  if (plant.preferredKoppenCodes.length === 0) return false;

  if (mode === 'koppen') {
    for (const zId of selectedZoneIds) {
      const code = KOPPEN_BY_ID[zId]?.code;
      if (!code) continue;
      if (
        plant.preferredKoppenCodes.includes(code) ||
        (plant.tolerableKoppenCodes?.includes(code) ?? false)
      ) {
        return true;
      }
    }
    return false;
  }

  for (const zId of selectedZoneIds) {
    if (zId >= plant.hardiness.minUsdaZoneId && zId <= plant.hardiness.maxUsdaZoneId) {
      return true;
    }
  }
  return false;
}

export function ZoneLegend({
  dataset,
  activeTab,
  onTabChange,
  floraScope,
  onFloraScopeChange,
  selectedTaxon,
  onSelectTaxon,
  isCollapsed,
  onCollapsedChange,
  layerMode,
  tempUnit,
  coverage,
  selectedZoneIds,
  activeLocationFilter,
  mapHoveredZoneId,
  selectedPlantId,
  loadingPlantId,
  savingPlantIds,
  savedPlants,
  savedPlantIdSet,
  pinnedLocation,
  onSelectGlobalPlant,
  onSelectSavedPlant,
  onClearPlant,
  onToggleSaveGlobalItem,
  onToggleSaveProfile,
  onToggleZone,
  onToggleZoneRange,
  onToggleKoppenGroup,
  onHoverLegendZone,
  onRemoveLocationAxis,
  onClearFilter,
}: ZoneLegendProps) {
  const [plantQuery, setPlantQuery] = useState('');

  // Live "All Earth Plants" state (filtered by official botanical taxonomy node)
  const [earthResults, setEarthResults] = useState<GlobalPlantSearchResult[]>([]);
  const [earthTotal, setEarthTotal] = useState<number>(0);
  const [earthPage, setEarthPage] = useState<number>(1);
  const [earthHasMore, setEarthHasMore] = useState<boolean>(false);
  const [earthLoading, setEarthLoading] = useState<boolean>(false);
  const [earthError, setEarthError] = useState<string | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  // 1-second hover cursor-following enlarged thumbnail preview
  const [hoverPreview, setHoverPreview] = useState<{
    src: string;
    fallbackSrc?: string;
    commonName: string;
    scientificName: string;
    x: number;
    y: number;
  } | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const hoverPosRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });

  const clearThumbPreview = useCallback(() => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    setHoverPreview(null);
  }, []);

  const handleSheetMinimize = useCallback(() => {
    clearThumbPreview();
    onCollapsedChange(true);
  }, [clearThumbPreview, onCollapsedChange]);

  const { sheetDragStyle, dragHandlers, consumeJustDragged } = useMobileSheetDrag({
    canExpand: false,
    onMinimize: handleSheetMinimize,
  });

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const handleThumbMouseEnter = (
    e: React.MouseEvent<HTMLImageElement>,
    payload: { src: string; fallbackSrc?: string; commonName: string; scientificName: string }
  ) => {
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      !window.matchMedia('(hover: hover) and (pointer: fine)').matches
    ) {
      return;
    }
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
    }
    hoverPosRef.current = { x: e.clientX, y: e.clientY };
    hoverTimerRef.current = window.setTimeout(() => {
      hoverTimerRef.current = null;
      setHoverPreview({
        ...payload,
        x: hoverPosRef.current.x,
        y: hoverPosRef.current.y,
      });
    }, 500);
  };

  const handleThumbMouseMove = (e: React.MouseEvent<HTMLImageElement>) => {
    hoverPosRef.current = { x: e.clientX, y: e.clientY };
    setHoverPreview((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : null));
  };

  const [expandedKoppenGroups, setExpandedKoppenGroups] = useState<Record<KoppenGroupId, boolean>>({
    A: true,
    B: true,
    C: true,
    D: true,
    E: true,
  });

  const hasZoneFilter = selectedZoneIds.length > 0 || activeLocationFilter !== null;
  const locationFilterKey = activeLocationFilter
    ? `${activeLocationFilter.koppenId}:${activeLocationFilter.usdaId}:${activeLocationFilter.lat.toFixed(2)},${activeLocationFilter.lon.toFixed(2)}`
    : '';
  const zoneFilterKey = `${layerMode}:${selectedZoneIds.join(',')}|${locationFilterKey}`;
  const trimmedQuery = plantQuery.trim();
  const shouldQueryEarth = activeTab === 'plants' && floraScope === 'earth';

  // Active zone badge descriptors for chips inside Flora tab
  const activeZoneChips = useMemo(() => {
    if (activeLocationFilter) {
      const k = KOPPEN_BY_ID[activeLocationFilter.koppenId];
      const u = USDA_BY_ID[activeLocationFilter.usdaId];
      const chips: Array<{
        key: string;
        code: string;
        color: string;
        title: string;
        onRemove: () => void;
      }> = [];
      if (k) {
        chips.push({
          key: `loc-k-${k.id}`,
          code: k.code,
          color: k.color,
          title: `Remove Köppen ${k.code} (${k.name}) constraint`,
          onRemove: () => onRemoveLocationAxis('koppen'),
        });
      }
      if (u) {
        chips.push({
          key: `loc-u-${u.id}`,
          code: `USDA ${u.code}`,
          color: u.color,
          title: `Remove USDA Zone ${u.code} hardiness constraint`,
          onRemove: () => onRemoveLocationAxis('usda'),
        });
      }
      return chips;
    }

    return selectedZoneIds
      .map((id) => {
        if (layerMode === 'koppen') {
          const z = KOPPEN_BY_ID[id];
          return z
            ? {
                key: `k-${id}`,
                code: z.code,
                color: z.color,
                title: `Remove ${z.name} filter`,
                onRemove: () => onToggleZone(id),
              }
            : null;
        }
        const u = USDA_BY_ID[id];
        return u
          ? {
              key: `u-${id}`,
              code: `Z${u.code}`,
              color: u.color,
              title: `Remove USDA Zone ${u.code} filter`,
              onRemove: () => onToggleZone(id),
            }
          : null;
      })
      .filter(
        (
          x
        ): x is {
          key: string;
          code: string;
          color: string;
          title: string;
          onRemove: () => void;
        } => x !== null
      );
  }, [activeLocationFilter, layerMode, onRemoveLocationAxis, onToggleZone, selectedZoneIds]);

  // Live query against iNaturalist + GBIF (filtered by selectedZoneIds when any zones are active!)
  useEffect(() => {
    if (!shouldQueryEarth) {
      searchAbortRef.current?.abort();
      return;
    }

    const timer = window.setTimeout(() => {
      searchAbortRef.current?.abort();
      const ctrl = new AbortController();
      searchAbortRef.current = ctrl;

      setEarthLoading(true);
      setEarthResults([]);
      setEarthError(null);
      setEarthPage(1);

      searchAllEarthPlants(trimmedQuery, {
        taxonId: selectedTaxon.id,
        page: 1,
        perPage: 20,
        signal: ctrl.signal,
        onProgress: (partial, total) => {
          if (ctrl.signal.aborted) return;
          setEarthResults(partial);
          setEarthTotal(total);
        },
        zoneFilter:
          selectedZoneIds.length > 0 || activeLocationFilter
            ? {
                dataset,
                mode: layerMode,
                zoneIds: selectedZoneIds,
                locationFilter: activeLocationFilter ?? undefined,
              }
            : undefined,
      })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setEarthResults(res.results);
          setEarthTotal(res.totalResults);
          setEarthHasMore(res.hasMore);
        })
        .catch((err: unknown) => {
          if (ctrl.signal.aborted) return;
          setEarthError(
            err instanceof Error ? err.message : 'Unable to reach global plant index'
          );
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setEarthLoading(false);
        });
    }, trimmedQuery ? 300 : 80);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    activeLocationFilter,
    dataset,
    layerMode,
    selectedTaxon.id,
    selectedZoneIds,
    shouldQueryEarth,
    trimmedQuery,
    zoneFilterKey,
  ]);

  const handleLoadMoreEarth = async () => {
    if (earthLoading || !earthHasMore) return;

    searchAbortRef.current?.abort();
    const ctrl = new AbortController();
    searchAbortRef.current = ctrl;
    setEarthLoading(true);

    const seenIds = new Set(earthResults.map((x) => x.id));
    const zoneFilterArg =
      selectedZoneIds.length > 0 || activeLocationFilter
        ? {
            dataset,
            mode: layerMode,
            zoneIds: selectedZoneIds,
            locationFilter: activeLocationFilter ?? undefined,
          }
        : undefined;

    const appendUnique = (items: GlobalPlantSearchResult[]): number => {
      const fresh: GlobalPlantSearchResult[] = [];
      for (const item of items) {
        if (!seenIds.has(item.id)) {
          seenIds.add(item.id);
          fresh.push(item);
        }
      }
      if (fresh.length > 0) {
        setEarthResults((prev) => {
          const existing = new Set(prev.map((x) => x.id));
          const merged = [...prev];
          for (const item of fresh) {
            if (!existing.has(item.id)) merged.push(item);
          }
          return merged;
        });
      }
      return fresh.length;
    };

    try {
      // Automatically advance across up to 4 API pages if a page has mostly duplicates or
      // out-of-zone species, streaming verified new plants in live as they are found.
      let scanPage = earthPage;
      let moreAvailable = true;
      let totalAdded = 0;
      const maxPagesToScan = zoneFilterArg ? 4 : 1;

      for (let attempt = 0; attempt < maxPagesToScan && moreAvailable; attempt++) {
        if (ctrl.signal.aborted) break;
        scanPage += 1;

        const res = await searchAllEarthPlants(trimmedQuery, {
          taxonId: selectedTaxon.id,
          page: scanPage,
          perPage: 20,
          excludeIds: new Set(seenIds),
          signal: ctrl.signal,
          onProgress: (partial) => {
            if (ctrl.signal.aborted) return;
            totalAdded += appendUnique(partial);
          },
          zoneFilter: zoneFilterArg,
        });

        if (ctrl.signal.aborted) break;
        totalAdded += appendUnique(res.results);
        moreAvailable = res.hasMore;
        setEarthPage(scanPage);
        setEarthHasMore(moreAvailable);

        // Stop scanning further pages as soon as we've delivered a meaningful batch
        if (totalAdded >= 6) break;
      }
    } catch {
      // non-fatal
    } finally {
      if (!ctrl.signal.aborted) {
        setEarthLoading(false);
      }
    }
  };

  // Filtered Saved plants (respects BOTH text search AND multi-selected climate zones!)
  const visibleSavedPlants = useMemo(() => {
    const q = trimmedQuery.toLowerCase();
    const list: Array<{ plant: PlantProfile; verdict?: SurvivalVerdict; score: number }> = [];

    for (const plant of savedPlants) {
      if (
        hasZoneFilter &&
        !plantMatchesSelectedZones(plant, layerMode, selectedZoneIds, activeLocationFilter)
      ) {
        continue;
      }

      if (q) {
        const haystack = `${plant.commonName} ${plant.localName ?? ''} ${plant.scientificName} ${plant.taxonomy?.family ?? ''} ${plant.originRegion} ${plant.biome}`.toLowerCase();
        if (!haystack.includes(q)) continue;
      }

      if (pinnedLocation && plant.preferredKoppenCodes.length > 0) {
        const assessment = evaluatePlantAtLocation(plant, pinnedLocation);
        list.push({ plant, verdict: assessment.verdict, score: assessment.score });
      } else {
        list.push({ plant, score: 0 });
      }
    }

    if (pinnedLocation) {
      list.sort(
        (a, b) => b.score - a.score || a.plant.commonName.localeCompare(b.plant.commonName)
      );
    }
    return list;
  }, [
    activeLocationFilter,
    hasZoneFilter,
    layerMode,
    pinnedLocation,
    savedPlants,
    selectedZoneIds,
    trimmedQuery,
  ]);

  const toggleKoppenGroupExpand = (g: KoppenGroupId) => {
    setExpandedKoppenGroups((prev) => ({ ...prev, [g]: !prev[g] }));
  };

  if (isCollapsed) {
    return (
      <button
        type="button"
        id="legend-expand-btn"
        className="legend-reopen-btn"
        onClick={() => onCollapsedChange(false)}
        aria-label="Open flora encyclopedia and climate zones drawer"
      >
        {activeTab === 'plants' ? <Sprout size={15} /> : <Layers size={15} />}
        <span>{activeTab === 'plants' ? 'Flora' : 'Zones'}</span>
        {(hasZoneFilter || selectedPlantId) && <span className="filter-dot" aria-hidden="true" />}
      </button>
    );
  }

  return (
    <aside
      className="legend-drawer"
      style={sheetDragStyle}
      aria-label="Global flora encyclopedia and climate zone filters"
    >
      <button
        type="button"
        className="mobile-sheet-grab"
        {...dragHandlers}
        onClick={() => {
          if (consumeJustDragged()) return;
          handleSheetMinimize();
        }}
        aria-label="Drag down or tap to close drawer and return to map"
      >
        <span className="mobile-sheet-grab-pill" aria-hidden="true" />
      </button>
      {/* Top Drawer Tabs: Flora | Zones */}
      <div className="drawer-top" {...dragHandlers}>
        <div className="drawer-tabs" role="tablist" aria-label="Explorer sections">
          <button
            type="button"
            role="tab"
            id="drawer-tab-plants"
            aria-selected={activeTab === 'plants'}
            className={`drawer-tab ${activeTab === 'plants' ? 'is-active' : ''}`}
            onClick={() => {
              if (consumeJustDragged()) return;
              onTabChange('plants');
            }}
          >
            <Sprout size={14} />
            <span>Flora</span>
            {hasZoneFilter ? (
              <span className="drawer-tab__count drawer-tab__count--active">Filtered</span>
            ) : (
              <span className="drawer-tab__count">400k+</span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            id="drawer-tab-zones"
            aria-selected={activeTab === 'zones'}
            className={`drawer-tab ${activeTab === 'zones' ? 'is-active' : ''}`}
            onClick={() => {
              if (consumeJustDragged()) return;
              onTabChange('zones');
            }}
          >
            <Layers size={14} />
            <span>Zones</span>
            {hasZoneFilter && (
              <span className="drawer-tab__count drawer-tab__count--active">
                {selectedZoneIds.length}
              </span>
            )}
          </button>
        </div>

        <button
          type="button"
          id="legend-collapse-btn"
          className="icon-ghost-btn"
          onClick={() => {
            if (consumeJustDragged()) return;
            handleSheetMinimize();
          }}
          title="Hide sidebar"
          aria-label="Hide sidebar"
        >
          <PanelLeftClose size={16} />
        </button>
      </div>

      {activeTab === 'plants' ? (
        <>
          {/* Scope Bar: All Earth (left) | Saved (right) */}
          <div className="flora-controls">
            <div className="flora-scope-bar" role="group" aria-label="Flora catalog scope">
              <button
                type="button"
                id="scope-btn-earth"
                className={`scope-pill ${floraScope === 'earth' ? 'is-active' : ''}`}
                onClick={() => {
                  clearThumbPreview();
                  onFloraScopeChange('earth');
                }}
              >
                <Globe2 size={12} />
                <span>All Earth</span>
                <span className="scope-pill__meta">
                  {hasZoneFilter
                    ? earthTotal > 0
                      ? formatCompactCount(earthTotal)
                      : 'Zone'
                    : '400k+'}
                </span>
              </button>
              <button
                type="button"
                id="scope-btn-saved"
                className={`scope-pill ${floraScope === 'saved' ? 'is-active' : ''}`}
                onClick={() => {
                  clearThumbPreview();
                  onFloraScopeChange('saved');
                }}
              >
                <Heart size={12} />
                <span>Saved</span>
                <span className="scope-pill__meta">
                  {hasZoneFilter
                    ? `${visibleSavedPlants.length}/${savedPlants.length}`
                    : savedPlants.length}
                </span>
              </button>
            </div>

            {/* Active Multi-Zone Filter Strip */}
            {hasZoneFilter && (
              <div className="active-zone-filter-strip" aria-label="Active climate zone filters">
                <div className="active-zone-filter-strip__head">
                  <span>
                    {activeLocationFilter ? (
                      <>
                        Growing in <strong>{activeLocationFilter.label}</strong>
                      </>
                    ) : (
                      <>
                        Filtering by <strong>{selectedZoneIds.length}</strong>{' '}
                        {selectedZoneIds.length === 1 ? 'zone' : 'zones'}
                      </>
                    )}
                  </span>
                  <button
                    type="button"
                    className="strip-clear-link"
                    onClick={onClearFilter}
                  >
                    Show all
                  </button>
                </div>
                <div className="active-zone-chips">
                  {activeZoneChips.map((chip) => (
                    <button
                      key={chip.key}
                      type="button"
                      className="active-zone-chip"
                      onClick={chip.onRemove}
                      title={chip.title}
                    >
                      <span
                        className="active-zone-chip__dot"
                        style={{ backgroundColor: chip.color }}
                        aria-hidden="true"
                      />
                      <span>{chip.code}</span>
                      <X size={10} />
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flora-search-wrap">
              <Search size={13} className="flora-search-icon" aria-hidden="true" />
              <input
                type="text"
                id="flora-search-input"
                className="flora-search-input"
                placeholder={
                  floraScope === 'saved'
                    ? 'Filter your saved plants…'
                    : selectedTaxon.id !== PLANTAE_ROOT_TAXON.id
                      ? `Search within ${selectedTaxon.commonName}…`
                      : hasZoneFilter
                        ? 'Search within selected zones…'
                        : 'Search any plant on Earth…'
                }
                value={plantQuery}
                onChange={(e) => setPlantQuery(e.target.value)}
                aria-label={
                  floraScope === 'saved'
                    ? 'Filter saved plants'
                    : 'Search plant species'
                }
              />
              {plantQuery && (
                <button
                  type="button"
                  className="flora-search-clear"
                  onClick={() => setPlantQuery('')}
                  aria-label="Clear plant search"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            {floraScope === 'earth' ? (
              <>
                <BotanicalTaxonomyTree
                  selectedTaxon={selectedTaxon}
                  onSelectTaxon={onSelectTaxon}
                />
                <div className="flora-region-row">
                  <span className="flora-region-label">
                    {earthLoading && earthResults.length === 0
                      ? hasZoneFilter
                        ? 'Finding plants in selected zones…'
                        : 'Querying Plantae index…'
                      : `${selectedTaxon.commonName} · ${
                          earthTotal > 0 ? `${earthTotal.toLocaleString()} species` : 'Live index'
                        }`}
                  </span>
                  <span className="api-badge">{hasZoneFilter ? 'Zone match' : 'GBIF + iNat'}</span>
                </div>
              </>
            ) : (
              <div className="flora-region-row">
                <span className="flora-region-label">
                  {savedPlants.length === 0
                    ? 'Your Personal Plant Collection'
                    : hasZoneFilter
                      ? `${visibleSavedPlants.length} of ${savedPlants.length} match selected zones`
                      : pinnedLocation
                        ? `Ranked for ${
                            pinnedLocation.nearestCityName ??
                            pinnedLocation.countryName ??
                            'pinned spot'
                          }`
                        : `${savedPlants.length} saved species`}
                </span>
              </div>
            )}
          </div>

          {/* Scrollable Encyclopedia Body */}
          <div
            className="legend-scroll flora-list-scroll"
            onScroll={clearThumbPreview}
          >
            {floraScope === 'earth' ? (
              <section className="earth-results-section earth-results-section--flush">
                {earthError && <div className="earth-status-note">{earthError}</div>}

                {earthLoading && earthResults.length === 0 ? (
                  <div className="earth-loading-state">
                    <Loader2 size={16} className="loader-spin" />
                    <span>
                      {hasZoneFilter
                        ? 'Verifying climate ranges for selected zones…'
                        : 'Searching Earth’s 400,000+ plant species…'}
                    </span>
                  </div>
                ) : earthResults.length === 0 && !earthLoading ? (
                  <div className="flora-empty">
                    No matching plant species found
                    {selectedTaxon.id !== PLANTAE_ROOT_TAXON.id
                      ? ` in ${selectedTaxon.commonName}`
                      : ''}
                    {trimmedQuery ? ` for “${trimmedQuery}”` : ''}
                    {activeLocationFilter
                      ? ` growing in ${activeLocationFilter.label}`
                      : hasZoneFilter
                        ? ' in the selected climate zones'
                        : ''}
                    .
                    <div className="flora-empty__actions">
                      {trimmedQuery && (
                        <button
                          type="button"
                          className="text-action-btn"
                          onClick={() => setPlantQuery('')}
                        >
                          <X size={12} />
                          Clear search
                        </button>
                      )}
                      {selectedTaxon.id !== PLANTAE_ROOT_TAXON.id && (
                        <button
                          type="button"
                          className="text-action-btn"
                          onClick={() => onSelectTaxon(PLANTAE_ROOT_TAXON)}
                        >
                          <RotateCcw size={12} />
                          All Plants
                        </button>
                      )}
                      {hasZoneFilter && (
                        <button
                          type="button"
                          className="text-action-btn"
                          onClick={onClearFilter}
                        >
                          <RotateCcw size={12} />
                          Clear climate filter
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <ul className="flora-list">
                      {earthResults.map((item) => {
                        const isSelected = selectedPlantId === item.id;
                        const isLoading = loadingPlantId === item.id;
                        const isSaved = savedPlantIdSet.has(item.id);
                        const isSaving = savingPlantIds.has(item.id);

                        return (
                          <li key={item.id} className="flora-card-wrap">
                            <button
                              type="button"
                              className={`flora-card flora-card--earth flora-card--with-save ${isSelected ? 'is-selected' : ''}`}
                              onClick={() => onSelectGlobalPlant(item)}
                              aria-pressed={isSelected}
                            >
                              <div className="flora-card__top">
                                {item.thumbnailUrl ? (
                                  <img
                                    src={item.thumbnailUrl}
                                    alt=""
                                    className="earth-thumb"
                                    loading="lazy"
                                    onMouseEnter={(e) =>
                                      handleThumbMouseEnter(e, {
                                        src: item.mediumImageUrl ?? item.thumbnailUrl!,
                                        fallbackSrc: item.thumbnailUrl,
                                        commonName: item.commonName,
                                        scientificName: item.scientificName,
                                      })
                                    }
                                    onMouseMove={handleThumbMouseMove}
                                    onMouseLeave={clearThumbPreview}
                                  />
                                ) : (
                                  <span className="earth-thumb earth-thumb--placeholder">
                                    <Leaf size={13} />
                                  </span>
                                )}
                                <div className="flora-card__names">
                                  <span className="flora-card__common">{item.commonName}</span>
                                  <span className="flora-card__latin">{item.scientificName}</span>
                                </div>
                                {isLoading ? (
                                  <Loader2 size={13} className="loader-spin earth-row-spinner" />
                                ) : item.verifiedUsdaRange ? (
                                  <span className="flora-zone-tag" title="Verified USDA hardiness range">
                                    {item.verifiedUsdaRange}
                                  </span>
                                ) : item.observationsCount > 0 ? (
                                  <span className="flora-zone-tag" title="Observed sightings">
                                    {formatCompactCount(item.observationsCount)}
                                  </span>
                                ) : null}
                              </div>
                            </button>

                            <button
                              type="button"
                              className={`flora-row-bookmark ${isSaved ? 'is-saved' : ''}`}
                              onClick={() => onToggleSaveGlobalItem(item)}
                              disabled={isSaving}
                              title={isSaved ? 'Remove from Saved' : 'Save plant'}
                              aria-label={
                                isSaved
                                  ? `Remove ${item.commonName} from saved plants`
                                  : `Save ${item.commonName}`
                              }
                              aria-pressed={isSaved}
                            >
                              {isSaving ? (
                                <Loader2 size={13} className="loader-spin" />
                              ) : (
                                <Heart
                                  size={13}
                                  fill={isSaved ? 'currentColor' : 'none'}
                                />
                              )}
                            </button>
                          </li>
                        );
                      })}
                    </ul>

                    {earthLoading && earthResults.length > 0 && (
                      <div className="earth-streaming-pill">
                        <Loader2 size={12} className="loader-spin" />
                        <span>Finding more matching species…</span>
                      </div>
                    )}

                    {earthHasMore && !earthLoading && (
                      <button
                        type="button"
                        className="load-more-btn"
                        onClick={handleLoadMoreEarth}
                        disabled={earthLoading}
                      >
                        <span>Load more species</span>
                      </button>
                    )}
                  </>
                )}
              </section>
            ) : savedPlants.length === 0 ? (
              <div className="saved-empty-state">
                <div className="saved-empty-state__icon">
                  <Heart size={20} />
                </div>
                <div className="saved-empty-state__title">No saved plants yet</div>
                <p className="saved-empty-state__desc">
                  Click the heart icon on any plant in <strong>All Earth</strong> or in its
                  profile panel to keep your personal flora list here.
                </p>
                <button
                  type="button"
                  className="text-action-btn"
                  onClick={() => {
                  clearThumbPreview();
                  onFloraScopeChange('earth');
                }}
                >
                  <Globe2 size={12} />
                  Browse All Earth
                </button>
              </div>
            ) : visibleSavedPlants.length === 0 ? (
              <div className="flora-empty">
                No saved plants match{' '}
                {hasZoneFilter ? 'the selected climate zones' : `“${plantQuery}”`}.
                <div className="flora-empty__actions">
                  {hasZoneFilter && (
                    <button
                      type="button"
                      className="text-action-btn"
                      onClick={onClearFilter}
                    >
                      Clear zones
                    </button>
                  )}
                  {plantQuery && (
                    <button
                      type="button"
                      className="text-action-btn"
                      onClick={() => setPlantQuery('')}
                    >
                      Clear search
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <ul className="flora-list">
                {visibleSavedPlants.map(({ plant, verdict }) => {
                  const isSelected = selectedPlantId === plant.id;
                  return (
                    <li key={plant.id} className="flora-card-wrap">
                      <button
                        type="button"
                        className={`flora-card flora-card--earth flora-card--with-save ${isSelected ? 'is-selected' : ''}`}
                        onClick={() =>
                          isSelected ? onClearPlant() : onSelectSavedPlant(plant)
                        }
                        aria-pressed={isSelected}
                      >
                        <div className="flora-card__top">
                          {plant.imageUrl ? (
                            <img
                              src={plant.imageUrl}
                              alt=""
                              className="earth-thumb"
                              loading="lazy"
                              onMouseEnter={(e) =>
                                handleThumbMouseEnter(e, {
                                  src: plant.imageUrl!,
                                  fallbackSrc: plant.fallbackImageUrl,
                                  commonName: plant.commonName,
                                  scientificName: plant.scientificName,
                                })
                              }
                              onMouseMove={handleThumbMouseMove}
                              onMouseLeave={clearThumbPreview}
                            />
                          ) : (
                            <span className="earth-thumb earth-thumb--placeholder">
                              <Leaf size={13} />
                            </span>
                          )}
                          <div className="flora-card__names">
                            <span className="flora-card__common">{plant.commonName}</span>
                            <span className="flora-card__latin">{plant.scientificName}</span>
                          </div>
                          {verdict ? (
                            <span className={`verdict-pill verdict-pill--${verdict}`}>
                              {verdict === 'thrives'
                                ? 'Thrives'
                                : verdict === 'survives-with-care'
                                  ? 'Care'
                                  : 'Unlikely'}
                            </span>
                          ) : (
                            <span className="flora-zone-tag">
                              {plant.hardiness.minUsdaCode}–{plant.hardiness.maxUsdaCode}
                            </span>
                          )}
                        </div>
                      </button>

                      <button
                        type="button"
                        className="flora-row-bookmark is-saved"
                        onClick={() => onToggleSaveProfile(plant)}
                        title="Remove from Saved"
                        aria-label={`Remove ${plant.commonName} from saved plants`}
                        aria-pressed={true}
                      >
                        <Heart size={13} fill="currentColor" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {selectedPlantId && (
            <div className="legend-filter-bar legend-filter-bar--footer">
              <span className="legend-filter-bar__text">Showing growing range on map</span>
              <button
                type="button"
                className="text-action-btn"
                onClick={onClearPlant}
              >
                <RotateCcw size={12} />
                Climate map
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="legend-subhead">
            <h2 className="legend-title">
              {layerMode === 'koppen' ? 'Köppen-Geiger Filter' : 'USDA Hardiness Filter'}
            </h2>
            <p className="legend-subtitle">
              Select one or more zones to filter Flora · None selected shows all
            </p>
          </div>

          {layerMode === 'koppen' ? (
            <div className="legend-scroll">
              {KOPPEN_GROUP_ORDER.map((groupId) => {
                const group = KOPPEN_GROUPS[groupId];
                const zones = KOPPEN_ZONES.filter((z) => z.group === groupId);
                const isExpanded = expandedKoppenGroups[groupId];
                const selectedInGroup = zones.filter((z) => selectedZoneIds.includes(z.id)).length;
                const isAllGroupSelected = selectedInGroup === zones.length && zones.length > 0;

                return (
                  <section key={groupId} className="legend-group">
                    <div
                      className={`legend-group__header ${selectedInGroup > 0 ? 'is-selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="legend-group__toggle"
                        onClick={() => toggleKoppenGroupExpand(groupId)}
                        aria-expanded={isExpanded}
                      >
                        {isExpanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                        <span className="group-letter">{groupId}</span>
                        <span className="group-name">{group.name}</span>
                      </button>
                      <button
                        type="button"
                        className={`group-isolate-btn ${isAllGroupSelected ? 'is-active' : ''}`}
                        onClick={() => onToggleKoppenGroup(groupId)}
                        title={`Toggle all ${group.name} zones`}
                      >
                        {isAllGroupSelected
                          ? 'Selected'
                          : selectedInGroup > 0
                            ? `${selectedInGroup}/${zones.length}`
                            : 'Select all'}
                      </button>
                    </div>

                    {isExpanded && (
                      <ul className="zone-list">
                        {zones.map((zone) => {
                          const pct = coverage.koppen[String(zone.id)] ?? 0;
                          const isSelected = selectedZoneIds.includes(zone.id);
                          const isMapHovered = mapHoveredZoneId === zone.id;

                          return (
                            <li key={zone.id}>
                              <button
                                type="button"
                                id={`legend-koppen-${zone.code}`}
                                className={`zone-row zone-row--multi ${isSelected ? 'is-selected' : ''} ${isMapHovered ? 'is-map-hovered' : ''}`}
                                onClick={() => onToggleZone(zone.id)}
                                onMouseEnter={() => onHoverLegendZone(zone.id)}
                                onMouseLeave={() => onHoverLegendZone(null)}
                                aria-pressed={isSelected}
                              >
                                <span
                                  className={`zone-check ${isSelected ? 'is-checked' : ''}`}
                                  aria-hidden="true"
                                >
                                  {isSelected && <Check size={10} strokeWidth={3} />}
                                </span>
                                <span
                                  className="zone-swatch"
                                  style={{ backgroundColor: zone.color }}
                                  aria-hidden="true"
                                />
                                <span className="zone-code">{zone.code}</span>
                                <span className="zone-label">{zone.name}</span>
                                <span className="zone-pct">
                                  {pct >= 0.1 ? `${pct.toFixed(1)}%` : '<0.1%'}
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
            </div>
          ) : (
            <>
              <div className="usda-band-bar" role="group" aria-label="Toggle temperature band">
                {USDA_BANDS.map((band) => {
                  const isBandActive = band.ids.every((id) => selectedZoneIds.includes(id));
                  return (
                    <button
                      key={band.id}
                      type="button"
                      className={`band-chip ${isBandActive ? 'is-active' : ''}`}
                      title={`Toggle ${band.title}`}
                      onClick={() => onToggleZoneRange(band.ids)}
                    >
                      Z {band.label}
                    </button>
                  );
                })}
              </div>

              <div className="legend-scroll">
                <ul className="zone-list zone-list--usda">
                  {USDA_ZONES.map((zone) => {
                    const pct = coverage.usda[String(zone.id)] ?? 0;
                    const isSelected = selectedZoneIds.includes(zone.id);
                    const isMapHovered = mapHoveredZoneId === zone.id;

                    return (
                      <li key={zone.id}>
                        <button
                          type="button"
                          id={`legend-usda-${zone.code}`}
                          className={`zone-row zone-row--multi ${isSelected ? 'is-selected' : ''} ${isMapHovered ? 'is-map-hovered' : ''}`}
                          onClick={() => onToggleZone(zone.id)}
                          onMouseEnter={() => onHoverLegendZone(zone.id)}
                          onMouseLeave={() => onHoverLegendZone(null)}
                          aria-pressed={isSelected}
                        >
                          <span
                            className={`zone-check ${isSelected ? 'is-checked' : ''}`}
                            aria-hidden="true"
                          >
                            {isSelected && <Check size={10} strokeWidth={3} />}
                          </span>
                          <span
                            className="zone-swatch"
                            style={{ backgroundColor: zone.color }}
                            aria-hidden="true"
                          />
                          <span className="zone-code">{zone.code}</span>
                          <span className="zone-label zone-label--mono">
                            {formatTempRange(
                              zone.minTempC,
                              zone.maxTempC,
                              zone.minTempF,
                              zone.maxTempF,
                              tempUnit
                            )}
                          </span>
                          <span className="zone-pct">
                            {pct >= 0.1 ? `${pct.toFixed(1)}%` : '<0.1%'}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </>
          )}

          {hasZoneFilter && (
            <div className="legend-filter-bar legend-filter-bar--footer">
              <span className="legend-filter-bar__text">
                {selectedZoneIds.length} {selectedZoneIds.length === 1 ? 'zone' : 'zones'} selected
              </span>
              <div className="legend-footer-actions">
                <button
                  type="button"
                  id="legend-view-flora-btn"
                  className="text-action-btn text-action-btn--primary"
                  onClick={() => onTabChange('plants')}
                >
                  <span>Flora</span>
                  <ArrowRight size={11} />
                </button>
                <button
                  type="button"
                  id="legend-reset-filter"
                  className="text-action-btn"
                  onClick={onClearFilter}
                >
                  <RotateCcw size={11} />
                  Clear
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {hoverPreview &&
        createPortal(
          <div
            className="thumb-hover-preview"
            style={{
              left: `${Math.min(hoverPreview.x + 18, window.innerWidth - 264)}px`,
              top: `${Math.max(16, Math.min(hoverPreview.y - 36, window.innerHeight - 284))}px`,
            }}
            role="presentation"
            aria-hidden="true"
          >
            <img
              src={hoverPreview.src}
              alt=""
              className="thumb-hover-preview__img"
              onError={(e) => {
                if (
                  hoverPreview.fallbackSrc &&
                  e.currentTarget.src !== hoverPreview.fallbackSrc
                ) {
                  e.currentTarget.src = hoverPreview.fallbackSrc;
                }
              }}
            />
            <div className="thumb-hover-preview__caption">
              <span className="thumb-hover-preview__common">{hoverPreview.commonName}</span>
              <span className="thumb-hover-preview__latin">{hoverPreview.scientificName}</span>
            </div>
          </div>,
          document.body
        )}
    </aside>
  );
}
