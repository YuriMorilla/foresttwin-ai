import { z } from 'zod';
import type { CaseMap } from './localCases';
import type { Filters } from './monitorData';

const timestamp = z.iso.datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.enum(['5000203', '5002308', '5004403', '5007802', '5008305']);
const sourceUrl = z.url().refine((url) =>
  /^https:\/\/dataserver-coids\.inpe\.br\/queimadas\/queimadas\/focos\/csv\/10min\/focos_10min_\d{8}_\d{4}\.csv$/.test(url),
);
const sourceRefSchema = z.object({
  slot: timestamp,
  source_url: sourceUrl,
  sha256: hash,
  available_at: timestamp,
});
const batchSchema = z.object({
  slot: timestamp,
  source_url: sourceUrl,
  sha256: hash,
  available_at: timestamp,
  total_rows: z.number().int().nonnegative(),
  regional_rows: z.number().int().nonnegative(),
});
function sourceUrlForSlot(slot: string) {
  const instant = new Date(slot).toISOString();
  const stamp = instant.slice(0, 10).replaceAll('-', '') + '_' + instant.slice(11, 16).replace(':', '');
  return `https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/focos_10min_${stamp}.csv`;
}
const detectionSchema = z.object({
  id: hash,
  municipality_code: code,
  observed_at: timestamp,
  available_at: timestamp,
  ingested_at: timestamp,
  first_obtained_at: timestamp,
  satellite: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  source_url: sourceUrl,
  sha256: hash,
  source_refs: z.array(sourceRefSchema).min(1),
  data_origin: z.literal('external'),
  kind: z.literal('orbital_unconfirmed'),
});

export const recentWindowSchema = z.object({
  schema_version: z.literal('1.0'),
  data_origin: z.literal('external'),
  generated_at: timestamp,
  as_of: timestamp,
  last_attempt_at: timestamp.nullable(),
  last_successful_at: timestamp.nullable(),
  geometry_sha256: hash,
  municipalities: z.record(code, z.string()),
  window_start: timestamp,
  window_end: timestamp,
  coverage: z.object({
    start: timestamp.nullable(),
    end: timestamp.nullable(),
    expected_batches: z.number().int().min(1).max(4320),
    covered_batches: z.number().int().min(0).max(4320),
    gaps: z.number().int().min(0).max(4320),
  }),
  batches: z.array(batchSchema),
  detections: z.array(detectionSchema),
}).superRefine((doc, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
  const windowStart = Date.parse(doc.window_start);
  const windowEnd = Date.parse(doc.window_end);
  const asOf = Date.parse(doc.as_of);
  if (doc.coverage.expected_batches !== 4320 || windowEnd !== asOf ||
      windowEnd - windowStart !== (4320 - 1) * 600_000) invalid('Janela de 30 dias inválida');
  if (doc.batches.length !== doc.coverage.covered_batches ||
      doc.coverage.covered_batches + doc.coverage.gaps !== doc.coverage.expected_batches) {
    invalid('Contagem de cobertura inconsistente');
  }
  const bySlot = new Map<string, z.infer<typeof batchSchema>>();
  for (const batch of doc.batches) {
    const at = Date.parse(batch.slot);
    if (at < windowStart || at > windowEnd || at % 600_000 !== 0 || batch.source_url !== sourceUrlForSlot(batch.slot) || Date.parse(batch.available_at) > Date.parse(doc.generated_at) || batch.regional_rows > batch.total_rows) invalid('Lote recente inválido');
    if (bySlot.has(batch.slot)) invalid('Lote duplicado');
    bySlot.set(batch.slot, batch);
  }
  const slots = doc.batches.map((batch) => batch.slot).sort();
  if (slots.length) {
    if (doc.coverage.start !== slots[0] || doc.coverage.end !== slots[slots.length - 1]) invalid('Intervalo de cobertura divergente');
  } else if (doc.coverage.start !== null || doc.coverage.end !== null) invalid('Cobertura sem lotes');
  if (Date.parse(doc.generated_at) > Date.now() + 60_000 || Date.parse(doc.as_of) > Date.parse(doc.generated_at)) invalid('Artefato futuro');
  if (doc.last_attempt_at && Date.parse(doc.last_attempt_at) > Date.parse(doc.generated_at)) invalid('Tentativa posterior à geração');
  if (doc.last_successful_at && Date.parse(doc.last_successful_at) > Date.parse(doc.generated_at)) invalid('Coleta bem-sucedida posterior à geração');
  if (new Set(doc.detections.map((detection) => detection.id)).size !== doc.detections.length) invalid('Detecção duplicada');
  for (const detection of doc.detections) {
    const firstSourceAt = Math.min(...detection.source_refs.map((source) => Date.parse(source.available_at)));
    if (!doc.municipalities[detection.municipality_code] || Date.parse(detection.observed_at) > Date.parse(detection.first_obtained_at) || Date.parse(detection.first_obtained_at) !== firstSourceAt || detection.available_at !== detection.first_obtained_at || detection.ingested_at !== detection.first_obtained_at) invalid('Detecção recente inválida');
    if (detection.source_refs.length !== new Set(detection.source_refs.map((source) => `${source.slot}|${source.sha256}`)).size) invalid('Referência de origem duplicada');
    const primary = detection.source_refs.some((source) => source.source_url === detection.source_url && source.sha256 === detection.sha256 && source.available_at === detection.first_obtained_at);
    if (!primary) invalid('Primeira fonte da detecção ausente');
    for (const source of detection.source_refs) {
      const batch = bySlot.get(source.slot);
      if (!batch || batch.source_url !== source.source_url || batch.sha256 !== source.sha256 || batch.available_at !== source.available_at) invalid('Origem de detecção ausente');
    }
  }
});

export type RecentSnapshot = z.infer<typeof recentWindowSchema>;
export type WindowHours = 24 | 168 | 720;
export type WindowCoverage = {
  state: 'complete' | 'partial' | 'stale' | 'unavailable';
  coveredBatches: number;
  expectedBatches: number;
  start: string | null;
  end: string | null;
};

export function parseRecentSnapshot(value: unknown): RecentSnapshot {
  return recentWindowSchema.parse(value);
}

export function recentCoverage(snapshot: RecentSnapshot | null, hours: WindowHours, now = Date.now()): WindowCoverage {
  const expectedBatches = hours * 6;
  if (!snapshot) return { state: 'unavailable', coveredBatches: 0, expectedBatches, start: null, end: null };
  const anchor = Date.parse(snapshot.as_of);
  const startAt = anchor - (expectedBatches - 1) * 600_000;
  const batches = snapshot.batches.filter((batch) => {
    const at = Date.parse(batch.slot);
    return at >= startAt && at <= anchor;
  });
  const slots = batches.map((batch) => batch.slot).sort();
  const stale = !snapshot.last_successful_at || now - Date.parse(snapshot.last_successful_at) > 30 * 60_000 || Date.parse(snapshot.last_successful_at) > now + 60_000;
  const state = stale ? 'stale' : batches.length === expectedBatches ? 'complete' : batches.length ? 'partial' : 'unavailable';
  return { state, coveredBatches: batches.length, expectedBatches, start: slots[0] ?? null, end: slots.at(-1) ?? null };
}

export function selectRecentDetections(
  snapshot: RecentSnapshot,
  hours: WindowHours,
  municipality: string,
  review: Filters['review'],
  cases: CaseMap,
) {
  const cutoff = Date.parse(snapshot.as_of) - hours * 3_600_000;
  const end = Date.parse(snapshot.as_of);
  return snapshot.detections
    .filter((detection) => Date.parse(detection.observed_at) > cutoff && Date.parse(detection.observed_at) <= end)
    .filter((detection) => !municipality || detection.municipality_code === municipality)
    .filter((detection) => review === 'all' ||
      (cases.get(detection.id)?.state === 'Encerrada') === (review === 'reviewed'))
    .sort((a, b) => Date.parse(b.observed_at) - Date.parse(a.observed_at) || a.id.localeCompare(b.id));
}
