/**
 * Parses a raw coordinate query string such as "50.93, 6.95" or "-33.92 18.42"
 * into validated latitude/longitude bounds.
 */
export function parseCoordinateQuery(raw: string): { lat: number; lon: number } | null {
  const cleaned = raw.trim();
  const match = cleaned.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (Number.isNaN(lat) || Number.isNaN(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat, lon };
}
