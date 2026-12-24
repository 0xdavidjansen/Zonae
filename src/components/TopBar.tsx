import { useState, useMemo, useRef, useEffect } from 'react';
import { ArrowLeft, Search, X, MapPin, Loader2 } from 'lucide-react';
import { REFERENCE_CITIES } from '../data/referenceCities';
import type { ClimateLayerMode, ReferenceCity, TemperatureUnit } from '../types/climate';
import { parseCoordinateQuery } from '../utils/coordinates';
import { ZonaeLogo } from './ZonaeLogo';

interface TopBarProps {
  layerMode: ClimateLayerMode;
  tempUnit: TemperatureUnit;
  onLayerModeChange: (mode: ClimateLayerMode) => void;
  onTempUnitChange: (unit: TemperatureUnit) => void;
  onSelectCity: (city: ReferenceCity) => void;
  onSelectCoordinate: (lat: number, lon: number) => void;
}

interface OpenMeteoGeocodingItem {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  country_code?: string;
  admin1?: string;
  population?: number;
}

const GEOCODE_CACHE = new Map<string, ReferenceCity[]>();

function formatPopulation(pop?: number): string | undefined {
  if (!pop || pop < 1000) return undefined;
  if (pop >= 1_000_000) return `${(pop / 1_000_000).toFixed(1)}M`;
  if (pop >= 10_000) return `${Math.round(pop / 1_000)}k`;
  return `${(pop / 1_000).toFixed(1)}k`;
}

function mapGeocodingResult(item: OpenMeteoGeocodingItem): ReferenceCity {
  const region =
    item.admin1 && item.admin1.toLowerCase() !== item.name.toLowerCase()
      ? item.admin1
      : undefined;
  const pop = formatPopulation(item.population);
  const note = [region, pop].filter(Boolean).join(' · ') || undefined;

  return {
    name: item.name,
    country: item.country || item.country_code || '',
    lat: item.latitude,
    lon: item.longitude,
    note,
  };
}

export function TopBar({
  layerMode,
  tempUnit,
  onLayerModeChange,
  onTempUnitChange,
  onSelectCity,
  onSelectCoordinate,
}: TopBarProps) {
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [remoteState, setRemoteState] = useState<{
    query: string;
    results: ReferenceCity[];
    loading: boolean;
    failed: boolean;
  }>({ query: '', results: [], loading: false, failed: false });
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const trimmedQuery = query.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  const coordCandidate = useMemo(() => parseCoordinateQuery(query), [query]);

  const localMatches = useMemo(() => {
    if (!normalizedQuery) return REFERENCE_CITIES.slice(0, 8);
    return REFERENCE_CITIES.filter(
      (c) =>
        c.name.toLowerCase().includes(normalizedQuery) ||
        c.country.toLowerCase().includes(normalizedQuery) ||
        (c.note && c.note.toLowerCase().includes(normalizedQuery))
    ).slice(0, 8);
  }, [normalizedQuery]);

  // Live worldwide city/town geocoding via Open-Meteo (zero idle overhead; only fetches when typing 2+ chars)
  useEffect(() => {
    if (!isOpen || normalizedQuery.length < 2 || coordCandidate) {
      return;
    }

    if (GEOCODE_CACHE.has(normalizedQuery)) {
      return;
    }

    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setRemoteState({ query: normalizedQuery, results: [], loading: true, failed: false });

      const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
        trimmedQuery
      )}&count=8&language=en&format=json`;

      fetch(url, { signal: ctrl.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`Geocoding HTTP ${res.status}`);
          return res.json() as Promise<{ results?: OpenMeteoGeocodingItem[] }>;
        })
        .then((data) => {
          if (ctrl.signal.aborted) return;
          const mapped = (data.results ?? []).map(mapGeocodingResult);
          GEOCODE_CACHE.set(normalizedQuery, mapped);
          setRemoteState({ query: normalizedQuery, results: mapped, loading: false, failed: false });
        })
        .catch(() => {
          if (ctrl.signal.aborted) return;
          setRemoteState({ query: normalizedQuery, results: [], loading: false, failed: true });
        });
    }, 220);

    return () => {
      window.clearTimeout(timer);
      ctrl.abort();
    };
  }, [coordCandidate, isOpen, normalizedQuery, trimmedQuery]);

  const cachedRemote = normalizedQuery.length >= 2 ? GEOCODE_CACHE.get(normalizedQuery) : undefined;
  const isRemoteLoading =
    isOpen &&
    normalizedQuery.length >= 2 &&
    !coordCandidate &&
    cachedRemote === undefined &&
    (remoteState.query !== normalizedQuery || remoteState.loading);

  const matches = useMemo(() => {
    if (!normalizedQuery) return localMatches;
    if (cachedRemote) {
      return cachedRemote.length > 0 ? cachedRemote : localMatches;
    }
    if (remoteState.query === normalizedQuery && !remoteState.loading && !remoteState.failed) {
      return remoteState.results.length > 0 ? remoteState.results : localMatches;
    }
    return localMatches;
  }, [cachedRemote, localMatches, normalizedQuery, remoteState]);

  useEffect(() => {
    const handleOutside = (e: PointerEvent) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setIsMobileSearchOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, []);

  const closeSearch = () => {
    setIsOpen(false);
    setIsMobileSearchOpen(false);
    searchInputRef.current?.blur();
  };

  const openMobileSearch = () => {
    setIsMobileSearchOpen(true);
    setIsOpen(true);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (coordCandidate) {
      onSelectCoordinate(coordCandidate.lat, coordCandidate.lon);
      closeSearch();
      return;
    }
    if (matches.length > 0) {
      onSelectCity(matches[0]);
      setQuery(matches[0].name);
      closeSearch();
    }
  };

  return (
    <header
      className={`topbar ${isMobileSearchOpen ? 'is-mobile-search-open' : ''}`}
      role="banner"
    >
      <div className="topbar__brand">
        <div className="brand-emblem" aria-hidden="true">
          <ZonaeLogo size={38} />
        </div>
        <div className="brand-copy">
          <h1 className="brand-title">Zonae</h1>
        </div>
      </div>

      {/* Primary Classification Layer Switcher */}
      <nav className="layer-switcher" aria-label="Climate classification system">
        <button
          type="button"
          id="layer-btn-koppen"
          className={`layer-pill ${layerMode === 'koppen' ? 'is-active' : ''}`}
          onClick={() => onLayerModeChange('koppen')}
          aria-pressed={layerMode === 'koppen'}
        >
          <span className="layer-pill__label layer-pill__label--full">Köppen-Geiger</span>
          <span className="layer-pill__label layer-pill__label--short">Köppen</span>
          <span className="layer-pill__meta">31 zones</span>
        </button>
        <button
          type="button"
          id="layer-btn-usda"
          className={`layer-pill ${layerMode === 'usda' ? 'is-active' : ''}`}
          onClick={() => onLayerModeChange('usda')}
          aria-pressed={layerMode === 'usda'}
        >
          <span className="layer-pill__label layer-pill__label--full">USDA Hardiness</span>
          <span className="layer-pill__label layer-pill__label--short">USDA</span>
          <span className="layer-pill__meta">1a–13b</span>
        </button>
      </nav>

      {/* Search & Unit Controls */}
      <div className="topbar__actions">
        <button
          type="button"
          className="mobile-search-trigger"
          onClick={openMobileSearch}
          aria-label="Search city or coordinates"
          title="Search city or coordinates"
        >
          <Search size={16} />
        </button>

        <div ref={searchWrapRef} className="search-box">
          <form onSubmit={handleSubmit} className="search-form">
            <button
              type="button"
              className="mobile-search-back"
              onClick={closeSearch}
              aria-label="Close search"
            >
              <ArrowLeft size={16} />
            </button>
            {isRemoteLoading ? (
              <Loader2 size={15} className="search-icon loader-spin" aria-hidden="true" />
            ) : (
              <Search size={15} className="search-icon" aria-hidden="true" />
            )}
            <input
              ref={searchInputRef}
              id="location-search-input"
              type="text"
              className="search-input"
              placeholder="Any city or lat, lon…"
              value={query}
              onFocus={() => setIsOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') closeSearch();
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setIsOpen(true);
              }}
              aria-label="Search any city or coordinates"
              autoComplete="off"
            />
            {query && (
              <button
                type="button"
                className="search-clear-btn"
                onClick={() => {
                  setQuery('');
                  setIsOpen(false);
                }}
                aria-label="Clear search"
              >
                <X size={13} />
              </button>
            )}
          </form>

          {isOpen && (
            <div className="search-dropdown" role="listbox" aria-label="Location suggestions">
              {coordCandidate && (
                <button
                  type="button"
                  className="search-item search-item--coord"
                  onClick={() => {
                    onSelectCoordinate(coordCandidate.lat, coordCandidate.lon);
                    closeSearch();
                  }}
                >
                  <MapPin size={14} />
                  <span>
                    Jump to coordinates{' '}
                    <strong>
                      {coordCandidate.lat.toFixed(2)}, {coordCandidate.lon.toFixed(2)}
                    </strong>
                  </span>
                </button>
              )}

              {!query.trim() && (
                <div className="search-section-label">Notable Botanical Hubs</div>
              )}

              {matches.length > 0 ? (
                matches.map((city) => (
                  <button
                    key={`${city.name}-${city.country}-${city.lat.toFixed(3)}-${city.lon.toFixed(3)}`}
                    type="button"
                    className="search-item"
                    onClick={() => {
                      onSelectCity(city);
                      setQuery(city.name);
                      closeSearch();
                    }}
                  >
                    <div className="search-item__main">
                      <span className="search-item__city">{city.name}</span>
                      <span className="search-item__country">{city.country}</span>
                    </div>
                    {city.note && <span className="search-item__note">{city.note}</span>}
                  </button>
                ))
              ) : isRemoteLoading ? (
                <div className="search-empty">Searching world cities for “{trimmedQuery}”…</div>
              ) : !coordCandidate ? (
                <div className="search-empty">
                  No places match “{trimmedQuery}”. Try another spelling or coordinates like{' '}
                  <code>50.93, 6.95</code>.
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="unit-toggle" role="group" aria-label="Temperature unit">
          <button
            type="button"
            id="unit-btn-c"
            className={`unit-btn ${tempUnit === 'C' ? 'is-active' : ''}`}
            onClick={() => onTempUnitChange('C')}
            aria-pressed={tempUnit === 'C'}
          >
            °C
          </button>
          <button
            type="button"
            id="unit-btn-f"
            className={`unit-btn ${tempUnit === 'F' ? 'is-active' : ''}`}
            onClick={() => onTempUnitChange('F')}
            aria-pressed={tempUnit === 'F'}
          >
            °F
          </button>
        </div>
      </div>
    </header>
  );
}
