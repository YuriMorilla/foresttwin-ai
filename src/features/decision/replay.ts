import { z } from 'zod';
import type { CellLayer } from '../study/mapLayers';
import { CELL_LEGEND, cellLevel, square, type CellGrid } from './cellRisk';

const day = z.object({
  date: z.iso.date(),
  as_of: z.iso.datetime(),
  estimated: z.number().int().nonnegative(),
  abstained: z.number().int().nonnegative(),
  top: z.array(z.tuple([z.number().int().nonnegative(), z.number().min(0).max(1), z.union([z.literal(0), z.literal(1)])])),
  positives: z.array(z.object({
    cell: z.number().int().nonnegative(),
    p: z.number().min(0).max(1),
    rank: z.number().int().positive(),
    calendar_rank: z.number().int().positive(),
  })),
  detections: z.array(z.tuple([z.number(), z.number(), z.iso.datetime(), z.number().int()])),
});
export type ReplayDay = z.infer<typeof day>;

/** public/cells/replay-2025.json: the night-before issue for each test day, beside what was observed. */
export const replaySchema = z.object({
  schema_version: z.literal('1.0'),
  model_version: z.string(),
  feature_set: z.string(),
  year: z.literal(2025),
  split: z.literal('test'),
  issue: z.string(),
  top_n: z.number().int().positive(),
  note: z.string(),
  days: z.array(day),
});
export type Replay = z.infer<typeof replaySchema>;

export function replayDay(replay: Replay, date: string): ReplayDay | null {
  return replay.days.find((d) => d.date === date) ?? null;
}

export function replaySummary(d: ReplayDay) {
  return {
    detections: d.detections.length,
    insideCells: d.detections.filter((det) => det[3] >= 0).length,
    detectedCells: d.positives.length,
    hitsInTop: d.top.filter(([, , hit]) => hit === 1).length,
    // Share of the estimated cells ranked at or above this one (100 = last place).
    positives: d.positives.map((p) => ({
      ...p,
      percentile: Math.round((p.rank / d.estimated) * 100),
      calendarPercentile: Math.round((p.calendar_rank / d.estimated) * 100),
    })),
  };
}

/** The top cells of the night-before issue and the cells that got a detection; nothing else is drawn. */
export function replayLayer(grid: CellGrid, d: ReplayDay): CellLayer {
  const shown = new Map<number, number>();
  for (const [cell, p] of d.top) shown.set(cell, p);
  for (const pos of d.positives) if (!shown.has(pos.cell)) shown.set(pos.cell, pos.p);
  return {
    cells: [...shown].map(([i, p]) => ({
      id: grid.cell_id[i],
      ring: square(grid.lon[i], grid.lat[i], grid.cell_size_m),
      level: cellLevel(p),
    })),
    legend: CELL_LEGEND,
    title: 'Chance estimada na véspera',
    abstainLabel: '',
    note: `Só as ${d.top.length} maiores chances e as células com detecção`,
  };
}
