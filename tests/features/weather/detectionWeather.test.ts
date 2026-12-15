import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  detectionWeatherCsv,
  detectionWeatherSchema,
  findDetectionWeather,
  loadDetectionWeather,
  parseDetectionWeather,
  precipitation24h,
} from '../../../src/features/weather/detectionWeatherData';
import actualWeather from '../../../public/weather/detections.json';
import actualStudy from '../../../public/study/ms-2025.json';

// Deterministic test data only; these values are never published as observations.
const detectionFixture = {
  id: 'test-point',
  latitude: -20,
  longitude: -52,
  observed_at: '2025-08-02T12:47:00Z',
};
function weatherFixture() {
  return {
    schema_version: 'foresttwin.detection-weather.v1',
    data_origin: 'external',
    kind: 'model_estimate',
    model: 'gfs_global',
    generated_at: '2026-12-02T00:00:00Z',
    records: [
      {
        detection_id: 'test-point',
        latitude: -20,
        longitude: -52,
        observed_at: detectionFixture.observed_at,
        hour_at: '2025-08-02T12:00:00Z',
        status: 'available',
        source_url:
          'https://historical-forecast-api.open-meteo.com/v1/forecast?latitude=-20&longitude=-52&start_date=2025-08-01&end_date=2025-08-02&models=gfs_global&timezone=UTC&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm',
        sha256: 'a'.repeat(64),
        retrieved_at: '2026-12-01T23:00:00Z',
        grid_latitude: -20.01,
        grid_longitude: -52.02,
        error: null,
        series: Array.from({ length: 25 }, (_, index) => ({
          at: new Date(Date.UTC(2025, 7, 1, 12 + index)).toISOString(),
          temperature_c: 20 + index / 2,
          humidity_pct: 80 - index,
          wind_kmh: 12,
          wind_direction_deg: 90,
          precipitation_mm: index === 0 ? 100 : 0.5,
        })),
      },
    ],
  };
}

describe('detection weather evidence', () => {
  it('validates the collected export and associates every historical point without substitutes', () => {
    const snapshot = parseDetectionWeather(actualWeather);
    for (const detection of actualStudy.detections) {
      expect(findDetectionWeather(snapshot, detection)?.detection_id).toBe(
        detection.id,
      );
    }
  });

  it('associates exact point and orbital time, and excludes the first hour from accumulated rain', () => {
    const snapshot = parseDetectionWeather(weatherFixture());
    const record = findDetectionWeather(snapshot, detectionFixture)!;
    expect(record.hour_at).toBe('2025-08-02T12:00:00Z');
    expect(precipitation24h(record)).toBe(12);
    expect(
      findDetectionWeather(snapshot, { ...detectionFixture, latitude: -21 }),
    ).toBeNull();
    expect(
      findDetectionWeather(snapshot, {
        ...detectionFixture,
        observed_at: '2025-08-02T12:48:00Z',
      }),
    ).toBeNull();
    expect(
      findDetectionWeather(snapshot, { ...detectionFixture, id: 'another' }),
    ).toBeNull();
  });

  it('keeps incomplete accumulated precipitation unknown instead of inventing zero', () => {
    const fixture = weatherFixture();
    fixture.records[0].status = 'partial';
    fixture.records[0].series[2].precipitation_mm = null as unknown as number;
    const record = parseDetectionWeather(fixture).records[0];
    expect(precipitation24h(record)).toBeNull();
  });

  it.each([
    'schema',
    'units',
    'source',
    'hour',
    'duplicate',
    'future',
    'range',
    'incomplete',
  ])('rejects invalid %s evidence', (fault) => {
    const fixture = weatherFixture();
    if (fault === 'schema') fixture.schema_version = 'another';
    if (fault === 'units')
      fixture.records[0].source_url += '&temperature_unit=fahrenheit';
    if (fault === 'source')
      fixture.records[0].source_url =
        'https://untrusted.example.com/v1/forecast';
    if (fault === 'hour') fixture.records[0].hour_at = '2025-08-02T12:47:00Z';
    if (fault === 'duplicate') fixture.records.push(fixture.records[0]);
    if (fault === 'future')
      fixture.records[0].series[24].at = '2025-08-02T13:00:00Z';
    if (fault === 'range') fixture.records[0].series[0].humidity_pct = 101;
    if (fault === 'incomplete') fixture.records[0].series.pop();
    expect(() => parseDetectionWeather(fixture)).toThrow();
  });

  it('exports coordinates, passage, hourly validity and provenance with nulls left empty', () => {
    const record = parseDetectionWeather(weatherFixture()).records[0];
    const csv = detectionWeatherCsv(record);
    expect(csv).toContain(
      'detection_id,latitude,longitude,observed_at,hour_at',
    );
    expect(csv).toContain(
      'test-point,-20,-52,2025-08-02T12:47:00Z,2025-08-02T12:00:00Z',
    );
    expect(csv).toContain('model_estimate,gfs_global');
    expect(csv).toContain('https://historical-forecast-api.open-meteo.com');
    expect(csv).toContain('a'.repeat(64));
  });

  it.each([
    'malformed-url',
    'nan-coordinate',
    'query-date',
    'far-grid',
    'duplicate-hour',
    'naive-time',
    'invalid-hour',
    'empty-available',
    'null-partial',
  ])(
    'rejects tampered %s without throwing outside schema validation',
    (fault) => {
      const fixture = weatherFixture();
      const record = fixture.records[0];
      if (fault === 'malformed-url') record.source_url = 'not a URL';
      if (fault === 'nan-coordinate')
        record.source_url = record.source_url.replace(
          'latitude=-20',
          'latitude=abc',
        );
      if (fault === 'query-date')
        record.source_url = record.source_url.replace(
          'end_date=2025-08-02',
          'end_date=2025-08-03',
        );
      if (fault === 'far-grid') record.grid_latitude = -10;
      if (fault === 'duplicate-hour') record.series[1].at = record.series[0].at;
      if (fault === 'naive-time') record.observed_at = '2025-08-02T12:47:00';
      if (fault === 'invalid-hour') record.hour_at = 'invalid';
      if (fault === 'empty-available') record.series = [];
      if (fault === 'null-partial') {
        record.status = 'partial';
        record.series = [];
      }
      expect(detectionWeatherSchema.safeParse(fixture).success).toBe(false);
    },
  );

  it('preserves unavailable evidence and cannot turn its absent measurements into zero', () => {
    const fixture = weatherFixture();
    fixture.records[0] = {
      ...fixture.records[0],
      status: 'unavailable',
      series: [],
      error: 'Provider returned no data' as unknown as null,
    };
    const record = parseDetectionWeather(fixture).records[0];
    expect(precipitation24h(record)).toBeNull();
    expect(detectionWeatherCsv(record)).toContain('Provider returned no data');
  });
});


describe('loadDetectionWeather', () => {
  afterEach(() => vi.unstubAllGlobals());
  const historical = weatherFixture();
  const liveRecord = { ...historical.records[0], detection_id: 'live-point' };
  function serve(runtime: Response) {
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/weather/detections.json' ? Response.json(historical) : runtime);
  }

  it('adds live contexts from the runtime file to the versioned historical ones', async () => {
    serve(Response.json({ ...historical, generated_at: '2026-12-03T00:00:00Z', records: [liveRecord, historical.records[0]] }));
    const snapshot = await loadDetectionWeather();
    expect(snapshot.records.map((record) => record.detection_id)).toEqual(['test-point', 'live-point']);
    expect(snapshot.generated_at).toBe('2026-12-03T00:00:00Z');
  });

  it('keeps historical contexts when the runtime file was never published', async () => {
    serve(new Response('', { status: 404 }));
    expect((await loadDetectionWeather()).records.map((record) => record.detection_id)).toEqual(['test-point']);
  });

  it('fails explicitly when a published runtime file is invalid', async () => {
    serve(Response.json({ invalid: true }));
    await expect(loadDetectionWeather()).rejects.toThrow();
  });
});
