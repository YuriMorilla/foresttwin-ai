import type { CellGrid } from '../decision/cellRisk';
import type { Occurrence } from '../decision/occurrences';
import type { Replay } from '../decision/replay';
import { MUNICIPALITY_NAMES } from '../decision/useJson';

/** Report by area (one municipality or the whole region) and period, printed to PDF by the browser. */
export type ReportParams = { area: string; from: string; to: string };
export const DEFAULT_REPORT: ReportParams = { area: 'all', from: '2025-08-01', to: '2025-08-31' };
const MAX_DAYS = 366;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function readReportParams(search: string): ReportParams {
  const params = new URLSearchParams(search);
  const area = params.get('area') ?? DEFAULT_REPORT.area;
  const from = params.get('from') ?? '';
  const to = params.get('to') ?? '';
  const validArea = area === 'all' || area in MUNICIPALITY_NAMES;
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  const validPeriod = ISO_DATE.test(from) && ISO_DATE.test(to) && span >= 0 && span < MAX_DAYS;
  return {
    area: validArea ? area : DEFAULT_REPORT.area,
    from: validPeriod ? from : DEFAULT_REPORT.from,
    to: validPeriod ? to : DEFAULT_REPORT.to,
  };
}

export function reportSearch(params: ReportParams): string {
  return `?view=report&area=${encodeURIComponent(params.area)}&from=${params.from}&to=${params.to}`;
}

/** Local calendar day (Campo Grande, UTC−4 without daylight saving) of a UTC instant. */
export function localDay(iso: string): string {
  return new Date(Date.parse(iso) - 4 * 3600_000).toISOString().slice(0, 10);
}

const normal = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').trim().toLowerCase();

export type ReportDetection = { id: string; municipality_code: string; latitude: number; longitude: number; observed_at: string };
export type OrbitalCoverage = { label: string; from: string; to: string };

export type ReportInput = {
  params: ReportParams;
  detections: ReportDetection[];
  coverage: OrbitalCoverage[];
  grid: CellGrid | null;
  replay: Replay | null;
  occurrences: Occurrence[];
};

export function buildReport({ params, detections, coverage, grid, replay, occurrences }: ReportInput) {
  const inPeriod = (date: string) => date >= params.from && date <= params.to;
  const inArea = (code: string) => params.area === 'all' || code === params.area;
  const areaName = params.area === 'all' ? 'Região do estudo (5 municípios)' : MUNICIPALITY_NAMES[params.area];
  const orbitalSources = coverage.filter((c) => c.from <= params.from && c.to >= params.to);

  const seen = new Set<string>();
  const inReport = detections
    .filter((d) => inArea(d.municipality_code) && inPeriod(localDay(d.observed_at)))
    .filter((d) => (seen.has(d.id) ? false : (seen.add(d.id), true)))
    .sort((a, b) => a.observed_at.localeCompare(b.observed_at));

  let replaySummary = null;
  if (replay && grid) {
    const cellInArea = (cell: number) => inArea(grid.codes[grid.municipality[cell]]);
    const days = replay.days.filter((d) => inPeriod(d.date));
    if (days.length) {
      const positives = days.flatMap((d) => d.positives
        .filter((p) => cellInArea(p.cell))
        .map((p) => ({ ...p, date: d.date, inTop: d.top.some(([cell]) => cell === p.cell), percentile: Math.round((p.rank / d.estimated) * 100) })));
      const percentiles = positives.map((p) => p.percentile).sort((a, b) => a - b);
      const median = percentiles.length
        ? percentiles.length % 2 ? percentiles[(percentiles.length - 1) / 2]
          : Math.round((percentiles[percentiles.length / 2 - 1] + percentiles[percentiles.length / 2]) / 2)
        : null;
      const topCells = new Map<number, { cell: number; days: number }>();
      for (const d of days) {
        for (const [cell] of d.top) {
          if (!cellInArea(cell)) continue;
          const entry = topCells.get(cell) ?? { cell, days: 0 };
          entry.days += 1;
          topCells.set(cell, entry);
        }
      }
      replaySummary = {
        days: days.length,
        detectedCells: positives.length,
        inTop: positives.filter((p) => p.inTop).length,
        medianPercentile: median,
        topN: replay.top_n,
        positives,
        frequentTop: [...topCells.values()].sort((a, b) => b.days - a.days || a.cell - b.cell).slice(0, 10)
          .map((t) => ({ ...t, id: grid.cell_id[t.cell], municipality: MUNICIPALITY_NAMES[grid.codes[grid.municipality[t.cell]]] ?? '' })),
      };
    }
  }

  const wanted = params.area === 'all' ? null : normal(MUNICIPALITY_NAMES[params.area]);
  const fieldReports = occurrences
    .filter((o) => inPeriod(o.date) && (wanted === null || normal(o.municipality) === wanted))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    params,
    areaName,
    orbitalCovered: orbitalSources.length > 0,
    orbitalSources: orbitalSources.map((s) => s.label),
    detections: inReport,
    byMunicipality: Object.entries(MUNICIPALITY_NAMES)
      .filter(([code]) => inArea(code))
      .map(([code, name]) => ({ code, name, count: inReport.filter((d) => d.municipality_code === code).length })),
    replay: replaySummary,
    occurrences: fieldReports,
  };
}
export type Report = ReturnType<typeof buildReport>;
