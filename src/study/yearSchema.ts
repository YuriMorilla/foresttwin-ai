import { z } from 'zod';

const text = z.string().min(1);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^50\d{5}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const utc = z.iso.datetime({ offset: true }).refine((v) => /(?:Z|\+00:00)$/.test(v), 'UTC required');
const inpeUrl = z.url().refine((v) => {
  const u = new URL(v);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && u.hostname === 'dataserver-coids.inpe.br';
}, 'Official INPE URL required');

/** Closed protocol years; any other year is outside the protocol and still partial. */
export const YEAR_ROLES = { 2021: 'training', 2022: 'training', 2023: 'validation', 2024: 'excluded', 2025: 'test' } as const;

const source = z.strictObject({
  id: text,
  kind: z.enum(['annual', 'monthly', 'daily']),
  url: inpeUrl,
  sha256: hash,
  retrieved_at: utc,
  attribution: text,
});
const detection = z.strictObject({
  id: text,
  kind: z.literal('orbital_unconfirmed'),
  data_origin: z.literal('external'),
  source_id: text,
  asset_sha256: hash,
  observed_at: utc,
  available_at: utc,
  ingested_at: utc,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  municipality_code: code,
  geometry_version: z.literal('2023'),
  source_municipality: text,
  source_disagreement: z.boolean(),
  on_boundary: z.boolean(),
});

const yearSchema = z.strictObject({
  schema_version: z.literal('foresttwin.study-year.v1'),
  year: z.number().int().min(2021).max(2100),
  status: z.enum(['complete', 'partial_provisional']),
  role: z.enum(['training', 'validation', 'excluded', 'test', 'outside_protocol']),
  reference_satellite: z.literal('AQUA_M-T'),
  region_ids: z.array(code).min(1),
  coverage: z.strictObject({ from: day, through: day }),
  as_of: utc,
  model_input: z.literal(false),
  sources: z.array(source).min(1),
  detections: z.array(detection),
  sha256: hash,
}).superRefine((doc, ctx) => {
  const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
  const expected = (YEAR_ROLES as Record<number, string>)[doc.year] ?? 'outside_protocol';
  if (doc.role !== expected) fail(`Papel ${doc.role} não corresponde a ${doc.year}`);
  if (doc.status === 'complete' && (expected === 'outside_protocol' || doc.coverage.through !== `${doc.year}-12-31`)) {
    fail('Só um ano fechado do protocolo pode estar completo');
  }
  if (doc.coverage.from !== `${doc.year}-01-01` || !doc.coverage.through.startsWith(`${doc.year}-`)) fail('Cobertura fora do ano');
  const sources = new Map(doc.sources.map((s) => [s.id, s]));
  if (sources.size !== doc.sources.length) fail('Fontes repetidas');
  const region = new Set(doc.region_ids);
  const ids = new Set<string>();
  for (const d of doc.detections) {
    const observed = d.observed_at.slice(0, 10);
    if (!observed.startsWith(`${doc.year}-`) || observed > doc.coverage.through) fail(`Detecção ${d.id} fora da cobertura`);
    const file = sources.get(d.source_id);
    if (!file || file.sha256 !== d.asset_sha256) fail(`Detecção ${d.id} sem arquivo de origem correspondente`);
    else if (d.available_at !== file.retrieved_at) fail(`Detecção ${d.id} com obtenção divergente`);
    if (!region.has(d.municipality_code)) fail(`Detecção ${d.id} fora da região`);
    if (ids.has(d.id)) fail(`Detecção ${d.id} repetida`);
    ids.add(d.id);
  }
});

export type StudyYear = z.infer<typeof yearSchema>;
export function parseStudyYear(input: unknown): StudyYear {
  return yearSchema.parse(input);
}
