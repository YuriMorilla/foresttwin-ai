import { expect, it } from 'vitest';
import actual from '../../fixtures/runtime/weather.json';
import {
  modelIsCurrent,
  weatherSchema,
  hasMeasurement,
} from '../../../src/features/live/weatherState';

it('validates real model estimates separately from unavailable stations', () => {
  const value = weatherSchema.parse(actual);
  expect(value.model_locations).toHaveLength(5);
  expect(value.model_locations[0].kind).toBe('model_estimate');
  const row = value.model_locations[0];
  expect(modelIsCurrent(row, Date.parse(row.retrieved_at!))).toBe(true);
  expect(modelIsCurrent(row, Date.parse(row.retrieved_at!) + 21 * 60000)).toBe(
    false,
  );
  expect(
    modelIsCurrent({ ...row, status: 'stale' }, Date.parse(row.retrieved_at!)),
  ).toBe(false);
});

it('rejects future obtainment, incomplete values and duplicate municipalities', () => {
  const row = actual.model_locations[0];
  expect(
    weatherSchema.safeParse({
      ...actual,
      model_locations: [{ ...row, retrieved_at: '2099-01-01T00:00:00Z' }],
    }).success,
  ).toBe(false);
  expect(
    weatherSchema.safeParse({
      ...actual,
      model_locations: [{ ...row, temperature_c: null }],
    }).success,
  ).toBe(false);
  expect(
    weatherSchema.safeParse({ ...actual, model_locations: [row, row] }).success,
  ).toBe(false);
});
it('does not report empty station rows as measurements, while zero rain is valid', () => {
  const missing = {
    observed_at: actual.checked_at,
    temperature_c: null,
    humidity_pct: null,
    rain_mm: null,
    wind_ms: null,
  };
  expect(hasMeasurement(missing)).toBe(false);
  expect(hasMeasurement({ ...missing, rain_mm: 0 })).toBe(true);
});
