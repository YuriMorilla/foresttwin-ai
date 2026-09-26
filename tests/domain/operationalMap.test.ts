import { describe, expect, it } from 'vitest';
import { parseOperationalMap } from '../../src/domain/operationalMap';

const asOf = '2026-09-26T12:00:00Z';
const temporalCollections = ['detections', 'sensors', 'dangers', 'history'] as const;

function validMap() {
  return {
    schema_version: '1.0',
    data_origin: 'simulated',
    as_of: asOf,
    farm: { id: 'demo-farm-01', name: 'Fazenda fictícia', center: { longitude: -47.1, latitude: -22.1 }, data_origin: 'simulated' },
    plots: [{
      id: 'plot-01', farm_id: 'demo-farm-01', name: 'Talhão 01', data_origin: 'simulated',
      geometry: { type: 'Polygon', coordinates: [[[-47.11, -22.11], [-47.10, -22.11], [-47.10, -22.10], [-47.11, -22.11]]], srid: 4326, version: 'v1', valid_from: '2026-01-01T00:00:00Z', valid_to: null, area_m2: 500000 },
      quality: { status: 'good', source: 'fictional-demo' },
    }],
    detections: [{
      id: 'detection-01', kind: 'orbital_unconfirmed', location: { longitude: -47.10, latitude: -22.10 },
      observed_at: '2026-09-26T10:00:00Z', available_at: '2026-09-26T10:15:00Z', ingested_at: '2026-09-26T10:20:00Z',
      source: 'fictional-orbital-demo', data_origin: 'simulated', quality: { status: 'good', source: 'fictional-demo' },
    }],
    dangers: [{
      plot_id: 'plot-01', level: 'moderate', observed_at: '2026-09-26T09:00:00Z', available_at: '2026-09-26T09:30:00Z', ingested_at: '2026-09-26T09:35:00Z',
      model_version: 'demo-rule-v1', data_origin: 'simulated', quality: { status: 'good', source: 'fictional-demo' },
    }],
    priorities: [{ plot_id: 'plot-01', level: 'moderate', policy_version: 'demo-policy-v1', reason_codes: [{ code: 'DRY_CONDITIONS', text: 'Condições secas demonstrativas' }], nearest_detection: { detection_id: 'detection-01', distance_m: 350, method: 'projected_utm', unit: 'm' }, data_origin: 'simulated', quality: { status: 'good', source: 'fictional-demo' } }],
    sensors: [{
      id: 'sensor-01', kind: 'weather_station', location: { longitude: -47.1, latitude: -22.1 }, temperature_c: 30, relative_humidity_pct: 28,
      observed_at: '2026-09-26T09:00:00Z', available_at: '2026-09-26T09:02:00Z', ingested_at: '2026-09-26T09:03:00Z',
      data_origin: 'simulated', quality: { status: 'good', source: 'fictional-demo' },
    }],
    history: [{ id: 'history-01', plot_id: 'plot-01', kind: 'demonstration_note', text: 'Anotação fictícia.', observed_at: '2026-09-26T08:00:00Z', available_at: '2026-09-26T08:00:00Z', ingested_at: '2026-09-26T08:01:00Z', data_origin: 'simulated' }],
  };
}

describe('operational map contract', () => {
  it('parses a valid versioned operational map', () => {
    const result = parseOperationalMap(validMap());
    expect(result.schema_version).toBe('1.0');
    expect(result.detections[0].kind).toBe('orbital_unconfirmed');
  });

  it.each(temporalCollections)('rejects %s available after as_of', (collection) => {
    const input = validMap();
    input[collection][0].available_at = '2026-09-26T12:01:00Z';
    expect(() => parseOperationalMap(input)).toThrow();
  });

  it.each(temporalCollections)('rejects %s observed after available', (collection) => {
    const input = validMap();
    input[collection][0].observed_at = '2026-09-26T11:00:00Z';
    input[collection][0].available_at = '2026-09-26T10:00:00Z';
    expect(() => parseOperationalMap(input)).toThrow();
  });

  it('rejects missing data_origin in a nested record', () => {
    const input = validMap();
    Reflect.deleteProperty(input.detections[0], 'data_origin');
    expect(() => parseOperationalMap(input)).toThrow();
  });

  it('rejects invalid coordinates', () => {
    const input = validMap();
    input.plots[0].geometry.coordinates[0][0][0] = -181;
    expect(() => parseOperationalMap(input)).toThrow();
  });

  it('rejects a negative metric distance', () => {
    const input = validMap();
    input.priorities[0].nearest_detection.distance_m = -1;
    expect(() => parseOperationalMap(input)).toThrow();
  });
});
