import { describe, expect, it } from 'vitest';
import { replayDay, replayLayer, replaySummary, type Replay } from '../../../src/features/decision/replay';
import type { CellGrid } from '../../../src/features/decision/cellRisk';

const GRID: CellGrid = {
  schema_version: '1.0',
  cell_size_m: 1000,
  grid_sha256: 'a'.repeat(64),
  geometry: '',
  codes: ['5008305'],
  cell_id: ['c0', 'c1', 'c2', 'c3'],
  lon: [-51.7, -51.69, -51.68, -51.67],
  lat: [-20.7, -20.7, -20.7, -20.7],
  municipality: [0, 0, 0, 0],
  plantation_fraction_2025: [0.5, 0.5, 0.5, 0.5],
};

const REPLAY: Replay = {
  schema_version: '1.0',
  model_version: 'cell-orbital-72h-v1',
  feature_set: 'neighbors',
  year: 2025,
  split: 'test',
  issue: '',
  top_n: 2,
  note: '',
  days: [
    {
      date: '2025-08-20',
      as_of: '2025-08-20T04:00:00Z',
      estimated: 4,
      abstained: 0,
      top: [[0, 0.002, 0], [1, 0.0015, 1]],
      positives: [{ cell: 1, p: 0.0015, rank: 2, calendar_rank: 3 }, { cell: 3, p: 0.0001, rank: 4, calendar_rank: 1 }],
      detections: [[-51.69, -20.7, '2025-08-20T17:00:00Z', 1], [-51.5, -20.6, '2025-08-21T17:00:00Z', -1]],
    },
  ],
};

describe('replay of a 2025 day', () => {
  it('finds a day by date and says when there was no complete issue', () => {
    expect(replayDay(REPLAY, '2025-08-20')?.estimated).toBe(4);
    expect(replayDay(REPLAY, '2025-08-21')).toBeNull();
  });

  it('summarises hits in the top cells and the rank of each detected cell', () => {
    const summary = replaySummary(REPLAY.days[0]);
    expect(summary).toMatchObject({ detections: 2, insideCells: 1, detectedCells: 2, hitsInTop: 1 });
    expect(summary.positives.map((p) => p.percentile)).toEqual([50, 100]);
  });

  it('draws only the top cells and the detected cells, each with its level', () => {
    const layer = replayLayer(GRID, REPLAY.days[0]);
    expect(layer.cells.map((c) => [c.id, c.level])).toEqual([['c0', 2], ['c1', 2], ['c3', 1]]);
    expect(layer.abstainLabel).toBe('');
  });
});
