import { useCallback, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  X,
  Crosshair,
  Sprout,
  Sparkles,
  MapPin,
  Sun,
  Droplets,
  Snowflake,
  Flower2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ArrowLeft,
  Compass,
  ExternalLink,
  Loader2,
  Globe2,
  Heart,
  GitBranch,
  ChevronDown,
  ChevronUp,
  Map as MapIcon,
} from 'lucide-react';
import { KOPPEN_BY_CODE, KOPPEN_BY_ID, KOPPEN_GROUPS } from '../data/koppenZones';
import { ENCYCLOPEDIA_GROUPS } from '../data/floraCatalog';
import { USDA_BY_ID } from '../data/usdaZones';
import { useMobileSheetDrag } from '../hooks/useMobileSheetDrag';
import type { ClimateAtlasDataset, CoverageStats } from '../services/climateGridService';
import type {
  GlobalPlantSearchResult,
  LocationClimateFilter,
} from '../services/globalFloraApi';
import {
  evaluatePlantAtLocation,
  getPlantSuitabilityRange,
} from '../services/plantCompatibilityService';
import type {
  ClimateLayerMode,
  ClimatePointData,
  TemperatureUnit,
} from '../types/climate';
import type { PlantProfile } from '../types/plant';
import { formatCoords, formatTemp, formatTempRange } from '../utils/temperature';

interface InspectorPanelProps {
  dataset: ClimateAtlasDataset;
  selectedPlant: PlantProfile | null;
  isSelectedPlantSaved: boolean;
  loadingGlobalPlant: GlobalPlantSearchResult | null;
  pinnedLocation: ClimatePointData | null;
  focusedZoneId: number | null;
  activeLocationFilter: LocationClimateFilter | null;
  browsingTaxonKey: string | null;
  layerMode: ClimateLayerMode;
  tempUnit: TemperatureUnit;
  coverage: CoverageStats;
  isMobileExpanded?: boolean;
  onSetMobileExpanded?: (expanded: boolean) => void;
  onToggleMobileExpanded?: () => void;
  onMinimizeMobile?: () => void;
  onMobileBackToFlora?: () => void;
  onToggleSavePlant: (plant: PlantProfile) => void;
  onClearPlant: () => void;
  onLocatePlantOrigin: (plant: PlantProfile) => void;
  onCloseLocation: () => void;
  onHighlightZoneGlobally: (mode: ClimateLayerMode, zoneId: number) => void;
  onFilterPlantsForLocation: (location: ClimatePointData) => void;
  onBrowsePlantsInZone: (mode: ClimateLayerMode, zoneId: number) => void;
  onBrowseTaxonRelatives: (scientificName: string, rank: 'family' | 'genus') => void;
  onClearZoneFocus: () => void;
}

interface SheetDragHandlers {
  onPointerDown: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => void;
}

function MobileSheetBar({
  isExpanded,
  onToggleExpanded,
  onMinimize,
  onBack,
  backLabel = 'Back',
  dragHandlers,
  consumeJustDragged,
}: {
  isExpanded?: boolean;
  onToggleExpanded?: () => void;
  onMinimize?: () => void;
  onBack?: () => void;
  backLabel?: string;
  dragHandlers: SheetDragHandlers;
  consumeJustDragged: () => boolean;
}) {
  return (
    <div className="mobile-sheet-bar" {...dragHandlers}>
      {onBack && (
        <button
          type="button"
          className="mobile-sheet-bar__back-btn"
          onClick={() => {
            if (consumeJustDragged()) return;
            onBack();
          }}
          aria-label={`Go back to ${backLabel}`}
        >
          <ArrowLeft size={13} />
          <span>{backLabel}</span>
        </button>
      )}
      <button
        type="button"
        className="mobile-sheet-bar__pill-btn"
        onClick={() => {
          if (consumeJustDragged()) return;
          onToggleExpanded?.();
        }}
        aria-label={isExpanded ? 'Switch to half sheet height' : 'Expand details sheet'}
      >
        <span className="mobile-sheet-grab-pill" aria-hidden="true" />
        <span className="mobile-sheet-bar__label">
          {isExpanded ? <ChevronDown size={13} /> : <ChevronUp size={13} />}
          <span>{isExpanded ? 'Half' : 'Expand'}</span>
        </span>
      </button>
      {onMinimize && (
        <button
          type="button"
          className="mobile-sheet-bar__map-btn"
          onClick={() => {
            if (consumeJustDragged()) return;
            onMinimize();
          }}
          aria-label="Hide details and view map"
        >
          <MapIcon size={12} />
          <span>Map</span>
        </button>
      )}
    </div>
  );
}

const SUN_LABELS = {
  'full-sun': 'Full sun',
  'part-shade': 'Part shade',
  'full-shade': 'Full shade',
} as const;

const WATER_LABELS = {
  low: 'Low · Water-wise',
  moderate: 'Moderate',
  high: 'High moisture',
} as const;

function PlantPhotoHero({
  src,
  fallbackSrc,
  alt,
  attribution,
}: {
  src?: string;
  fallbackSrc?: string;
  alt: string;
  attribution?: string;
}) {
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});

  const activeSrc =
    src && !failedUrls[src]
      ? src
      : fallbackSrc && !failedUrls[fallbackSrc]
        ? fallbackSrc
        : undefined;

  if (!activeSrc) {
    return null;
  }

  return (
    <figure className="plant-photo-hero">
      <img
        src={activeSrc}
        alt={alt}
        className="plant-photo-hero__img"
        onError={() =>
          setFailedUrls((prev) => ({
            ...prev,
            [activeSrc]: true,
          }))
        }
      />
      {attribution && <figcaption className="plant-photo-hero__cap">{attribution}</figcaption>}
    </figure>
  );
}

export function InspectorPanel({
  dataset,
  selectedPlant,
  isSelectedPlantSaved,
  loadingGlobalPlant,
  pinnedLocation,
  focusedZoneId,
  activeLocationFilter,
  browsingTaxonKey,
  layerMode,
  tempUnit,
  coverage,
  isMobileExpanded = false,
  onSetMobileExpanded,
  onToggleMobileExpanded,
  onMinimizeMobile,
  onMobileBackToFlora,
  onToggleSavePlant,
  onClearPlant,
  onLocatePlantOrigin,
  onCloseLocation,
  onHighlightZoneGlobally,
  onFilterPlantsForLocation,
  onBrowsePlantsInZone,
  onBrowseTaxonRelatives,
  onClearZoneFocus,
}: InspectorPanelProps) {
  const handleSheetMinimize = useCallback(() => {
    onMinimizeMobile?.();
  }, [onMinimizeMobile]);

  const { sheetDragStyle, dragHandlers, consumeJustDragged } = useMobileSheetDrag({
    canExpand: true,
    isExpanded: isMobileExpanded,
    onMinimize: handleSheetMinimize,
    onSetExpanded: onSetMobileExpanded,
  });

  const panelClassName = `inspector-panel ${isMobileExpanded ? 'is-mobile-expanded' : ''}`;

  // =========================================================================
  // Mode 0: Hydrating a Live Plant from GBIF + iNaturalist + Wikipedia
  // =========================================================================
  if (loadingGlobalPlant) {
    return (
      <aside
        className={panelClassName}
        style={sheetDragStyle}
        id="plant-inspector-loading"
        aria-label={`Loading ${loadingGlobalPlant.commonName}`}
      >
        <MobileSheetBar
          isExpanded={isMobileExpanded}
          onToggleExpanded={onToggleMobileExpanded}
          onMinimize={onMinimizeMobile}
          onBack={onMobileBackToFlora}
          backLabel="Flora"
          dragHandlers={dragHandlers}
          consumeJustDragged={consumeJustDragged}
        />
        <div className="inspector-header">
          <div className="inspector-header__title-wrap">
            <div className="inspector-eyebrow">
              <Globe2 size={12} />
              <span>Global Plantae Index</span>
            </div>
            <h2 className="inspector-title">{loadingGlobalPlant.commonName}</h2>
            <div className="inspector-subline">
              <em className="latin-name">{loadingGlobalPlant.scientificName}</em>
            </div>
          </div>
          <button
            type="button"
            className="icon-ghost-btn"
            onClick={onClearPlant}
            aria-label="Cancel plant lookup"
          >
            <X size={16} />
          </button>
        </div>

        <PlantPhotoHero
          src={loadingGlobalPlant.mediumImageUrl ?? loadingGlobalPlant.thumbnailUrl}
          fallbackSrc={loadingGlobalPlant.thumbnailUrl}
          alt={loadingGlobalPlant.commonName}
          attribution={loadingGlobalPlant.imageAttribution}
        />

        <div className="hydrating-card">
          <Loader2 size={18} className="loader-spin" />
          <div>
            <div className="hydrating-card__title">Modeling global growing range…</div>
            <p className="hydrating-card__desc">
              Sampling wild GBIF &amp; iNaturalist occurrences against Zonae’s 0.25° climate and
              USDA hardiness grids.
            </p>
          </div>
        </div>
      </aside>
    );
  }

  // =========================================================================
  // Mode 1: Encyclopedia Plant Monograph (Curated OR Live 400k+ Species!)
  // =========================================================================
  if (selectedPlant) {
    const hasClimateModel = selectedPlant.preferredKoppenCodes.length > 0;
    const range = hasClimateModel ? getPlantSuitabilityRange(dataset, selectedPlant) : null;
    const siteAssessment =
      hasClimateModel && pinnedLocation
        ? evaluatePlantAtLocation(selectedPlant, pinnedLocation)
        : null;
    const groupMeta = ENCYCLOPEDIA_GROUPS.find((g) => g.id === selectedPlant.encyclopediaGroup);
    const familyName = selectedPlant.taxonomy?.family;
    const rawGenus =
      selectedPlant.taxonomy?.genus ?? selectedPlant.scientificName.trim().split(/\s+/)[0];
    const genusName = rawGenus && /^[A-Z][a-z-]+$/.test(rawGenus) ? rawGenus : undefined;

    return (
      <aside
        className={panelClassName}
        style={sheetDragStyle}
        id="plant-inspector"
        aria-label={`${selectedPlant.commonName} encyclopedia profile`}
      >
        <MobileSheetBar
          isExpanded={isMobileExpanded}
          onToggleExpanded={onToggleMobileExpanded}
          onMinimize={onMinimizeMobile}
          onBack={onMobileBackToFlora}
          backLabel="Flora"
          dragHandlers={dragHandlers}
          consumeJustDragged={consumeJustDragged}
        />
        <div className="inspector-header">
          <div className="inspector-header__title-wrap">
            <div className="inspector-eyebrow">
              <span
                className="plant-eyebrow-dot"
                style={{ backgroundColor: selectedPlant.accentColor }}
                aria-hidden="true"
              />
              <span>
                {selectedPlant.source === 'global-api'
                  ? familyName
                    ? `Plantae · ${familyName}`
                    : 'Global Plantae Index'
                  : `${groupMeta?.label ?? 'Flora'} · ${selectedPlant.biome}`}
              </span>
            </div>
            <h2 className="inspector-title">{selectedPlant.commonName}</h2>
            <div className="inspector-subline">
              <em className="latin-name">{selectedPlant.scientificName}</em>
              {selectedPlant.localName && (
                <>
                  <span className="meta-sep">·</span>
                  <span>{selectedPlant.localName}</span>
                </>
              )}
            </div>
            <div className="inspector-origin-line">
              <span>
                {selectedPlant.source === 'global-api'
                  ? selectedPlant.totalWildSightings &&
                    selectedPlant.countrySightings &&
                    selectedPlant.countrySightings.length > 0
                    ? `${selectedPlant.totalWildSightings.toLocaleString()} wild & naturalized sightings across ${
                        selectedPlant.countrySightings.length
                      } ${selectedPlant.countrySightings.length === 1 ? 'country' : 'countries'} (GBIF)`
                    : selectedPlant.inferredFromObservations
                      ? `Modeled from ${selectedPlant.inferredFromObservations} wild & naturalized climate samples (GBIF)`
                      : 'Global biodiversity taxonomy record'
                  : `Native to ${selectedPlant.nativeOriginLabel}`}
              </span>
            </div>
            {(familyName || genusName) && (
              <div className="relatives-bar" aria-label="Browse related plant taxa">
                <GitBranch size={11} className="relatives-bar__icon" aria-hidden="true" />
                <span className="relatives-bar__label">Relatives:</span>
                {familyName && (
                  <button
                    type="button"
                    className="relative-taxon-chip"
                    onClick={() => onBrowseTaxonRelatives(familyName, 'family')}
                    disabled={browsingTaxonKey === `family:${familyName}`}
                    title={`Browse all species in family ${familyName}`}
                  >
                    {browsingTaxonKey === `family:${familyName}` && (
                      <Loader2 size={10} className="loader-spin" />
                    )}
                    <span>{familyName}</span>
                    <span className="relative-taxon-chip__rank">Family</span>
                  </button>
                )}
                {genusName && (
                  <button
                    type="button"
                    className="relative-taxon-chip"
                    onClick={() => onBrowseTaxonRelatives(genusName, 'genus')}
                    disabled={browsingTaxonKey === `genus:${genusName}`}
                    title={`Browse all species in genus ${genusName}`}
                  >
                    {browsingTaxonKey === `genus:${genusName}` && (
                      <Loader2 size={10} className="loader-spin" />
                    )}
                    <em>{genusName}</em>
                    <span className="relative-taxon-chip__rank">Genus</span>
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="inspector-header__actions">
            <button
              type="button"
              id="plant-inspector-save-btn"
              className={`save-plant-pill ${isSelectedPlantSaved ? 'is-saved' : ''}`}
              onClick={() => onToggleSavePlant(selectedPlant)}
              aria-pressed={isSelectedPlantSaved}
              title={isSelectedPlantSaved ? 'Remove from Saved' : 'Save plant'}
            >
              <Heart size={13} fill={isSelectedPlantSaved ? 'currentColor' : 'none'} />
              <span>{isSelectedPlantSaved ? 'Saved' : 'Save'}</span>
            </button>
            <button
              type="button"
              id="plant-inspector-close-btn"
              className="icon-ghost-btn"
              onClick={onClearPlant}
              aria-label="Close plant profile"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Real Botanical Photograph */}
        <PlantPhotoHero
          src={selectedPlant.imageUrl}
          fallbackSrc={selectedPlant.fallbackImageUrl}
          alt={`${selectedPlant.commonName} (${selectedPlant.scientificName})`}
          attribution={selectedPlant.imageAttribution}
        />

        {/* Live Site Verdict if a location is pinned on the map */}
        {siteAssessment && pinnedLocation && (
          <div className={`site-verdict site-verdict--${siteAssessment.verdict}`}>
            <div className="site-verdict__head">
              {siteAssessment.verdict === 'thrives' ? (
                <CheckCircle2 size={16} />
              ) : siteAssessment.verdict === 'survives-with-care' ? (
                <AlertTriangle size={16} />
              ) : (
                <XCircle size={16} />
              )}
              <div>
                <div className="site-verdict__title">
                  {siteAssessment.verdict === 'thrives'
                    ? 'Thrives'
                    : siteAssessment.verdict === 'survives-with-care'
                      ? 'Survives with care'
                      : 'Unlikely'}{' '}
                  in {pinnedLocation.nearestCityName ?? pinnedLocation.countryName ?? 'pinned spot'}
                </div>
                <div className="site-verdict__sub">
                  {pinnedLocation.koppen.code} · USDA {pinnedLocation.usda.code} · Min{' '}
                  {formatTemp(pinnedLocation.vitals.extremeMinC, tempUnit, 0)}
                </div>
              </div>
            </div>
            {siteAssessment.limitingFactors.length > 0 && (
              <p className="site-verdict__note">{siteAssessment.limitingFactors[0]}</p>
            )}
            {siteAssessment.careNotes.length > 0 && (
              <p className="site-verdict__care">{siteAssessment.careNotes[0]}</p>
            )}
          </div>
        )}

        {/* Global Growing Range Coverage Bar */}
        {range ? (
          <div className="inspector-section">
            <div className="section-label-row">
              <h3 className="section-label">Global Growing Range</h3>
              <span className="mono-stat">
                {(range.thrivesPct + range.carePct).toFixed(1)}% of Earth’s land
              </span>
            </div>
            <div className="suitability-bar" aria-label="Global suitability breakdown">
              {range.thrivesPct > 0 && (
                <div
                  className="suitability-bar__seg suitability-bar__seg--thrives"
                  style={{ width: `${range.thrivesPct}%` }}
                  title={`Thrives: ${range.thrivesPct.toFixed(1)}%`}
                />
              )}
              {range.carePct > 0 && (
                <div
                  className="suitability-bar__seg suitability-bar__seg--care"
                  style={{ width: `${range.carePct}%` }}
                  title={`Survives with care: ${range.carePct.toFixed(1)}%`}
                />
              )}
              {range.unlikelyPct > 0 && (
                <div
                  className="suitability-bar__seg suitability-bar__seg--unlikely"
                  style={{ width: `${range.unlikelyPct}%` }}
                  title={`Unlikely: ${range.unlikelyPct.toFixed(1)}%`}
                />
              )}
            </div>
            <div className="suitability-stats">
              <span>
                <i className="suitability-dot suitability-dot--thrives" />
                Thrives {range.thrivesPct.toFixed(1)}%
              </span>
              <span>
                <i className="suitability-dot suitability-dot--care" />
                With care {range.carePct.toFixed(1)}%
              </span>
              <span>
                <i className="suitability-dot suitability-dot--unlikely" />
                Unlikely {range.unlikelyPct.toFixed(1)}%
              </span>
            </div>
          </div>
        ) : (
          <div className="matched-plants-empty">
            Insufficient georeferenced wild records in GBIF/iNaturalist to model a global climate
            range for this rare species.
          </div>
        )}

        {/* Botanical Summary & Highlights */}
        <div className="inspector-section">
          <p className="inspector-prose">{selectedPlant.summary}</p>
          {(selectedPlant.summarySource === 'wikipedia' ||
            (!selectedPlant.summarySource &&
              selectedPlant.source === 'global-api' &&
              Boolean(selectedPlant.wikipediaUrl))) && (
            <div className="summary-source-meta">
              <span>Description from</span>
              {selectedPlant.wikipediaUrl ? (
                <a
                  href={selectedPlant.wikipediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Wikipedia
                </a>
              ) : (
                <span>Wikipedia</span>
              )}
            </div>
          )}
          {selectedPlant.highlights.length > 0 && (
            <div className="trait-row">
              {selectedPlant.highlights.map((h) => (
                <span key={h} className="trait-tag">
                  {h}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Growing Specifications Grid */}
        {hasClimateModel && (
          <div className="inspector-section">
            <h3 className="section-label">
              {selectedPlant.source === 'global-api'
                ? 'Inferred Climate Profile'
                : 'Growing Requirements'}
            </h3>
            <dl className="vitals-grid">
              <div className="vital-cell">
                <dt className="vital-dt-icon">
                  <Snowflake size={11} /> Hardiness
                </dt>
                <dd>
                  USDA {selectedPlant.hardiness.minUsdaCode}–{selectedPlant.hardiness.maxUsdaCode}
                </dd>
              </div>
              <div className="vital-cell">
                <dt className="vital-dt-icon">
                  <Sun size={11} /> Sunlight
                </dt>
                <dd className="vital-dd-text">
                  {selectedPlant.sunlight.map((s) => SUN_LABELS[s]).join(' / ')}
                </dd>
              </div>
              <div className="vital-cell">
                <dt className="vital-dt-icon">
                  <Droplets size={11} /> Moisture
                </dt>
                <dd className="vital-dd-text">{WATER_LABELS[selectedPlant.water]}</dd>
              </div>
              <div className="vital-cell">
                <dt className="vital-dt-icon">
                  <Flower2 size={11} />{' '}
                  {selectedPlant.source === 'global-api' ? 'Frost Profile' : 'Peak Season'}
                </dt>
                <dd className="vital-dd-text">
                  {selectedPlant.source === 'global-api'
                    ? selectedPlant.frostTolerance
                    : `${selectedPlant.bloomSeason} · ${selectedPlant.heightLabel}`}
                </dd>
              </div>
            </dl>
          </div>
        )}

        {/* Preferred Climate Chips */}
        {selectedPlant.preferredKoppenCodes.length > 0 && (
          <div className="inspector-section">
            <h3 className="section-label">Preferred Climates</h3>
            <div className="koppen-chip-row">
              {selectedPlant.preferredKoppenCodes.map((code) => {
                const kZone = KOPPEN_BY_CODE[code];
                if (!kZone) return null;
                return (
                  <button
                    key={code}
                    type="button"
                    className="koppen-pill-btn"
                    onClick={() => onHighlightZoneGlobally('koppen', kZone.id)}
                    title={`Highlight ${kZone.code} (${kZone.name}) worldwide`}
                  >
                    <span
                      className="swatch-dot"
                      style={{ backgroundColor: kZone.color }}
                      aria-hidden="true"
                    />
                    <span className="koppen-pill-btn__code">{kZone.code}</span>
                    <span className="koppen-pill-btn__name">
                      {kZone.name.split('(')[0].trim()}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Cultivation / Habitat Note */}
        <div className="cultivation-callout">
          <div className="cultivation-callout__icon">
            <Sprout size={15} />
          </div>
          <div className="cultivation-callout__body">
            <div className="cultivation-callout__title">
              {selectedPlant.source === 'global-api' ? 'Habitat & Climate Note' : 'Cultivation Tip'}
            </div>
            <p className="cultivation-callout__desc">{selectedPlant.cultivationTip}</p>
          </div>
        </div>

        {/* External Botanical References (Wikipedia / GBIF) */}
        {(selectedPlant.wikipediaUrl || selectedPlant.gbifKey) && (
          <div className="external-links-row">
            {selectedPlant.wikipediaUrl && (
              <a
                href={selectedPlant.wikipediaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ext-ref-link"
              >
                <span>Wikipedia</span>
                <ExternalLink size={11} />
              </a>
            )}
            {selectedPlant.gbifKey && (
              <a
                href={`https://www.gbif.org/species/${selectedPlant.gbifKey}`}
                target="_blank"
                rel="noopener noreferrer"
                className="ext-ref-link"
              >
                <span>GBIF Record</span>
                <ExternalLink size={11} />
              </a>
            )}
          </div>
        )}

        <div className="inspector-footer-actions">
          {hasClimateModel && (
            <button
              type="button"
              className="secondary-full-btn"
              onClick={() => onLocatePlantOrigin(selectedPlant)}
            >
              <Compass size={13} />
              Fly to primary region ({selectedPlant.originRegion})
            </button>
          )}

          {pinnedLocation ? (
            <button
              type="button"
              className="secondary-full-btn"
              onClick={onClearPlant}
            >
              <ArrowLeft size={13} />
              Back to {pinnedLocation.nearestCityName ?? pinnedLocation.countryName ?? 'pinned location'}
            </button>
          ) : (
            <div className="inspector-footnote">
              <Sparkles size={13} />
              <span>
                Click anywhere on the map to check if {selectedPlant.commonName} will thrive in that climate.
              </span>
            </div>
          )}
        </div>
      </aside>
    );
  }

  // =========================================================================
  // Mode 2: Global Location Pinned
  // =========================================================================
  if (pinnedLocation) {
    const { koppen, usda, vitals, lat, lon, countryName, nearestCityName } = pinnedLocation;
    const koppenGroup = KOPPEN_GROUPS[koppen.group];
    const title = nearestCityName || countryName || 'Selected Location';
    const subtitle = nearestCityName && countryName ? countryName : formatCoords(lat, lon);

    const isFilteringThisLocation =
      activeLocationFilter !== null &&
      activeLocationFilter.koppenId === koppen.id &&
      activeLocationFilter.usdaId === usda.id;

    return (
      <aside
        className={panelClassName}
        style={sheetDragStyle}
        id="location-inspector"
        aria-label="Selected location climate details and matching flora"
      >
        <MobileSheetBar
          isExpanded={isMobileExpanded}
          onToggleExpanded={onToggleMobileExpanded}
          onMinimize={onMinimizeMobile}
          dragHandlers={dragHandlers}
          consumeJustDragged={consumeJustDragged}
        />
        <div className="inspector-header">
          <div className="inspector-header__title-wrap">
            <div className="inspector-eyebrow">
              <MapPin size={12} />
              <span>Pinned Location</span>
            </div>
            <h2 className="inspector-title">{title}</h2>
            <div className="inspector-subline">
              <span>{subtitle}</span>
              {nearestCityName && countryName && (
                <>
                  <span className="meta-sep">·</span>
                  <span className="mono-coords">{formatCoords(lat, lon)}</span>
                </>
              )}
            </div>
          </div>
          <button
            type="button"
            id="inspector-close-btn"
            className="icon-ghost-btn"
            onClick={onCloseLocation}
            aria-label="Close location inspector"
          >
            <X size={16} />
          </button>
        </div>

        {/* Dual Classification Pair */}
        <div className="classification-pair">
          <div className={`class-tile ${layerMode === 'koppen' ? 'is-primary' : ''}`}>
            <div className="class-tile__top">
              <span className="class-tile__system">Köppen-Geiger</span>
              <span
                className="swatch-dot"
                style={{ backgroundColor: koppen.color }}
                aria-hidden="true"
              />
            </div>
            <div className="class-tile__code">{koppen.code}</div>
            <div className="class-tile__name">{koppen.name}</div>
            <button
              type="button"
              id="highlight-koppen-twins-btn"
              className="twin-action-btn"
              onClick={() => onHighlightZoneGlobally('koppen', koppen.id)}
            >
              <Crosshair size={12} />
              Show {koppen.code} zone
            </button>
          </div>

          <div className={`class-tile ${layerMode === 'usda' ? 'is-primary' : ''}`}>
            <div className="class-tile__top">
              <span className="class-tile__system">USDA Hardiness</span>
              <span
                className="swatch-dot"
                style={{ backgroundColor: usda.color }}
                aria-hidden="true"
              />
            </div>
            <div className="class-tile__code">Zone {usda.code}</div>
            <div className="class-tile__name">
              {formatTempRange(
                usda.minTempC,
                usda.maxTempC,
                usda.minTempF,
                usda.maxTempF,
                tempUnit
              )}
            </div>
            <button
              type="button"
              id="highlight-usda-twins-btn"
              className="twin-action-btn"
              onClick={() => onHighlightZoneGlobally('usda', usda.id)}
            >
              <Crosshair size={12} />
              Show hardiness band
            </button>
          </div>
        </div>

        {/* Climate Vitals */}
        <div className="inspector-section">
          <h3 className="section-label">Climate Vitals</h3>
          <dl className="vitals-grid">
            <div className="vital-cell">
              <dt>Est. Extreme Min</dt>
              <dd>{formatTemp(vitals.extremeMinC, tempUnit, 1)}</dd>
            </div>
            <div className="vital-cell">
              <dt>Annual Mean</dt>
              <dd>
                {vitals.meanAnnualC !== null
                  ? formatTemp(vitals.meanAnnualC, tempUnit, 1)
                  : '—'}
              </dd>
            </div>
            <div className="vital-cell">
              <dt>Peak Summer</dt>
              <dd>
                {vitals.peakSummerC !== null
                  ? formatTemp(vitals.peakSummerC, tempUnit, 1)
                  : '—'}
              </dd>
            </div>
            <div className="vital-cell">
              <dt>Solar Irradiance</dt>
              <dd>{vitals.solarGhi !== null ? `${vitals.solarGhi.toFixed(1)} kWh/m²` : '—'}</dd>
            </div>
          </dl>
        </div>

        {/* Filter Global Flora by This Location's Climate (Both Köppen + USDA Hardiness) */}
        <div className="inspector-section">
          <button
            type="button"
            id="filter-location-plants-btn"
            className={`location-filter-btn ${isFilteringThisLocation ? 'is-active' : ''}`}
            onClick={() => onFilterPlantsForLocation(pinnedLocation)}
          >
            <span className="location-filter-btn__left">
              <Sprout size={15} className="location-filter-btn__icon" />
              <span className="location-filter-btn__copy">
                {isFilteringThisLocation ? (
                  <>
                    <strong>Filtering plants for {title}</strong>
                    <span className="location-filter-btn__sub">&amp; showing climate twins</span>
                  </>
                ) : (
                  <>
                    <strong>Filter plants for {title}</strong>
                    <span className="location-filter-btn__sub">&amp; show climate twins</span>
                  </>
                )}
              </span>
            </span>
            <span className="location-filter-btn__badge">
              <span
                className="swatch-dot"
                style={{ backgroundColor: koppen.color }}
                aria-hidden="true"
              />
              <span>
                {koppen.code} · {usda.code}
              </span>
            </span>
          </button>
        </div>

        {/* Botanical & Growing Profile */}
        <div className="inspector-section">
          <h3 className="section-label">Growing Profile</h3>
          <div className="trait-row">
            <span className="trait-tag">Family: {koppenGroup.name}</span>
            <span className="trait-tag">Moisture: {koppen.moistureRegime}</span>
            <span className="trait-tag">Frost: {koppen.frostRisk}</span>
          </div>
          <p className="inspector-prose">{koppen.horticulturalNote}</p>
          <p className="inspector-prose inspector-prose--secondary">
            <strong>Winter hardiness ({usda.code}):</strong> {usda.gardeningNote}
          </p>
        </div>
      </aside>
    );
  }

  // =========================================================================
  // Mode 3: Focused Single Global Zone from Legend
  // =========================================================================
  if (focusedZoneId !== null) {
    if (layerMode === 'koppen') {
      const zone = KOPPEN_BY_ID[focusedZoneId];
      if (!zone) return null;
      const pct = coverage.koppen[String(zone.id)] ?? 0;
      const group = KOPPEN_GROUPS[zone.group];

      return (
        <aside
          className={panelClassName}
          style={sheetDragStyle}
          id="zone-inspector"
          aria-label="Climate zone monograph"
        >
          <MobileSheetBar
            isExpanded={isMobileExpanded}
            onToggleExpanded={onToggleMobileExpanded}
            onMinimize={onMinimizeMobile}
            dragHandlers={dragHandlers}
            consumeJustDragged={consumeJustDragged}
          />
          <div className="inspector-header">
            <div className="inspector-header__title-wrap">
              <div className="inspector-eyebrow">
                <span className="swatch-dot" style={{ backgroundColor: zone.color }} />
                <span>Group {zone.group} · {group.name}</span>
              </div>
              <h2 className="inspector-title">
                <span className="inspector-title__code">{zone.code}</span> {zone.name}
              </h2>
              <div className="inspector-subline">
                <span>Covers {pct.toFixed(1)}% of Earth’s land area</span>
              </div>
            </div>
            <button
              type="button"
              className="icon-ghost-btn"
              onClick={onClearZoneFocus}
              aria-label="Clear selected zone"
            >
              <X size={16} />
            </button>
          </div>

          <div className="inspector-section">
            <p className="inspector-prose">{zone.shortDescription}</p>
            <div className="trait-row">
              <span className="trait-tag">Moisture: {zone.moistureRegime}</span>
              <span className="trait-tag">Frost Risk: {zone.frostRisk}</span>
            </div>
          </div>

          <div className="inspector-section">
            <button
              type="button"
              id="browse-koppen-zone-plants-btn"
              className="location-filter-btn"
              onClick={() => onBrowsePlantsInZone('koppen', zone.id)}
            >
              <span className="location-filter-btn__left">
                <Sprout size={15} className="location-filter-btn__icon" />
                <span className="location-filter-btn__copy">
                  <strong>Browse plants in {zone.code}</strong>
                  <span className="location-filter-btn__sub">Open live global Flora catalog</span>
                </span>
              </span>
              <span className="location-filter-btn__badge">
                <span
                  className="swatch-dot"
                  style={{ backgroundColor: zone.color }}
                  aria-hidden="true"
                />
                <span>{zone.code}</span>
              </span>
            </button>
          </div>

          <div className="inspector-section">
            <h3 className="section-label">Representative Regions</h3>
            <div className="region-chips">
              {zone.exampleRegions.map((reg) => (
                <span key={reg} className="region-chip">
                  {reg}
                </span>
              ))}
            </div>
          </div>

          <div className="inspector-footnote">
            <Sparkles size={13} />
            <span>
              Browse {zone.code} species in the Flora tab, or click the map to pin a city for both
              Köppen and USDA hardiness filtering.
            </span>
          </div>
        </aside>
      );
    }

    const usda = USDA_BY_ID[focusedZoneId];
    if (!usda) return null;
    const pct = coverage.usda[String(usda.id)] ?? 0;

    return (
      <aside
        className={panelClassName}
        style={sheetDragStyle}
        id="zone-inspector"
        aria-label="USDA hardiness zone monograph"
      >
        <MobileSheetBar
          isExpanded={isMobileExpanded}
          onToggleExpanded={onToggleMobileExpanded}
          onMinimize={onMinimizeMobile}
          dragHandlers={dragHandlers}
          consumeJustDragged={consumeJustDragged}
        />
        <div className="inspector-header">
          <div className="inspector-header__title-wrap">
            <div className="inspector-eyebrow">
              <span className="swatch-dot" style={{ backgroundColor: usda.color }} />
              <span>USDA Plant Hardiness</span>
            </div>
            <h2 className="inspector-title">Zone {usda.code}</h2>
            <div className="inspector-subline">
              <span>{usda.winterProfile}</span>
              <span className="meta-sep">·</span>
              <span>{pct.toFixed(1)}% of global land</span>
            </div>
          </div>
          <button
            type="button"
            className="icon-ghost-btn"
            onClick={onClearZoneFocus}
            aria-label="Clear selected zone"
          >
            <X size={16} />
          </button>
        </div>

        <div className="inspector-section">
          <h3 className="section-label">Average Annual Extreme Minimum</h3>
          <div className="usda-range-callout">
            <strong>
              {formatTempRange(
                usda.minTempC,
                usda.maxTempC,
                usda.minTempF,
                usda.maxTempF,
                tempUnit
              )}
            </strong>
            <span>
              (
              {formatTempRange(
                usda.minTempC,
                usda.maxTempC,
                usda.minTempF,
                usda.maxTempF,
                tempUnit === 'C' ? 'F' : 'C'
              )}
              )
            </span>
          </div>
        </div>

        <div className="inspector-section">
          <button
            type="button"
            id="browse-usda-zone-plants-btn"
            className="location-filter-btn"
            onClick={() => onBrowsePlantsInZone('usda', usda.id)}
          >
            <span className="location-filter-btn__left">
              <Sprout size={15} className="location-filter-btn__icon" />
              <span className="location-filter-btn__copy">
                <strong>Browse plants in Zone {usda.code}</strong>
                <span className="location-filter-btn__sub">Open live global Flora catalog</span>
              </span>
            </span>
            <span className="location-filter-btn__badge">
              <span
                className="swatch-dot"
                style={{ backgroundColor: usda.color }}
                aria-hidden="true"
              />
              <span>USDA {usda.code}</span>
            </span>
          </button>
        </div>

        <div className="inspector-section">
          <h3 className="section-label">Horticultural Guidance</h3>
          <p className="inspector-prose">{usda.gardeningNote}</p>
        </div>
      </aside>
    );
  }

  return null;
}
