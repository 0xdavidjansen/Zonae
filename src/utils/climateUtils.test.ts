import { describe, expect, it } from 'vitest';
import { parseCoordinateQuery } from './coordinates';
import { cToF, formatCoords, formatTemp, formatTempRange } from './temperature';

describe('parseCoordinateQuery', () => {
  it('parses comma-, space-, and semicolon-separated coordinates', () => {
    expect(parseCoordinateQuery('50.93, 6.95')).toEqual({ lat: 50.93, lon: 6.95 });
    expect(parseCoordinateQuery('  -33.9249 18.4241  ')).toEqual({ lat: -33.9249, lon: 18.4241 });
    expect(parseCoordinateQuery('35.68;139.69')).toEqual({ lat: 35.68, lon: 139.69 });
    expect(parseCoordinateQuery('-90, -180')).toEqual({ lat: -90, lon: -180 });
    expect(parseCoordinateQuery('90, 180')).toEqual({ lat: 90, lon: 180 });
  });

  it('rejects out-of-range or non-coordinate strings', () => {
    expect(parseCoordinateQuery('90.1, 10')).toBeNull();
    expect(parseCoordinateQuery('-91, 10')).toBeNull();
    expect(parseCoordinateQuery('10, 180.5')).toBeNull();
    expect(parseCoordinateQuery('10, -181')).toBeNull();
    expect(parseCoordinateQuery('Cape Town')).toBeNull();
    expect(parseCoordinateQuery('50.93')).toBeNull();
    expect(parseCoordinateQuery('')).toBeNull();
  });
});

describe('temperature & coordinate formatting', () => {
  it('converts Celsius to Fahrenheit accurately', () => {
    expect(cToF(0)).toBe(32);
    expect(cToF(100)).toBe(212);
    expect(cToF(-40)).toBe(-40);
  });

  it('formats single temperatures in °C and °F', () => {
    expect(formatTemp(20, 'C', 1)).toBe('20.0°C');
    expect(formatTemp(20, 'F', 0)).toBe('68°F');
  });

  it('formats standard and open-ended USDA temperature ranges', () => {
    expect(formatTempRange(-12.2, -9.4, 10, 15, 'C')).toBe('-12.2° to -9.4°C');
    expect(formatTempRange(-12.2, -9.4, 10, 15, 'F')).toBe('10° to 15°F');
    expect(formatTempRange(-60, -51.1, -60, -55, 'F')).toBe('< -55°F');
    expect(formatTempRange(-60, -51.1, -60, -55, 'C')).toBe('< -51.1°C');
    expect(formatTempRange(18.3, 25, 65, 70, 'F')).toBe('> 65°F');
    expect(formatTempRange(18.3, 25, 65, 70, 'C')).toBe('> 18.3°C');
  });

  it('formats latitude/longitude hemispheres cleanly', () => {
    expect(formatCoords(51.5, -0.12)).toBe('51.50°N, 0.12°W');
    expect(formatCoords(-33.92, 18.42)).toBe('33.92°S, 18.42°E');
  });
});
