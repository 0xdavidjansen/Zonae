import { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { Compass } from 'lucide-react';
import { KOPPEN_ZONES } from './data/koppenZones';
import { FLORA_BY_ID } from './data/floraCatalog';
import {
  getClimateAt,
  loadClimateAtlasDataset,
  type ClimateAtlasDataset,
} from './services/climateGridService';
import {
  fetchPlantPhoto,
  getCachedPlantPhoto,
  hydrateGlobalPlant,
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
import { ZoneLegend, type LeftDrawerTab } from './components/ZoneLegend';
import { InspectorPanel } from './components/InspectorPanel';

export function App() {
  const [dataset, setDataset] = useState<ClimateAtlasDataset | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<LeftDrawerTab>('plants');
  const [isDrawerCollapsed, setIsDrawerCollapsed] = useState(false);
  const [layerMode, setLayerMode] = useState<ClimateLayerMode>('koppen');
  const [tempUnit, setTempUnit] = useState<TemperatureUnit>('C');

  const [savedPlants, setSavedPlants] = useState<PlantProfile[]>(() => loadSavedPlants());
  const [savingPlantIds, setSavingPlantIds] = useState<Set<string>>(() => new Set());

  const [selectedPlant, setSelectedPlant] = useState<PlantProfile | null>(null);
  const [photoLoadingPlantId, setPhotoLoadingPlantId] = useState<string | null>(null);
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
    setPhotoLoadingPlantId(null);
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

  const handleSelectCuratedPlant = useCallback((plantId: string | null) => {
    hydrateAbortRef.current?.abort();
    setLoadingGlobalPlant(null);

    if (!plantId) {
      setSelectedPlant(null);
      return;
    }

    const base = FLORA_BY_ID[plantId];
    if (!base) return;

    const cachedMedia = getCachedPlantPhoto(base.scientificName);
    setSelectedPlant(
      cachedMedia
        ? {
            ...base,
            imageUrl: base.imageUrl ?? cachedMedia.url,
            fallbackImageUrl: base.fallbackImageUrl ?? cachedMedia.fallbackUrl,
            imageAttribution: base.imageAttribution ?? cachedMedia.attribution,
            wikipediaUrl: base.wikipediaUrl ?? cachedMedia.wikipediaUrl,
          }
        : base
    );
    setLegendHoveredZoneId(null);

    if (cachedMedia?.url || base.imageUrl) {
      setPhotoLoadingPlantId(null);
      return;
    }

    setPhotoLoadingPlantId(base.id);
    const ctrl = new AbortController();
    hydrateAbortRef.current = ctrl;
    fetchPlantPhoto(base.scientificName, ctrl.signal)
      .then((media) => {
        if (ctrl.signal.aborted) return;
        setPhotoLoadingPlantId((curr) => (curr === base.id ? null : curr));
        if (!media.url && !media.wikipediaUrl) return;
        setSelectedPlant((prev) =>
          prev && prev.id === base.id
            ? {
                ...prev,
                imageUrl: prev.imageUrl ?? media.url,
                fallbackImageUrl: prev.fallbackImageUrl ?? media.fallbackUrl,
                imageAttribution: prev.imageAttribution ?? media.attribution,
                wikipediaUrl: prev.wikipediaUrl ?? media.wikipediaUrl,
              }
            : prev
        );
      })
      .catch(() => {
        if (!ctrl.signal.aborted) {
          setPhotoLoadingPlantId((curr) => (curr === base.id ? null : curr));
        }
      });
  }, []);

  const handleSelectSavedPlant = useCallback((plant: PlantProfile) => {
    hydrateAbortRef.current?.abort();
    setLoadingGlobalPlant(null);
    setPhotoLoadingPlantId(null);
    setSelectedPlant(plant);
    setLegendHoveredZoneId(null);
  }, []);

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
    [clearPlantSelection, dataset, handleSelectSavedPlant, savedPlants, selectedPlant?.id]
  );

  const handleLocatePlantOrigin = useCallback((plant: PlantProfile) => {
    setFlyToTarget((prev) => ({
      lat: plant.nativeCenter.lat,
      lon: plant.nativeCenter.lon,
      zoomLevel: plant.nativeCenter.zoomLevel ?? 4.2,
      seq: (prev?.seq ?? 0) + 1,
    }));
  }, []);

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

  const handleSelectLocation = useCallback((point: ClimatePointData) => {
    setPinnedLocation(point);
  }, []);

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
    },
    [dataset]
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
    },
    [dataset]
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
    },
    [clearPlantSelection]
  );

  const handleFilterPlantsForLocation = useCallback(
    (location: ClimatePointData) => {
      clearPlantSelection();
      setLeftTab('plants');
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
    },
    [clearPlantSelection, layerMode]
  );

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
              selectedPlant={selectedPlant}
              pinnedLocation={pinnedLocation}
              flyToTarget={flyToTarget}
              onSelectLocation={handleSelectLocation}
              onClearSelectedPlant={clearPlantSelection}
              onLocatePlantOrigin={handleLocatePlantOrigin}
              onHoverZoneChange={setMapHoveredZoneId}
            />

            <ZoneLegend
              dataset={dataset}
              activeTab={leftTab}
              onTabChange={setLeftTab}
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

            <InspectorPanel
              dataset={dataset}
              selectedPlant={selectedPlant}
              isSelectedPlantSaved={Boolean(selectedPlant && savedPlantIdSet.has(selectedPlant.id))}
              isLoadingPhoto={Boolean(selectedPlant && photoLoadingPlantId === selectedPlant.id)}
              loadingGlobalPlant={loadingGlobalPlant}
              pinnedLocation={pinnedLocation}
              focusedZoneId={focusedZoneId}
              activeLocationFilter={activeLocationFilter}
              layerMode={layerMode}
              tempUnit={tempUnit}
              coverage={dataset.coverage}
              onSelectPlant={handleSelectCuratedPlant}
              onToggleSavePlant={handleToggleSaveProfile}
              onClearPlant={clearPlantSelection}
              onLocatePlantOrigin={handleLocatePlantOrigin}
              onCloseLocation={() => setPinnedLocation(null)}
              onHighlightZoneGlobally={handleHighlightZoneGlobally}
              onFilterPlantsForLocation={handleFilterPlantsForLocation}
              onClearZoneFocus={handleClearFilter}
            />
          </>
        )}
      </main>
    </div>
  );
}

export default App;
