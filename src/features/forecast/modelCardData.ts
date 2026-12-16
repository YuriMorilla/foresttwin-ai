import { z } from 'zod';

/** Subset of public/forecast/evaluation.json the model card reads. */
const bin = z.object({
  lower: z.number(),
  upper: z.number(),
  mean_probability: z.number().nullable(),
  observed_rate: z.number().nullable(),
  samples: z.number().int().nonnegative(),
});
export type CalibrationBin = z.infer<typeof bin>;
const metric = z.object({
  ap: z.number().nullable(),
  brier: z.number(),
  calibration: z.array(bin),
  ece_10_equal_width: z.number(),
  prevalence: z.number(),
  positives: z.number().int(),
  samples: z.number().int(),
  precision: z.number().nullable(),
  recall: z.number().nullable(),
  false_positive_fraction_of_selected: z.number().nullable(),
});
const interval = z.object({ ap_95: z.tuple([z.number(), z.number()]), brier_95: z.tuple([z.number(), z.number()]) });
const group = z.object({
  group: z.string(),
  value: z.union([z.string(), z.number()]),
  positives: z.number().int(),
  recall: z.number().nullable(),
  ap: z.number().nullable(),
  precision: z.number().nullable(),
});
export const evaluationSchema = z.object({
  model_version: z.string(),
  generated_at: z.string(),
  metrics: z.object({
    train: z.record(z.string(), metric),
    validation: z.record(z.string(), metric),
    test: z.record(z.string(), metric),
  }),
  uncertainty: z.object({
    models: z.record(z.string(), interval),
    deltas: z.record(z.string(), interval),
  }),
  error_groups: z.array(group),
  protocol: z.object({
    target: z.string(),
    unit: z.string(),
    train: z.string(),
    validation: z.string(),
    test: z.string(),
    features: z.string(),
    weather_source: z.string(),
    operational_use: z.string(),
    historical_availability: z.string(),
    spatial_scope: z.string(),
  }),
});
export type ForecastEvaluation = z.infer<typeof evaluationSchema>;

export const LIVE_SET = 'full';
export const SPLITS = [
  { id: 'train', label: 'Treino 2021–2022' },
  { id: 'validation', label: 'Validação 2023' },
  { id: 'test', label: 'Teste 2025' },
] as const;
const MIN_BIN_SAMPLES = 30;

/** 95% Wilson score interval for k successes in n trials. */
export function wilson(k: number, n: number, z95 = 1.959964): [number, number] {
  if (n <= 0) return [0, 1];
  const p = k / n;
  const denominator = 1 + (z95 * z95) / n;
  const centre = (p + (z95 * z95) / (2 * n)) / denominator;
  const half = (z95 * Math.sqrt((p * (1 - p)) / n + (z95 * z95) / (4 * n * n))) / denominator;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/**
 * What happened, in the test year, to the hours whose probability fell in the
 * same tenth as `probability`: the observed rate and its Wilson interval. Hours
 * overlap (72 h windows), so the true interval is wider than this one.
 */
export function calibrationInterval(probability: number | null, bins: readonly CalibrationBin[]) {
  if (probability === null || !Number.isFinite(probability)) return null;
  const found = bins.find((b, i) => probability >= b.lower && (probability < b.upper || (i === bins.length - 1 && probability <= b.upper)));
  if (!found || found.observed_rate === null || found.samples < MIN_BIN_SAMPLES) return null;
  const [low, high] = wilson(Math.round(found.observed_rate * found.samples), found.samples);
  return { lower: found.lower, upper: found.upper, samples: found.samples, observed: found.observed_rate, low, high };
}

const MUNICIPALITY_NAMES: Record<string, string> = {
  '5000203': 'Água Clara',
  '5002308': 'Brasilândia',
  '5004403': 'Inocência',
  '5007802': 'Selvíria',
  '5008305': 'Três Lagoas',
};
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** Municipalities and months with detections in the test year where the threshold caught under a quarter of them. */
export function failureGroups(groups: readonly z.infer<typeof group>[], maxRecall = 0.25) {
  return groups
    .filter((g) => g.positives > 0 && g.recall !== null && g.recall < maxRecall)
    .map((g) => ({
      ...g,
      kind: g.group === 'month' ? 'mês' : 'município',
      label: g.group === 'month' ? MONTHS[Number(g.value) - 1] : MUNICIPALITY_NAMES[String(g.value)] ?? String(g.value),
    }));
}
