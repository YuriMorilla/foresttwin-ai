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

it('opens the printable report with its area and period', () => {
  expect(parseRoute('?view=report&area=all&from=2025-08-01&to=2025-08-31')).toMatchObject({ area: 'report', legacy: false });
  expect(routeSearch('?view=report&area=5008305&from=2025-08-01&to=2025-08-31&x=1', { area: 'report' }))
    .toBe('?view=report&area=5008305&from=2025-08-01&to=2025-08-31');
});

it('reads every published year, with 2026 as the year so far', () => {
  for (const year of ['2021', '2022', '2023', '2024', '2025', '2026'] as const) {
    expect(parseRoute(`?view=map&period=${year}`)).toEqual({ area: 'map', period: year, legacy: false });
  }
  expect(parseRoute('?view=map&period=2020')).toMatchObject({ period: '2025' });
  expect(routeSearch('?detection=abc&example=historical', { area: 'map', period: '2024' })).toBe('?view=map&period=2024');
});
