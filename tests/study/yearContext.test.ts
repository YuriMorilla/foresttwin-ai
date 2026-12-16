import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { loadYearContext, parseYearContext, toWeatherRecord, YearContextMissing } from '../../src/study/yearContext';

const hour = 3_600_000;
const passage = '2024-08-10T03:59:00Z';
const hourAt = '2024-08-10T03:00:00Z';
const sliceSha = 'a'.repeat(64);

function url(model: 'era5' | 'gfs_global', overrides: Record<string, string> = {}) {
  const [host, path] = model === 'era5' ? ['archive-api.open-meteo.com', '/v1/archive'] : ['api.open-meteo.com', '/v1/forecast'];
  const params = new URLSearchParams({
    latitude: '-20.75', longitude: '-51.7', start_date: '2024-08-09', end_date: '2024-08-10',
    hourly: 'temperature_2m', models: model, timezone: 'UTC', temperature_unit: 'celsius',
    wind_speed_unit: 'kmh', precipitation_unit: 'mm', ...overrides,
  });
  return `https://${host}${path}?${params}`;
}

function series(value: number | null = 30) {
  const end = Date.parse(hourAt);
  return Array.from({ length: 25 }, (_, i) => ({
    at: new Date(end - (24 - i) * hour).toISOString().replace('.000Z', 'Z'),
    temperature_c: value, humidity_pct: value === null ? null : 30, wind_kmh: value === null ? null : 10,
    wind_direction_deg: value === null ? null : 90, precipitation_mm: value === null ? null : 0.2,
  }));
}

function doc(weather: Record<string, unknown> = {}) {
  return {
    schema_version: 'foresttwin.year-context.v1', year: 2024, data_origin: 'external', kind: 'model_estimate',
    model_input: false, comparable_across_years: false, generated_at: '2026-12-16T12:00:00Z', slice_sha256: sliceSha,
    caveat: 'Estimativa de modelo.',
    silviculture: { status: 'available', mask_year: 2023, collection: 11, class_code: 9, render_zoom: 11, error: null,
      source_url: 'https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map?year=2023', geometry_sha256: 'b'.repeat(64),
      tiles_sha256: 'c'.repeat(64), sample_resolution_m_approx: 71.6 },
    records: [{
      detection_id: 'a-2024', latitude: -20.75, longitude: -51.7, observed_at: passage, hour_at: hourAt,
      weather: { status: 'available', model: 'era5', source_url: url('era5'), sha256: 'd'.repeat(64),
        retrieved_at: '2026-12-16T11:00:00Z', grid_latitude: -20.75, grid_longitude: -51.75, error: null, series: series(), ...weather },
      silviculture: { distance_m: 812.4, inside_sampled_mask: false, reason: null },
    }],
    sha256: 'e'.repeat(64),
  };
}

describe('year context', () => {
  it('accepts ERA5 and GFS records with their own sources', () => {
    expect(parseYearContext(doc()).records[0].weather.model).toBe('era5');
    expect(parseYearContext(doc({ model: 'gfs_global', source_url: url('gfs_global') })).records).toHaveLength(1);
  });

  it('rejects a source that does not match the declared model', () => {
    expect(() => parseYearContext(doc({ model: 'era5', source_url: url('gfs_global') }))).toThrow();
  });

  it('rejects a query window that is not the 24 hours up to the UTC passage hour', () => {
    expect(() => parseYearContext(doc({ source_url: url('era5', { end_date: '2024-08-11' }) }))).toThrow();
  });

  it('keeps missing values as unavailable, never as numbers', () => {
    const missing = doc({ status: 'unavailable', series: [], sha256: null, grid_latitude: null, grid_longitude: null, error: 'HTTP 503' });
    expect(parseYearContext(missing).records[0].weather.series).toEqual([]);
    expect(() => parseYearContext(doc({ status: 'unavailable', error: 'HTTP 503' }))).toThrow();
    expect(() => parseYearContext(doc({ status: 'available', series: series(null) }))).toThrow();
  });

  it('turns a record into the weather panel record without losing nulls', () => {
    const parsed = parseYearContext(doc({ status: 'partial', series: [...series().slice(0, 24), { ...series()[24], precipitation_mm: null }] }));
    const record = toWeatherRecord(parsed.records[0]);
    expect(record.detection_id).toBe('a-2024');
    expect(record.series[24].precipitation_mm).toBeNull();
  });

  function server(files: Record<string, string>): typeof fetch {
    return (async (input: RequestInfo | URL) => {
      const body = files[String(input)];
      return body === undefined ? new Response('', { status: 404 }) : new Response(body, { headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;
  }

  it('checks the file hash and the detections it was built from', async () => {
    const body = JSON.stringify(doc());
    const sha = createHash('sha256').update(body).digest('hex');
    const manifest = (hash: string) => JSON.stringify({ schema_version: 'foresttwin.year-context-manifest.v1',
      years: { 2024: { url: '/study/years/weather-2024.json', sha256: hash, slice_sha256: sliceSha, generated_at: '2026-12-16T12:00:00Z' } } });
    const files = { '/study/years/weather-manifest.json': manifest(sha), '/study/years/weather-2024.json': body };
    await expect(loadYearContext(2024, sliceSha, server(files))).resolves.toMatchObject({ year: 2024 });
    await expect(loadYearContext(2024, 'f'.repeat(64), server(files))).rejects.toThrow(/outro recorte/);
    await expect(loadYearContext(2024, sliceSha, server({ ...files, '/study/years/weather-manifest.json': manifest('0'.repeat(64)) }))).rejects.toThrow(/divergente/);
  });

  it('reports a current year that was never collected as missing', async () => {
    await expect(loadYearContext(2026, sliceSha, server({}))).rejects.toBeInstanceOf(YearContextMissing);
  });
});
