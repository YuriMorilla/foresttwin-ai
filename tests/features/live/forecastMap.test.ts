import { expect, it } from 'vitest';
import { forecastChoropleth, RISK_BINS } from '../../../src/features/forecast/forecastMap';

const row = (code: string, probability: number | null, status: 'issued' | 'abstained' = 'issued') => ({
  municipality_code: code, probability, status,
});

it('bins probabilities into five labelled levels', () => {
  const map = forecastChoropleth([row('a', 0.01), row('b', 0.07), row('c', 0.15), row('d', 0.3), row('e', 0.6)]);
  expect(map.levels).toEqual({ a: 1, b: 2, c: 3, d: 4, e: 5 });
  expect(map.legend).toHaveLength(RISK_BINS.length);
  expect(map.legend[0]).toMatch(/menos de 5%/);
});

it('leaves abstentions and missing probabilities without a level', () => {
  const map = forecastChoropleth([row('a', null), row('b', 0.2, 'abstained')]);
  expect(map.levels).toEqual({});
});
