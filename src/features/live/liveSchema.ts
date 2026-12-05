import { z } from 'zod';

const timestamp = z.iso.datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.enum(['5000203', '5002308', '5004403', '5007802', '5008305']);
const sourceUrl = z.url().refine((url) => /^https:\/\/dataserver-coids\.inpe\.br\/queimadas\/queimadas\/focos\/csv\/10min\/focos_10min_\d{8}_\d{4}\.csv$/.test(url));
export const detectionSchema = z.object({ id: hash, municipality_code: code, observed_at: timestamp,
    available_at: timestamp, ingested_at: timestamp, satellite: z.string().min(1),
    latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180),
    source_url: sourceUrl, sha256: hash, data_origin: z.literal('external'), kind: z.literal('orbital_unconfirmed') });
export const liveSchema = z.object({
  schema_version: z.literal('1.0'), data_origin: z.literal('external'), as_of: timestamp,
  geometry_sha256: hash, municipalities: z.record(code, z.string()),
  window_start: timestamp, window_end: timestamp, expected_batches: z.number().int().min(1).max(144),
  batches: z.array(z.object({ slot: timestamp, source_url: sourceUrl, sha256: hash,
    available_at: timestamp, total_rows: z.number().int().nonnegative(), regional_rows: z.number().int().nonnegative() })),
  gaps: z.array(z.object({ slot: timestamp, reason: z.string() })),
  detections: z.array(detectionSchema),
}).superRefine((doc, ctx) => {
  const invalid = (message: string) => ctx.addIssue({ code: 'custom', message });
  if (doc.batches.length + doc.gaps.length !== doc.expected_batches) invalid('Cobertura de lotes inconsistente');
  const slots = [...doc.batches, ...doc.gaps].map((item) => item.slot);
  const start = Date.parse(doc.window_start), end = Date.parse(doc.window_end), asOf = Date.parse(doc.as_of);
  const times = slots.map(Date.parse).sort((a, b) => a - b);
  if (new Set(times).size !== times.length || times.some((t) => t < start || t > end || t % 600_000 !== 0) || end - start !== (doc.expected_batches - 1) * 600_000) invalid('Intervalo de lotes inválido');
  if (end > asOf) invalid('Intervalo futuro');
  for (const batch of doc.batches) {
    if (Date.parse(batch.available_at) > asOf || batch.regional_rows > batch.total_rows) invalid('Lote inválido');
  }
  if (new Set(doc.detections.map((d) => d.id)).size !== doc.detections.length) invalid('Detecção duplicada');
  for (const d of doc.detections) {
    if (Date.parse(d.observed_at) > Date.parse(d.available_at) || Date.parse(d.available_at) > Date.parse(doc.as_of) || d.ingested_at !== d.available_at) invalid('Tempo inválido');
    if (!doc.batches.some((b) => b.sha256 === d.sha256 && b.source_url === d.source_url)) invalid('Fonte de detecção ausente');
  }
});
export type LiveSnapshot = z.infer<typeof liveSchema>;
export function liveStatus(doc: LiveSnapshot, now = Date.now()) {
  if (now - Date.parse(doc.as_of) > 20 * 60_000 || now - Date.parse(doc.window_end) > 30 * 60_000 || Date.parse(doc.as_of) > now + 60_000) return 'Coleta desatualizada';
  return doc.gaps.length ? 'Cobertura parcial' : 'Coleta atualizada';
}
