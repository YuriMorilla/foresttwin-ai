export type Area = 'map' | 'forecast' | 'decision' | 'report';
export type YearPeriod = '2021' | '2022' | '2023' | '2024' | '2025' | '2026';
export type Period = '24h' | '7d' | '30d' | YearPeriod;
export const PERIODS: { id: Period; label: string; hours: 24 | 168 | 720 | null }[] = [
  { id: '24h', label: '24 h', hours: 24 },
  { id: '7d', label: '7 dias', hours: 168 },
  { id: '30d', label: '30 dias', hours: 720 },
  { id: '2026', label: '2026 (até hoje)', hours: null },
  { id: '2025', label: '2025', hours: null },
  { id: '2024', label: '2024', hours: null },
  { id: '2023', label: '2023', hours: null },
  { id: '2022', label: '2022', hours: null },
  { id: '2021', label: '2021', hours: null },
];
export const isYear = (period: Period): period is YearPeriod => /^\d{4}$/.test(period);
export type Route = { area: Area; period?: Period };
export type ParsedRoute = { area: Area; period: Period; legacy: boolean };

// Views before ADR0010: Histórico (study), Monitor (live), Laboratório (twin),
// and the retired FireOps workspace (operations).
const LEGACY: Record<string, { area: Area; period: Period }> = {
  study: { area: 'map', period: '2025' },
  live: { area: 'map', period: '7d' },
  operations: { area: 'map', period: '7d' },
  twin: { area: 'decision', period: '2025' },
};

const isPeriod = (value: string | null): value is Period => PERIODS.some((p) => p.id === value);

export function parseRoute(search: string): ParsedRoute {
  const params = new URLSearchParams(search);
  const view = params.get('view');
  const period = params.get('period');
  if (view && view in LEGACY) return { ...LEGACY[view], legacy: true };
  const area: Area = view === 'forecast' || view === 'decision' || view === 'report' ? view : 'map';
  return { area, period: isPeriod(period) ? period : '2025', legacy: false };
}

/** Canonical query string for a route; the historical example only lives on the 2025 map. */
export function routeSearch(current: string, route: Route): string {
  const params = new URLSearchParams(current);
  const next = new URLSearchParams();
  next.set('view', route.area);
  if (route.area === 'report') {
    for (const key of ['area', 'from', 'to']) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
  }
  if (route.area === 'map') next.set('period', route.period ?? '2025');
  if (route.area === 'map' && (route.period ?? '2025') === '2025') {
    for (const key of ['detection', 'example']) {
      const value = params.get(key);
      if (value) next.set(key, value);
    }
  }
  return `?${next.toString()}`;
}
