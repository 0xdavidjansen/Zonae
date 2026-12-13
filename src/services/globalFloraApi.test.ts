import { describe, expect, it } from 'vitest';
import {
  parseGbifOccurrenceDetail,
  selectStratifiedSupplementCountries,
} from './globalFloraApi';
import type { CountrySightingCluster } from '../types/plant';

describe('selectStratifiedSupplementCountries', () => {
  const clusters: CountrySightingCluster[] = [
    { countryCode: 'NL', countryName: 'Netherlands', count: 18400, lat: 52.3, lon: 5.6 },
    { countryCode: 'DE', countryName: 'Germany', count: 42000, lat: 51.0, lon: 10.4 },
    { countryCode: 'BE', countryName: 'Belgium', count: 5200, lat: 50.6, lon: 4.6 },
    { countryCode: 'SE', countryName: 'Sweden', count: 9100, lat: 62.4, lon: 16.2 },
    { countryCode: 'UA', countryName: 'Ukraine', count: 480, lat: 49.2, lon: 31.3 },
    { countryCode: 'AT', countryName: 'Austria', count: 3800, lat: 47.6, lon: 14.1 },
    { countryCode: 'GE', countryName: 'Georgia', count: 35, lat: 42.3, lon: 43.4 },
    { countryCode: 'IS', countryName: 'Iceland', count: 1, lat: 64.9, lon: -19.0 },
  ];

  it('skips countries already well represented in the initial sample and counts < 3', () => {
    const sampled = new Map<string, number>([
      ['NL', 95],
      ['DE', 18],
      ['BE', 7],
    ]);

    const picked = selectStratifiedSupplementCountries(clusters, sampled, 6);
    const codes = picked.map((c) => c.countryCode);

    expect(codes).not.toContain('NL');
    expect(codes).not.toContain('DE');
    expect(codes).not.toContain('BE');
    expect(codes).not.toContain('IS'); // count < 3
    expect(codes).toEqual(expect.arrayContaining(['SE', 'UA', 'AT', 'GE']));
  });

  it('prioritizes geographically spread countries before adjacent hubs when capped', () => {
    const sampled = new Map<string, number>([['NL', 100]]);
    const picked = selectStratifiedSupplementCountries(clusters, sampled, 3);
    const codes = picked.map((c) => c.countryCode);

    // Adjacent BE & DE sit within ~350km of already-sampled NL, so distant regions (SE, UA, AT/GE) come first
    expect(codes).toHaveLength(3);
    expect(codes).not.toContain('BE');
    expect(codes).toContain('SE');
    expect(codes).toContain('UA');
  });
});

describe('parseGbifOccurrenceDetail', () => {
  it('extracts full GBIF metadata, StillImage photo, and valid reference URL', () => {
    const detail = parseGbifOccurrenceDetail(
      {
        key: 4891234567,
        decimalLatitude: 52.0907,
        decimalLongitude: 5.1214,
        eventDate: '2025-04-12T10:15:00',
        year: 2025,
        month: 4,
        basisOfRecord: 'HUMAN_OBSERVATION',
        country: 'Netherlands',
        stateProvince: 'Utrecht',
        verbatimLocality: 'Amelisweerd woodland',
        elevation: 4.5,
        recordedBy: 'A. Botanist',
        datasetName: 'Observation.org, Nature data from then and now',
        institutionCode: 'Observation.org',
        establishmentMeans: 'INTRODUCED',
        degreeOfEstablishment: 'ESTABLISHED',
        coordinateUncertaintyInMeters: 15,
        references: 'https://observation.org/observation/123456/',
        media: [
          { type: 'Sound', identifier: 'https://example.org/audio.mp3' },
          { type: 'StillImage', identifier: 'https://example.org/corydalis.jpg' },
        ],
      },
      4891234567
    );

    expect(detail).toEqual({
      gbifKey: 4891234567,
      lat: 52.0907,
      lon: 5.1214,
      eventDate: '2025-04-12T10:15:00',
      year: 2025,
      month: 4,
      basisOfRecord: 'HUMAN_OBSERVATION',
      country: 'Netherlands',
      stateProvince: 'Utrecht',
      locality: 'Amelisweerd woodland',
      elevation: 4.5,
      recordedBy: 'A. Botanist',
      datasetName: 'Observation.org, Nature data from then and now',
      institutionCode: 'Observation.org',
      establishmentMeans: 'INTRODUCED',
      degreeOfEstablishment: 'ESTABLISHED',
      coordinateUncertaintyInMeters: 15,
      photoUrl: 'https://example.org/corydalis.jpg',
      referenceUrl: 'https://observation.org/observation/123456/',
      gbifUrl: 'https://www.gbif.org/occurrence/4891234567',
    });
  });

  it('ignores non-http reference URLs and returns null when coordinates are missing', () => {
    const withoutRef = parseGbifOccurrenceDetail(
      {
        decimalLatitude: 48.13,
        decimalLongitude: 11.58,
        references: 'urn:catalog:museum:123',
      },
      999
    );
    expect(withoutRef?.gbifKey).toBe(999);
    expect(withoutRef?.referenceUrl).toBeUndefined();
    expect(withoutRef?.gbifUrl).toBe('https://www.gbif.org/occurrence/999');

    const missingCoords = parseGbifOccurrenceDetail({ key: 999 }, 999);
    expect(missingCoords).toBeNull();
  });
});
