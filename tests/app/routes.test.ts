import { expect, it } from 'vitest';
import { parseRoute, routeSearch } from '../../src/app/routes';

it('opens the map with the 2025 period by default', () => {
  expect(parseRoute('')).toEqual({ area: 'map', period: '2025', legacy: false });
});

it('reads the three areas and the map period', () => {
  expect(parseRoute('?view=map&period=30d')).toEqual({ area: 'map', period: '30d', legacy: false });
  expect(parseRoute('?view=forecast')).toMatchObject({ area: 'forecast', legacy: false });
  expect(parseRoute('?view=decision')).toMatchObject({ area: 'decision', legacy: false });
  expect(parseRoute('?view=map&period=nonsense')).toMatchObject({ area: 'map', period: '2025' });
});

it('redirects the old views to the new areas', () => {
  expect(parseRoute('?view=study')).toEqual({ area: 'map', period: '2025', legacy: true });
  expect(parseRoute('?view=live')).toEqual({ area: 'map', period: '7d', legacy: true });
  expect(parseRoute('?view=twin')).toMatchObject({ area: 'decision', legacy: true });
  expect(parseRoute('?view=operations')).toEqual({ area: 'map', period: '7d', legacy: true });
});

it('writes the canonical search, keeping the historical example parameters', () => {
  expect(routeSearch('?view=study&detection=abc&example=historical', { area: 'map', period: '2025' }))
    .toBe('?view=map&period=2025&detection=abc&example=historical');
  expect(routeSearch('?view=live&detection=abc', { area: 'map', period: '7d' })).toBe('?view=map&period=7d');
  expect(routeSearch('?view=map&period=7d', { area: 'forecast' })).toBe('?view=forecast');
});
