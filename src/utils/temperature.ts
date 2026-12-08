import type { TemperatureUnit } from '../types/climate';

export function cToF(celsius: number): number {
  return (celsius * 9) / 5 + 32;
}

export function formatTemp(celsius: number, unit: TemperatureUnit, decimals = 1): string {
  const val = unit === 'C' ? celsius : cToF(celsius);
  return `${val.toFixed(decimals)}°${unit}`;
}

export function formatTempRange(
  minC: number,
  maxC: number,
  minF: number,
  maxF: number,
  unit: TemperatureUnit
): string {
  if (unit === 'F') {
    if (minF <= -60) return `< ${maxF}°F`;
    if (maxF >= 70) return `> ${minF}°F`;
    return `${minF}° to ${maxF}°F`;
  }
  if (minF <= -60) return `< ${maxC.toFixed(1)}°C`;
  if (maxF >= 70) return `> ${minC.toFixed(1)}°C`;
  return `${minC.toFixed(1)}° to ${maxC.toFixed(1)}°C`;
}

export function formatCoords(lat: number, lon: number): string {
  const latDir = lat >= 0 ? 'N' : 'S';
  const lonDir = lon >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(2)}°${latDir}, ${Math.abs(lon).toFixed(2)}°${lonDir}`;
}
