import { describe, expect, it } from 'vitest';
import {
  CELL_RISK_BINS,
  cellLayer,
  cellLevel,
  cellRiskSchema,
  gridSchema,
  rankedCells,
  sci,
  square,
} from '../../../src/features/decision/cellRisk';

const grid = gridSchema.parse({
  schema_version: '1.0',
  cell_size_m: 1000,
  grid_sha256: 'a'.repeat(64),
  geometry: 'x',
  codes: ['5007802', '5008305'],
  cell_id: ['c1000-1-1', 'c1000-2-1', 'c1000-3-1'],
  lon: [-52.0, -51.99, -51.98],
  lat: [-20.0, -20.0, -20.0],
  municipality: [1, 1, 0],
  plantation_fraction_2025: [0.9, 0.4, -1],
});

const risk = (probabilities: (number | null)[], hash = 'a'.repeat(64)) =>
  cellRiskSchema.parse({
    schema_version: '1.0',
    kind: 'model_estimate',
    model_version: 'cell-orbital-72h-v1',
    feature_set: 'calendar',
    as_of: '2026-12-15T04:00:00Z',
    issued_at: '2026-12-15T05:00:00Z',
    horizon_hours: 72,
    target: 't',
    grid_sha256: hash,
    cells: probabilities.length,
    probabilities,
    abstained: probabilities.filter((p) => p === null).length,
    missing_by_feature: {},
    outside_training_range_values: 0,
    sources: {},
    conclusion: 'c',
    winners: [],
  });

describe('cell risk', () => {
  it('bins probabilities and keeps abstention apart', () => {
    expect(cellLevel(null)).toBe(0);
    expect(cellLevel(0)).toBe(1);
    expect(cellLevel(CELL_RISK_BINS[0])).toBe(2);
    expect(cellLevel(0.99)).toBe(5);
  });

  it('draws a square of the cell size around the centre', () => {
    const ring = square(-52, -20, 1000);
    expect(ring).toHaveLength(5);
    expect(ring[0]).toEqual(ring[4]);
    const height = ring[2][1] - ring[0][1];
    expect(height).toBeCloseTo(1000 / 111320, 6);
  });

  it('builds a layer with one level per cell', () => {
    const layer = cellLayer(grid, risk([0.5, null, 0.0001]));
    expect(layer.cells.map((c) => c.level)).toEqual([5, 0, 1]);
    expect(layer.legend).toHaveLength(5);
    expect(layer.abstainLabel).toMatch(/sem estimativa/i);
  });

  it('refuses a risk file made for another grid', () => {
    expect(() => cellLayer(grid, risk([0.1, 0.1, 0.1], 'b'.repeat(64)))).toThrow(/grade/);
    expect(() => cellLayer(grid, risk([0.1]))).toThrow(/grade/);
  });

  it('ranks issued cells by probability with municipality names', () => {
    const rows = rankedCells(grid, risk([0.2, null, 0.4]), { '5008305': 'Três Lagoas', '5007802': 'Selvíria' }, 5);
    expect(rows.map((r) => r.id)).toEqual(['c1000-3-1', 'c1000-1-1']);
    expect(rows[0]).toMatchObject({ municipality: 'Selvíria', probability: 0.4, plantation: null });
    expect(rows[1].plantation).toBe(0.9);
  });

  it('writes tiny cell-level metrics in scientific notation', () => {
    expect(sci(0.000035)).toBe('3,5 × 10⁻⁵');
    expect(sci(0.12)).toBe('0,12');
    expect(sci(null)).toBe('—');
    expect(sci(-0.0000012)).toBe('-1,2 × 10⁻⁶');
  });
});
