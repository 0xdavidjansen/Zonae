import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Compass, Info, Layers, MapPin, Sprout } from 'lucide-react';
import { KOPPEN_ZONES } from './data/koppenZones';
import { isMobileViewport, useIsMobile } from './hooks/useIsMobile';
import {
  getClimateAt,
  loadClimateAtlasDataset,
  type ClimateAtlasDataset,
} from './services/climateGridService';
import {
  PLANTAE_ROOT_TAXON,
  hydrateGlobalPlant,
  resolveBotanicalTaxonByName,
  type BotanicalTaxonNode,
  type GlobalPlantSearchResult,
  type LocationClimateFilter,
} from './services/globalFloraApi';
import { loadSavedPlants, persistSavedPlants } from './services/savedPlantsService';
import type {
  ClimateLayerMode,
  ClimatePointData,
  KoppenGroupId,
  ReferenceCity,
  TemperatureUnit,
} from './types/climate';
import type { PlantProfile } from './types/plant';
import { TopBar } from './components/TopBar';
import { WorldClimateMap } from './components/WorldClimateMap';
import { ZoneLegend, type FloraScope, type LeftDrawerTab } from './components/ZoneLegend';
import { InspectorPanel } from './components/InspectorPanel';

export function App() {
  const isMobile = useIsMobile();

  const [dataset, setDataset] = useState<ClimateAtlasDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<LeftDrawerTab>('plants');
  const [floraScope, setFloraScope] = useState<FloraScope>('earth');
  const [selectedTaxon, setSelectedTaxon] = useState<BotanicalTaxonNode>(PLANTAE_ROOT_TAXON);
  const [browsingTaxonKey, setBrowsingTaxonKey] = useState<string | null>(null);
  const [isDrawerCollapsed, setIsDrawerCollapsed] = useState(() => isMobileViewport());
  const [isMobileInspectorOpen, setIsMobileInspectorOpen] = useState(false);
  const [isMobileInspectorExpanded, setIsMobileInspectorExpanded] = useState(false);
  const [layerMode, setLayerMode] = useState<ClimateLayerMode>('koppen');
  const [tempUnit, setTempUnit] = useState<TemperatureUnit>('C');

  const [savedPlants, setSavedPlants] = useState<PlantProfile[]>(() => loadSavedPlants());
  const [savingPlantIds, setSavingPlantIds] = useState<Set<string>>(() => new Set());

  const [selectedPlant, setSelectedPlant] = useState<PlantProfile | null>(null);
  const [loadingGlobalPlant, setLoadingGlobalPlant] = useState<GlobalPlantSearchResult | null>(
    null
  );
  const hydrateAbortRef = useRef<AbortController | null>(null);

  // Multi-select zone filter (empty array = show all plants)
  const [selectedZoneIds, setSelectedZoneIds] = useState<number[]>([]);
  // Optional dual-constraint (Köppen + USDA) city filter when filtering from a pinned city
  const [activeLocationFilter, setActiveLocationFilter] = useState<LocationClimateFilter | null>(
    null
  );
  const [legendHoveredZoneId, setLegendHoveredZoneId] = useState<number | null>(null);
  const [mapHoveredZoneId, setMapHoveredZoneId] = useState<number | null>(null);

  const [pinnedLocation, setPinnedLocation] = useState<ClimatePointData | null>(null);
  const [flyToTarget, setFlyToTarget] = useState<{
    lat: number;
    lon: number;
    zoomLevel?: number;
    seq: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadClimateAtlasDataset()
      .then((data) => {
        if (!cancelled) setDataset(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : 'Unable to load climate atlas data');
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    persistSavedPlants(savedPlants);
  }, [savedPlants]);

  const savedPlantIdSet = useMemo(
    () => new Set(savedPlants.map((p) => p.id)),
    [savedPlants]
  );

  const clearPlantSelection = useCallback(() => {
    hydrateAbortRef.current?.abort();
    setLoadingGlobalPlant(null);
    setSelectedPlant(null);
  }, []);

  const handleToggleSaveProfile = useCallback((plant: PlantProfile) => {
    setSavedPlants((prev) => {
      const exists = prev.some((p) => p.id === plant.id);
      if (exists) {
        return prev.filter((p) => p.id !== plant.id);
      }
      return [plant, ...prev];
    });
  }, []);

  const handleToggleSaveGlobalItem = useCallback(
    (item: GlobalPlantSearchResult) => {
      if (savedPlantIdSet.has(item.id)) {
        setSavedPlants((prev) => prev.filter((p) => p.id !== item.id));
        return;
      }

      if (selectedPlant && selectedPlant.id === item.id) {
        setSavedPlants((prev) =>
          prev.some((p) => p.id === selectedPlant.id) ? prev : [selectedPlant, ...prev]
        );
        return;
      }

      if (!dataset) return;
      setSavingPlantIds((prev) => new Set(prev).add(item.id));
      hydrateGlobalPlant(item, dataset)
        .then((profile) => {
          setSavedPlants((prev) =>
            prev.some((p) => p.id === profile.id) ? prev : [profile, ...prev]
          );
        })
        .catch(() => {
          // ignore network error
        })
        .finally(() => {
          setSavingPlantIds((prev) => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
        });
    },
    [dataset, savedPlantIdSet, selectedPlant]
  );

  const handleLayerModeChange = useCallback(
    (nextMode: ClimateLayerMode) => {
      setLayerMode(nextMode);
      clearPlantSelection();
      setLegendHoveredZoneId(null);
      setMapHoveredZoneId(null);
      setSelectedZoneIds(
        activeLocationFilter
          ? [nextMode === 'koppen' ? activeLocationFilter.koppenId : activeLocationFilter.usdaId]
          : []
      );
    },
    [activeLocationFilter, clearPlantSelection]
  );

  const handleSelectSavedPlant = useCallback(
    (plant: PlantProfile) => {
      hydrateAbortRef.current?.abort();
      setLoadingGlobalPlant(null);
      setSelectedPlant(plant);
      setLegendHoveredZoneId(null);
      if (isMobile) {
        setIsDrawerCollapsed(true);
        setIsMobileInspectorOpen(true);
        setIsMobileInspectorExpanded(false);
      }
    },
    [isMobile]
  );

  const handleSelectGlobalPlant = useCallback(
    (item: GlobalPlantSearchResult) => {
      if (!dataset) return;
      if (selectedPlant?.id === item.id) {
        clearPlantSelection();
        return;
      }

      const savedHit = savedPlants.find((p) => p.id === item.id);
      if (savedHit) {
        handleSelectSavedPlant(savedHit);
        return;
      }

      hydrateAbortRef.current?.abort();
      const ctrl = new AbortController();
      hydrateAbortRef.current = ctrl;

      setLoadingGlobalPlant(item);
      setLegendHoveredZoneId(null);
      if (isMobile) {
        setIsDrawerCollapsed(true);
        setIsMobileInspectorOpen(true);
        setIsMobileInspectorExpanded(false);
      }

      hydrateGlobalPlant(item, dataset, ctrl.signal)
        .then((profile) => {
          if (ctrl.signal.aborted) return;
          setSelectedPlant(profile);
          setLoadingGlobalPlant(null);
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setLoadingGlobalPlant(null);
        });
    },
    [clearPlantSelection, dataset, handleSelectSavedPlant, isMobile, savedPlants, selectedPlant?.id]
  );

  const handleLocatePlantOrigin = useCallback(
    (plant: PlantProfile) => {
      setFlyToTarget((prev) => ({
        lat: plant.nativeCenter.lat,
        lon: plant.nativeCenter.lon,
        zoomLevel: plant.nativeCenter.zoomLevel ?? 4.2,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (isMobile) {
        setIsMobileInspectorOpen(false);
      }
    },
    [isMobile]
  );

  // Multi-select zone toggle: click to add/remove individual zones
  const handleToggleZone = useCallback(
    (zoneId: number) => {
      clearPlantSelection();
      setActiveLocationFilter(null);
      setLegendHoveredZoneId(null);
      setSelectedZoneIds((prev) =>
        prev.includes(zoneId)
          ? prev.filter((id) => id !== zoneId)
          : [...prev, zoneId].sort((a, b) => a - b)
      );
    },
    [clearPlantSelection]
  );

  // Toggle an entire USDA temperature band in/out of the multi-selection
  const handleToggleZoneRange = useCallback(
    (zoneIds: number[]) => {
      clearPlantSelection();
      setActiveLocationFilter(null);
      setLegendHoveredZoneId(null);
      setSelectedZoneIds((prev) => {
        const allIncluded = zoneIds.every((id) => prev.includes(id));
        if (allIncluded) {
          return prev.filter((id) => !zoneIds.includes(id));
        }
        const merged = new Set([...prev, ...zoneIds]);
        return Array.from(merged).sort((a, b) => a - b);
      });
    },
    [clearPlantSelection]
  );

  // Toggle an entire Köppen climate group in/out of the multi-selection
  const handleToggleKoppenGroup = useCallback(
    (group: KoppenGroupId) => {
      const groupIds = KOPPEN_ZONES.filter((z) => z.group === group).map((z) => z.id);
      handleToggleZoneRange(groupIds);
    },
    [handleToggleZoneRange]
  );

  const handleClearFilter = useCallback(() => {
    setSelectedZoneIds([]);
    setActiveLocationFilter(null);
    setLegendHoveredZoneId(null);
  }, []);

  const handleRemoveLocationAxis = useCallback(
    (removedMode: ClimateLayerMode) => {
      if (!activeLocationFilter) return;
      const keepMode: ClimateLayerMode = removedMode === 'koppen' ? 'usda' : 'koppen';
      const keepZoneId =
        keepMode === 'koppen' ? activeLocationFilter.koppenId : activeLocationFilter.usdaId;
      setActiveLocationFilter(null);
      setLayerMode(keepMode);
      setSelectedZoneIds([keepZoneId]);
    },
    [activeLocationFilter]
  );

  const handleSelectLocation = useCallback(
    (point: ClimatePointData) => {
      setPinnedLocation(point);
      if (isMobile) {
        setIsDrawerCollapsed(true);
        setIsMobileInspectorOpen(true);
        setIsMobileInspectorExpanded(false);
      }
    },
    [isMobile]
  );

  const handleSelectCity = useCallback(
    (city: ReferenceCity) => {
      if (!dataset) return;
      const point = getClimateAt(dataset, city.lat, city.lon, {
        includeCountry: true,
        cityHint: city.name,
        snapCoastal: true,
      });
      if (point) {
        setPinnedLocation({
          ...point,
          countryName: point.countryName || city.country,
        });
      }
      setFlyToTarget((prev) => ({
        lat: city.lat,
        lon: city.lon,
        zoomLevel: 4.5,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (isMobile) {
        setIsDrawerCollapsed(true);
        setIsMobileInspectorOpen(true);
        setIsMobileInspectorExpanded(false);
      }
    },
    [dataset, isMobile]
  );

  const handleSelectCoordinate = useCallback(
    (lat: number, lon: number) => {
      if (!dataset) return;
      const point = getClimateAt(dataset, lat, lon, {
        includeCountry: true,
        snapCoastal: true,
      });
      if (point) {
        setPinnedLocation(point);
      }
      setFlyToTarget((prev) => ({
        lat,
        lon,
        zoomLevel: 4.8,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (isMobile) {
        setIsDrawerCollapsed(true);
        setIsMobileInspectorOpen(true);
        setIsMobileInspectorExpanded(false);
      }
    },
    [dataset, isMobile]
  );

  const handleHighlightZoneGlobally = useCallback(
    (mode: ClimateLayerMode, zoneId: number) => {
      clearPlantSelection();
      setActiveLocationFilter(null);
      setLayerMode(mode);
      setLeftTab('zones');
      setIsDrawerCollapsed(false);
      setLegendHoveredZoneId(null);
      setSelectedZoneIds([zoneId]);
      if (isMobile) {
        setIsMobileInspectorOpen(false);
      }
    },
    [clearPlantSelection, isMobile]
  );

  const handleFilterPlantsForLocation = useCallback(
    (location: ClimatePointData) => {
      clearPlantSelection();
      setLeftTab('plants');
      setFloraScope('earth');
      setIsDrawerCollapsed(false);
      setLegendHoveredZoneId(null);
      setActiveLocationFilter({
        label: location.nearestCityName || location.countryName || 'Selected Location',
        lat: location.lat,
        lon: location.lon,
        koppenId: location.koppen.id,
        usdaId: location.usda.id,
      });
      setSelectedZoneIds([layerMode === 'koppen' ? location.koppen.id : location.usda.id]);
      if (isMobile) {
        setIsMobileInspectorOpen(false);
      }
    },
    [clearPlantSelection, isMobile, layerMode]
  );

  const handleBrowsePlantsInZone = useCallback(
    (mode: ClimateLayerMode, zoneId: number) => {
      clearPlantSelection();
      setActiveLocationFilter(null);
      setLayerMode(mode);
      setLeftTab('plants');
      setFloraScope('earth');
      setIsDrawerCollapsed(false);
      setLegendHoveredZoneId(null);
      setSelectedZoneIds([zoneId]);
      if (isMobile) {
        setIsMobileInspectorOpen(false);
      }
    },
    [clearPlantSelection, isMobile]
  );

  const handleBrowseTaxonRelatives = useCallback(
    (scientificName: string, rank: 'family' | 'genus') => {
      const key = `${rank}:${scientificName}`;
      setBrowsingTaxonKey(key);
      resolveBotanicalTaxonByName(scientificName, rank)
        .then((node) => {
          if (!node) return;
          setSelectedTaxon(node);
          setLeftTab('plants');
          setFloraScope('earth');
          setIsDrawerCollapsed(false);
          if (isMobile) {
            setIsMobileInspectorOpen(false);
          }
        })
        .catch(() => {
          // non-fatal
        })
        .finally(() => {
          setBrowsingTaxonKey((curr) => (curr === key ? null : curr));
        });
    },
    [isMobile]
  );

  const handleOpenSightingDetail = useCallback(() => {
    if (isMobile) {
      setIsDrawerCollapsed(true);
      setIsMobileInspectorOpen(false);
    }
  }, [isMobile]);

  const handleMobileDockTab = useCallback(
    (tab: LeftDrawerTab) => {
      if (!isDrawerCollapsed && leftTab === tab) {
        setIsDrawerCollapsed(true);
        return;
      }
      setLeftTab(tab);
      setIsDrawerCollapsed(false);
      setIsMobileInspectorOpen(false);
    },
    [isDrawerCollapsed, leftTab]
  );

  const handleMobileDockDetails = useCallback(() => {
    if (isMobileInspectorOpen) {
      setIsMobileInspectorOpen(false);
      return;
    }
    setIsDrawerCollapsed(true);
    setIsMobileInspectorOpen(true);
    setIsMobileInspectorExpanded(false);
  }, [isMobileInspectorOpen]);

  const handleMobileBackToFlora = useCallback(() => {
    if (loadingGlobalPlant) {
      clearPlantSelection();
    }
    setLeftTab('plants');
    setIsDrawerCollapsed(false);
    setIsMobileInspectorOpen(false);
  }, [clearPlantSelection, loadingGlobalPlant]);

  const highlightedZoneIds = useMemo<Set<number> | null>(() => {
    if (selectedPlant && selectedPlant.preferredKoppenCodes.length > 0) return null;
    if (selectedZoneIds.length > 0) {
      return new Set(selectedZoneIds);
    }
    if (legendHoveredZoneId !== null) {
      return new Set([legendHoveredZoneId]);
    }
    return null;
  }, [legendHoveredZoneId, selectedPlant, selectedZoneIds]);

  const focusedZoneId =
    !selectedPlant && !loadingGlobalPlant && !pinnedLocation && selectedZoneIds.length === 1
      ? selectedZoneIds[0]
      : null;

  const hasZoneFilter = selectedZoneIds.length > 0 || activeLocationFilter !== null;
  const hasMobileDetails = Boolean(
    selectedPlant || loadingGlobalPlant || pinnedLocation || focusedZoneId !== null
  );
  const showInspector = !isMobile || isMobileInspectorOpen;
  const mobileDetailsLabel =
    selectedPlant || loadingGlobalPlant
      ? 'Plant'
      : pinnedLocation
        ? 'Location'
        : 'Zone';

  return (
    <div className="atlas-shell">
      <TopBar
        layerMode={layerMode}
        tempUnit={tempUnit}
        onLayerModeChange={handleLayerModeChange}
        onTempUnitChange={setTempUnit}
        onSelectCity={handleSelectCity}
        onSelectCoordinate={handleSelectCoordinate}
      />

      <main className="atlas-main" aria-label="Interactive global climate and flora encyclopedia">
        {loadError ? (
          <div className="atlas-status-screen" role="alert">
            <div className="atlas-status-card">
              <h2>Could not load climate atlas data</h2>
              <p>{loadError}</p>
            </div>
          </div>
        ) : !dataset ? (
          <div className="atlas-status-screen" role="status" aria-live="polite">
            <div className="atlas-loader">
              <Compass size={26} className="loader-spin" />
              <span>Preparing global climate &amp; botanical encyclopedia…</span>
            </div>
          </div>
        ) : (
          <>
            <WorldClimateMap
              dataset={dataset}
              layerMode={layerMode}
              tempUnit={tempUnit}
              highlightedZoneIds={highlightedZoneIds}
              activeLocationFilter={activeLocationFilter}
              selectedPlant={selectedPlant}
              pinnedLocation={pinnedLocation}
              flyToTarget={flyToTarget}
              onSelectLocation={handleSelectLocation}
              onClearSelectedPlant={clearPlantSelection}
              onClearLocationFilter={handleClearFilter}
              onLocatePlantOrigin={handleLocatePlantOrigin}
              onHoverZoneChange={setMapHoveredZoneId}
              onOpenSightingDetail={handleOpenSightingDetail}
            />

            {isMobile && !isDrawerCollapsed && (
              <div
                className="mobile-sheet-backdrop"
                onClick={() => setIsDrawerCollapsed(true)}
                aria-hidden="true"
              />
            )}

            <ZoneLegend
              dataset={dataset}
              activeTab={leftTab}
              onTabChange={setLeftTab}
              floraScope={floraScope}
              onFloraScopeChange={setFloraScope}
              selectedTaxon={selectedTaxon}
              onSelectTaxon={setSelectedTaxon}
              isCollapsed={isDrawerCollapsed}
              onCollapsedChange={setIsDrawerCollapsed}
              layerMode={layerMode}
              tempUnit={tempUnit}
              coverage={dataset.coverage}
              selectedZoneIds={selectedZoneIds}
              activeLocationFilter={activeLocationFilter}
              mapHoveredZoneId={mapHoveredZoneId}
              selectedPlantId={selectedPlant?.id ?? loadingGlobalPlant?.id ?? null}
              loadingPlantId={loadingGlobalPlant?.id ?? null}
              savingPlantIds={savingPlantIds}
              savedPlants={savedPlants}
              savedPlantIdSet={savedPlantIdSet}
              pinnedLocation={pinnedLocation}
              onSelectGlobalPlant={handleSelectGlobalPlant}
              onSelectSavedPlant={handleSelectSavedPlant}
              onClearPlant={clearPlantSelection}
              onToggleSaveGlobalItem={handleToggleSaveGlobalItem}
              onToggleSaveProfile={handleToggleSaveProfile}
              onToggleZone={handleToggleZone}
              onToggleZoneRange={handleToggleZoneRange}
              onToggleKoppenGroup={handleToggleKoppenGroup}
              onHoverLegendZone={setLegendHoveredZoneId}
              onRemoveLocationAxis={handleRemoveLocationAxis}
              onClearFilter={handleClearFilter}
            />

            {showInspector && (
              <InspectorPanel
                dataset={dataset}
                selectedPlant={selectedPlant}
                isSelectedPlantSaved={Boolean(
                  selectedPlant && savedPlantIdSet.has(selectedPlant.id)
                )}
                loadingGlobalPlant={loadingGlobalPlant}
                pinnedLocation={pinnedLocation}
                focusedZoneId={focusedZoneId}
                activeLocationFilter={activeLocationFilter}
                browsingTaxonKey={browsingTaxonKey}
                layerMode={layerMode}
                tempUnit={tempUnit}
                coverage={dataset.coverage}
                isMobileExpanded={isMobileInspectorExpanded}
                onSetMobileExpanded={setIsMobileInspectorExpanded}
                onToggleMobileExpanded={() => setIsMobileInspectorExpanded((v) => !v)}
                onMinimizeMobile={() => setIsMobileInspectorOpen(false)}
                onMobileBackToFlora={handleMobileBackToFlora}
                onToggleSavePlant={handleToggleSaveProfile}
                onClearPlant={clearPlantSelection}
                onLocatePlantOrigin={handleLocatePlantOrigin}
                onCloseLocation={() => setPinnedLocation(null)}
                onHighlightZoneGlobally={handleHighlightZoneGlobally}
                onFilterPlantsForLocation={handleFilterPlantsForLocation}
                onBrowsePlantsInZone={handleBrowsePlantsInZone}
                onBrowseTaxonRelatives={handleBrowseTaxonRelatives}
                onClearZoneFocus={handleClearFilter}
              />
            )}

            {/* Mobile-only Bottom Navigation Dock */}
            {isMobile && (
              <nav className="mobile-bottom-dock" aria-label="Mobile atlas navigation">
                <button
                  type="button"
                  id="mobile-dock-flora"
                  className={`mobile-dock-btn ${
                    !isDrawerCollapsed && leftTab === 'plants' ? 'is-active' : ''
                  }`}
                  onClick={() => handleMobileDockTab('plants')}
                  aria-pressed={!isDrawerCollapsed && leftTab === 'plants'}
                >
                  <Sprout size={16} />
                  <span>Flora</span>
                  {selectedPlant && <span className="mobile-dock-dot" aria-hidden="true" />}
                </button>
                <button
                  type="button"
                  id="mobile-dock-zones"
                  className={`mobile-dock-btn ${
                    !isDrawerCollapsed && leftTab === 'zones' ? 'is-active' : ''
                  }`}
                  onClick={() => handleMobileDockTab('zones')}
                  aria-pressed={!isDrawerCollapsed && leftTab === 'zones'}
                >
                  <Layers size={16} />
                  <span>Zones</span>
                  {hasZoneFilter && (
                    <span className="mobile-dock-badge">
                      {activeLocationFilter ? '2' : selectedZoneIds.length}
                    </span>
                  )}
                </button>
                {hasMobileDetails && (
                  <button
                    type="button"
                    id="mobile-dock-details"
                    className={`mobile-dock-btn mobile-dock-btn--details ${
                      isMobileInspectorOpen ? 'is-active' : ''
                    }`}
                    onClick={handleMobileDockDetails}
                    aria-pressed={isMobileInspectorOpen}
                  >
                    {selectedPlant || loadingGlobalPlant ? (
                      <Sprout size={15} />
                    ) : pinnedLocation ? (
                      <MapPin size={15} />
                    ) : (
                      <Info size={15} />
                    )}
                    <span>{mobileDetailsLabel}</span>
                  </button>
                )}
              </nav>
            )}
          </>
        )}
      </main>
    </div>
  );
}

export default App;
