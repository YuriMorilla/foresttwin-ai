import { z } from 'zod';
import type { CellLayer } from '../study/mapLayers';

/** Display grid published by the cell study (public/cells/grid.json). */
export const gridSchema = z.object({
  schema_version: z.literal('1.0'),
  cell_size_m: z.number().int().positive(),
  grid_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  geometry: z.string(),
  codes: z.array(z.string().regex(/^\d{7}$/)),
  cell_id: z.array(z.string()),
  lon: z.array(z.number().min(-180).max(180)),
  lat: z.array(z.number().min(-90).max(90)),
  municipality: z.array(z.number().int().nonnegative()),
  plantation_fraction_2025: z.array(z.number().min(-1).max(1)),
}).refine((g) => [g.lon, g.lat, g.municipality, g.plantation_fraction_2025]
  .every((column) => column.length === g.cell_id.length), 'Colunas da grade com tamanhos diferentes');
export type CellGrid = z.infer<typeof gridSchema>;

/** Today's estimate per cell (public/runtime/cell-risk.json). null = abstention. */
export const cellRiskSchema = z.object({
  schema_version: z.literal('1.0'),
  kind: z.literal('model_estimate'),
  model_version: z.string(),
  feature_set: z.string(),
  as_of: z.string().datetime(),
  issued_at: z.string().datetime(),
  horizon_hours: z.literal(72),
  target: z.string(),
  grid_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  cells: z.number().int().nonnegative(),
  probabilities: z.array(z.number().min(0).max(1).nullable()),
  abstained: z.number().int().nonnegative(),
  missing_by_feature: z.record(z.string(), z.number().int()),
  outside_training_range_values: z.number().int().nonnegative(),
  sources: z.record(z.string(), z.unknown()),
  conclusion: z.string(),
  winners: z.array(z.string()),
});
export type CellRisk = z.infer<typeof cellRiskSchema>;

/**
 * Fixed bins (upper bounds) for a 72-hour detection inside one 1 km cell. Cell
 * events are rare, so the scale is in tenths of a percent; a colour always
 * means the same range and the legend says it in words.
 */
export const CELL_RISK_BINS = [0.001, 0.003, 0.01, 0.03, 1] as const;
const pct = (value: number) => `${(value * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
export const CELL_LEGEND = CELL_RISK_BINS.map((upper, index) =>
  index === 0 ? `Nível 1 · menos de ${pct(upper)}`
    : index === CELL_RISK_BINS.length - 1 ? `Nível 5 · ${pct(CELL_RISK_BINS[index - 1])} ou mais`
      : `Nível ${index + 1} · ${pct(CELL_RISK_BINS[index - 1])} a ${pct(upper)}`);

export function cellLevel(probability: number | null): number {
  if (probability === null) return 0;
  const index = CELL_RISK_BINS.findIndex((upper) => probability < upper);
  return index === -1 ? CELL_RISK_BINS.length : index + 1;
}

const METERS_PER_DEGREE = 111_320;
/** A display square of ``size`` metres around a WGS84 centre (closed ring). */
export function square(lon: number, lat: number, size: number): [number, number][] {
  const dLat = size / 2 / METERS_PER_DEGREE;
  const dLon = size / 2 / (METERS_PER_DEGREE * Math.cos((lat * Math.PI) / 180));
  return [
    [lon - dLon, lat - dLat], [lon + dLon, lat - dLat], [lon + dLon, lat + dLat],
    [lon - dLon, lat + dLat], [lon - dLon, lat - dLat],
  ];
}

function assertSameGrid(grid: CellGrid, risk: CellRisk) {
  if (risk.grid_sha256 !== grid.grid_sha256 || risk.probabilities.length !== grid.cell_id.length) {
    throw new Error('Estimativa publicada para outra grade de células');
  }
}

export function cellLayer(grid: CellGrid, risk: CellRisk): CellLayer {
  assertSameGrid(grid, risk);
  return {
    cells: grid.cell_id.map((id, i) => ({
      id,
      ring: square(grid.lon[i], grid.lat[i], grid.cell_size_m),
      level: cellLevel(risk.probabilities[i]),
    })),
    legend: CELL_LEGEND,
    title: 'Chance de detecção orbital na célula em 72 h',
    abstainLabel: 'Sem estimativa · dado de entrada ausente',
  };
}

export type RankedCell = {
  id: string;
  municipality: string;
  probability: number;
  level: number;
  plantation: number | null;
  longitude: number;
  latitude: number;
};

export function rankedCells(grid: CellGrid, risk: CellRisk, names: Record<string, string>, limit: number): RankedCell[] {
  assertSameGrid(grid, risk);
  const rows: RankedCell[] = [];
  risk.probabilities.forEach((probability, i) => {
    if (probability === null) return;
    const code = grid.codes[grid.municipality[i]];
    const fraction = grid.plantation_fraction_2025[i];
    rows.push({
      id: grid.cell_id[i],
      municipality: names[code] ?? code,
      probability,
      level: cellLevel(probability),
      plantation: fraction < 0 ? null : fraction,
      longitude: grid.lon[i],
      latitude: grid.lat[i],
    });
  });
  return rows.sort((a, b) => b.probability - a.probability || a.id.localeCompare(b.id)).slice(0, limit);
}

const interval = z.tuple([z.number().nullable(), z.number().nullable()]);
/** The parts of public/cells/evaluation.json the Decisão area shows. */
export const cellEvaluationSchema = z.object({
  schema_version: z.literal('1.0'),
  model_version: z.string(),
  cell_size_m: z.number(),
  exported_set: z.string(),
  conclusion: z.string(),
  winners: z.array(z.string()),
  feature_sets: z.record(z.string(), z.array(z.string())),
  metrics: z.object({
    test: z.record(z.string(), z.object({
      ap: z.number().nullable(), brier: z.number(), positives: z.number(), samples: z.number(), prevalence: z.number(),
    })),
  }),
  uncertainty_test: z.object({
    deltas: z.record(z.string(), z.object({ ap_95: interval, brier_95: interval })),
  }),
  verdicts: z.record(z.string(), z.object({ verdict: z.string() })),
  coverage: z.array(z.object({ year: z.number(), cell_days: z.number(), complete_cell_days: z.number() })),
});
export type CellEvaluation = z.infer<typeof cellEvaluationSchema>;

export const SET_LABELS: Record<string, string> = {
  calendar: 'Calendário + município',
  neighbors: '+ focos vizinhos',
  rain: '+ chuva (ERA5)',
  vegetation: '+ vegetação (Sentinel-2)',
  landscape: '+ paisagem (plantio, estradas, cidades)',
  full: 'Todas as variáveis',
};
export const VERDICT_LABELS: Record<string, string> = {
  beats_calendar: 'Supera o calendário',
  partial: 'Parcial (um critério só)',
  not_distinguishable_from_calendar: 'Indistinguível do calendário',
  worse_than_calendar: 'Pior que o calendário',
};

/** Two significant digits; tiny cell-level values in scientific notation ("3,5 × 10⁻⁵"). */
const SUPERSCRIPT: Record<string, string> = { '-': '⁻', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
export function sci(value: number | null): string {
  if (value === null) return '—';
  if (value === 0) return '0';
  const [mantissa, exponent] = value.toExponential(1).split('e');
  const power = Number(exponent);
  if (power >= -2) return value.toLocaleString('pt-BR', { maximumSignificantDigits: 2 });
  const sup = String(power).split('').map((c) => SUPERSCRIPT[c]).join('');
  return `${Number(mantissa).toLocaleString('pt-BR', { minimumFractionDigits: 1 })} × 10${sup}`;
}
