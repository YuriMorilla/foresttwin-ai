import { describe, expect, it } from 'vitest';
import { buildReport, readReportParams, reportSearch } from '../../../src/features/report/report';
import type { CellGrid } from '../../../src/features/decision/cellRisk';
import type { Replay } from '../../../src/features/decision/replay';

const GRID: CellGrid = {
  schema_version: '1.0', cell_size_m: 1000, grid_sha256: 'a'.repeat(64), geometry: '',
  codes: ['5004403', '5008305'],
  cell_id: ['c1000-1-1', 'c1000-2-1', 'c1000-3-1'],
  lon: [-51.9, -51.7, -51.6], lat: [-19.7, -20.7, -20.8],
  municipality: [0, 1, 1],
  plantation_fraction_2025: [0.4, 0.9, 0.2],
};

const day = (date: string, positives: Replay['days'][number]['positives']) => ({
  date, as_of: `${date}T04:00:00Z`, estimated: 3, abstained: 0,
  top: [[1, 0.004, 1], [2, 0.002, 0]] as [number, number, 0 | 1][],
  positives,
  detections: [] as [number, number, string, number][],
});
const REPLAY: Replay = {
  schema_version: '1.0', model_version: 'cell-orbital-72h-v1', feature_set: 'neighbors', year: 2025, split: 'test',
  issue: '', top_n: 2, note: '',
  days: [
    day('2025-08-01', [{ cell: 1, p: 0.004, rank: 1, calendar_rank: 2 }]),
    day('2025-08-02', [{ cell: 0, p: 0.0001, rank: 3, calendar_rank: 1 }]),
    day('2025-09-10', []),
  ],
};

describe('report parameters', () => {
  it('reads area and period, and falls back to August 2025 for the whole region', () => {
    expect(readReportParams('?view=report&area=5008305&from=2025-08-01&to=2025-08-31'))
      .toEqual({ area: '5008305', from: '2025-08-01', to: '2025-08-31' });
    expect(readReportParams('?view=report')).toEqual({ area: 'all', from: '2025-08-01', to: '2025-08-31' });
  });

  it('refuses an inverted period, a period over a year and an unknown area', () => {
    expect(readReportParams('?area=5008305&from=2025-09-01&to=2025-08-01').from).toBe('2025-08-01');
    expect(readReportParams('?area=all&from=2024-01-01&to=2025-12-31').from).toBe('2025-08-01');
    expect(readReportParams('?area=9999999&from=2025-08-01&to=2025-08-02').area).toBe('all');
  });

  it('writes the query string back', () => {
    expect(reportSearch({ area: 'all', from: '2025-08-01', to: '2025-08-31' }))
      .toBe('?view=report&area=all&from=2025-08-01&to=2025-08-31');
  });
});

describe('report content', () => {
  const detections = [
    { id: 'a', municipality_code: '5008305', latitude: -20.7, longitude: -51.7, observed_at: '2025-08-01T17:00:00Z' },
    { id: 'b', municipality_code: '5004403', latitude: -19.7, longitude: -51.9, observed_at: '2025-08-02T17:00:00Z' },
    { id: 'c', municipality_code: '5008305', latitude: -20.7, longitude: -51.7, observed_at: '2025-09-02T17:00:00Z' },
  ];

  it('keeps only the area and the local days of the period', () => {
    const report = buildReport({
      params: { area: '5008305', from: '2025-08-01', to: '2025-08-31' },
      detections, coverage: [{ label: 'estudo INPE 2025', from: '2025-01-01', to: '2025-12-31' }],
      grid: GRID, replay: REPLAY, occurrences: [],
    });
    expect(report.areaName).toBe('Três Lagoas');
    expect(report.detections.map((d) => d.id)).toEqual(['a']);
    expect(report.orbitalCovered).toBe(true);
    expect(report.replay).toMatchObject({ days: 2, detectedCells: 1, inTop: 1, medianPercentile: 33 });
  });

  it('says when the period has no orbital data loaded and no replay', () => {
    const report = buildReport({
      params: { area: 'all', from: '2024-03-01', to: '2024-03-31' },
      detections, coverage: [{ label: 'estudo INPE 2025', from: '2025-01-01', to: '2025-12-31' }],
      grid: GRID, replay: REPLAY, occurrences: [],
    });
    expect(report.orbitalCovered).toBe(false);
    expect(report.replay).toBeNull();
  });

  it('lists the field reports of the area and period', () => {
    const occurrence = {
      id: '00000000-0000-4000-8000-000000000000', origin: 'field_report' as const, recorded_at: '2025-08-03T00:00:00Z',
      date: '2025-08-02', latitude: -20.7, longitude: -51.7, municipality: 'Três Lagoas', cause: 'raio' as const,
      area_ha: 3, source: 'Brigada', note: '', detection_id: null,
    };
    const report = buildReport({
      params: { area: '5008305', from: '2025-08-01', to: '2025-08-31' },
      detections: [], coverage: [], grid: GRID, replay: null,
      occurrences: [occurrence, { ...occurrence, date: '2025-07-30' }, { ...occurrence, municipality: 'Inocência' }],
    });
    expect(report.occurrences).toHaveLength(1);
  });
});

describe('report value section', () => {
  it('sums value, exposure and the base-budget actions inside the area', async () => {
    const { planSummary } = await import('../../../src/features/report/report');
    const plan = {
      value_brl: [1000, 2000, 3000],
      exposure_brl: { model: [10, null, 30], calendar: [5, 5, 5] },
      assumptions: { actions: [
        { id: 'aceiro', label: 'Aceiro', effectiveness: 0.5, cost_brl: 100, kind: 'per_cell' },
        { id: 'torre', label: 'Torre', effectiveness: 0.1, cost_brl: 1000, kind: 'tower' },
      ] },
      scenarios: [
        { source: 'model', budget_factor: 1, cell_actions: [[0, 'aceiro'], [2, 'torre']], towers: [2] },
        { source: 'model', budget_factor: 0.8, cell_actions: [], towers: [] },
      ],
    };
    const summary = planSummary(plan as never, GRID, '5008305');
    expect(summary).toMatchObject({ value: 5000, exposure: 30, unknownCells: 1, reduction: 3, cost: 1000 });
    expect(summary.actions).toEqual([{ cell: 'c1000-3-1', action: 'Torre', reduction: 3 }]);
    expect(planSummary(plan as never, GRID, 'all')).toMatchObject({ value: 6000, exposure: 40, reduction: 8, cost: 1100 });
  });
});
