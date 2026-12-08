import type { PlantProfile } from '../types/plant';

const STORAGE_KEY = 'zonae:saved-plants:v1';

/**
 * Loads the user's saved PlantProfile collection from localStorage safely.
 */
export function loadSavedPlants(): PlantProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is PlantProfile =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as PlantProfile).id === 'string' &&
        typeof (item as PlantProfile).commonName === 'string' &&
        typeof (item as PlantProfile).scientificName === 'string'
    );
  } catch {
    return [];
  }
}

/**
 * Persists the user's saved PlantProfile collection to localStorage.
 */
export function persistSavedPlants(plants: PlantProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    const compact = plants.map((p) => ({
      ...p,
      wildObservations: p.wildObservations?.slice(0, 250),
    }));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota or private-browsing write errors
  }
}
