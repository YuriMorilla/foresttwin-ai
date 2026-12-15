import { useEffect, useState } from 'react';
import { z } from 'zod';
import { fetchSnapshot, RUNTIME, SnapshotMissing } from '../../app/runtime';
import type { ViirsPoint } from '../study/mapLayers';

// VIIRS 375 m from NASA FIRMS (ADR0015): a separate source drawn on the map only.
// Each point is an unconfirmed orbital detection, never part of the INPE series
// and never a model input. The file names its URLs with a <MAP_KEY> placeholder;
// a file that carries anything else in that place is rejected.

const text = z.string().min(1);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const code = z.string().regex(/^50\d{5}$/);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const utc = z.iso.datetime({ offset: true }).refine((v) => /(?:Z|\+00:00)$/.test(v), 'UTC required');
const SOURCES = { VIIRS_SNPP_NRT: 'firms-viirs-snpp-375m', VIIRS_NOAA20_NRT: 'firms-viirs-noaa20-375m' } as const;
const firmsUrl = z.url().refine((v) => {
  const u = new URL(v);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port
    && u.hostname === 'firms.modaps.eosdis.nasa.gov'
    && decodeURIComponent(u.pathname).startsWith('/api/area/csv/<MAP_KEY>/');
}, 'FIRMS URL with the <MAP_KEY> placeholder required');

const source = z.strictObject({
  id: z.enum(Object.values(SOURCES) as [string, ...string[]]),
  product: z.enum(Object.keys(SOURCES) as [string, ...string[]]),
  satellite: text,
  url: firmsUrl,
  retrieved_at: utc,
  attribution: text,
  status: z.enum(['ok', 'unavailable']),
  reason: text.nullable(),
  sha256: hash.nullable(),
  rows: z.number().int().nonnegative(),
});
const detection = z.strictObject({
  id: text,
  kind: z.literal('orbital_unconfirmed'),
  data_origin: z.literal('external'),
  source_id: text,
  observed_at: utc,
  available_at: utc,
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  municipality_code: code,
  confidence: z.string().nullable(),
  frp_mw: z.number().nullable(),
});
const viirsSchema = z.strictObject({
  schema_version: z.literal('foresttwin.firms-viirs.v1'),
  as_of: utc,
  window: z.strictObject({ days: z.number().int().min(1).max(5), from: day, through: day }),
  region_ids: z.array(code).min(1),
  model_input: z.literal(false),
  sources: z.array(source).length(2),
  detections: z.array(detection),
  sha256: hash,
}).superRefine((doc, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message });
  for (const s of doc.sources) {
    if (SOURCES[s.product as keyof typeof SOURCES] !== s.id) issue(`Source ${s.id} does not match ${s.product}`);
    if ((s.status === 'ok') !== (s.sha256 !== null)) issue(`Source ${s.id}: hash and status disagree`);
    if (s.status === 'unavailable' && !s.reason) issue(`Source ${s.id}: unavailable without a reason`);
  }
  const ok = new Map(doc.sources.filter((s) => s.status === 'ok').map((s) => [s.id, s]));
  const region = new Set(doc.region_ids);
  const ids = new Set<string>();
  const from = Date.parse(`${doc.window.from}T00:00:00Z`);
  const through = Date.parse(`${doc.window.through}T23:59:59Z`);
  for (const d of doc.detections) {
    const s = ok.get(d.source_id);
    if (!s) issue(`Point ${d.id} comes from a source that did not answer`);
    else if (d.available_at !== s.retrieved_at) issue(`Point ${d.id} is not available at retrieval`);
    if (!region.has(d.municipality_code)) issue(`Point ${d.id} is outside the region`);
    const at = Date.parse(d.observed_at);
    if (at < from || at > through) issue(`Point ${d.id} is outside the window`);
    if (ids.has(d.id)) issue(`Duplicate point ${d.id}`);
    ids.add(d.id);
  }
});
export type ViirsDocument = z.infer<typeof viirsSchema>;
export const parseViirs = (value: unknown): ViirsDocument => viirsSchema.parse(value);

export type ViirsState =
  | { state: 'loading' }
  | { state: 'missing' }
  | { state: 'error' }
  | { state: 'ready'; doc: ViirsDocument };

/** Points observed in the last ``hours`` before ``now``; nothing from after ``now``. */
export function viirsPoints(doc: ViirsDocument, hours: number, now: number): ViirsPoint[] {
  const satellite = new Map(doc.sources.map((s) => [s.id, s.satellite]));
  return doc.detections
    .filter((d) => {
      const at = Date.parse(d.observed_at);
      return at <= now && now - at <= hours * 3600_000;
    })
    .map((d) => ({
      id: d.id,
      longitude: d.longitude,
      latitude: d.latitude,
      satellite: satellite.get(d.source_id) ?? d.source_id,
      observedAt: d.observed_at,
      confidence: d.confidence,
      frp: d.frp_mw,
    }));
}

/** The note under the layer switches, or null when the layer is complete for the period. */
export function viirsLayerNote(viirs: ViirsState, hours: number): string | null {
  if (viirs.state === 'loading') return null;
  if (viirs.state === 'missing') return 'VIIRS não publicado: rode pnpm collect:viirs (requer FIRMS_MAP_KEY).';
  if (viirs.state === 'error') return 'Falha ao validar o arquivo VIIRS.';
  const down = viirs.doc.sources.filter((s) => s.status !== 'ok');
  if (down.length === viirs.doc.sources.length) return 'VIIRS indisponível nesta coleta (sem chave FIRMS ou falha na NASA).';
  const parts: string[] = [];
  if (down.length) parts.push(`VIIRS ${down.map((s) => s.satellite).join(', ')} indisponível nesta coleta.`);
  if (hours > viirs.doc.window.days * 24) parts.push(`VIIRS cobre só os últimos ${viirs.doc.window.days} dias.`);
  return parts.length ? parts.join(' ') : null;
}

export function useViirs(): ViirsState {
  const [state, setState] = useState<ViirsState>({ state: 'loading' });
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const doc = parseViirs(await fetchSnapshot(RUNTIME.firmsViirs, controller.signal));
        if (!controller.signal.aborted) setState({ state: 'ready', doc });
      } catch (cause) {
        if (!controller.signal.aborted) setState({ state: cause instanceof SnapshotMissing ? 'missing' : 'error' });
      }
    }
    void load();
    const timer = setInterval(() => void load(), 5 * 60_000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return state;
}
