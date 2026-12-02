import { expect, it } from 'vitest';
import { forecastSchema } from '../../../src/features/live/ForecastPanel';

const asOf = new Date(Date.now() - 1000).toISOString();
const row = {
  id: 'test',
  municipality_code: '5008305',
  municipality_name: 'Três Lagoas',
  as_of: asOf,
  horizon_end: new Date(Date.parse(asOf) + 72 * 3600_000).toISOString(),
  status: 'issued',
  probability: 0.1,
  baseline_probability: 0.05,
  reason_codes: [],
  features: { temperature_c: 27 },
  inputs: {
    weather: { valid_at: asOf, available_at: asOf },
    inpe: {
      window_start: asOf,
      window_end: asOf,
      count: 0,
      expected_batches: 1,
      covered_batches: 1,
    },
  },
  quality: { status: 'experimental', field_validated: false },
};
const snapshot = {
  schema_version: '1.0',
  kind: 'prospective_orbital_forecast',
  data_origin: 'external',
  as_of: asOf,
  generated_at: asOf,
  horizon_hours: 72,
  model: {
    version: 'test',
    sha256: 'a'.repeat(64),
    reference_satellite: 'AQUA_M-T',
  },
  forecasts: [row],
  reliability: {
    status: 'pending',
    issued_count: 1,
    mature_count: 0,
    scored_count: 0,
    pending_count: 1,
    unscorable_count: 0,
    positive_count: 0,
    model: { brier: null, average_precision: null },
    baseline: { brier: null, average_precision: null },
    reason_codes: [],
  },
};

it('accepts pending reliability and a scored prediction, preserving undefined metrics', () => {
  const parsed = forecastSchema.parse(snapshot);
  expect(parsed.reliability.model.brier).toBeNull();
  expect(parsed.forecasts[0].probability).toBe(0.1);
});
it('rejects inputs acquired after issuance and wrong horizons', () => {
  const future = new Date(Date.parse(asOf) + 3600_000).toISOString();
  expect(
    forecastSchema.safeParse({
      ...snapshot,
      forecasts: [
        {
          ...row,
          inputs: {
            ...row.inputs,
            weather: { valid_at: asOf, available_at: future },
          },
        },
      ],
    }).success,
  ).toBe(false);
  expect(
    forecastSchema.safeParse({
      ...snapshot,
      forecasts: [{ ...row, horizon_end: future }],
    }).success,
  ).toBe(false);
});
it('keeps insufficient input as abstention instead of zero probability', () => {
  const abstained = {
    ...row,
    status: 'abstained',
    probability: null,
    baseline_probability: null,
    features: null,
    inputs: { weather: null, inpe: null },
  };
  expect(
    forecastSchema.safeParse({ ...snapshot, forecasts: [abstained] }).success,
  ).toBe(true);
  expect(
    forecastSchema.safeParse({
      ...snapshot,
      forecasts: [{ ...abstained, probability: 0 }],
    }).success,
  ).toBe(false);
});
