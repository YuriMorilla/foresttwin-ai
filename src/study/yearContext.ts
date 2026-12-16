import { z } from 'zod';
import { weatherSampleSchema, type DetectionWeatherRecord } from '../features/weather/detectionWeatherData';
import { CURRENT_YEAR } from './loadStudy';

// Weather and silviculture context of the map-only years (ADR0017). ERA5 for closed
// periods, GFS for the last days; a model estimate, never a station measurement.

const hour = 3_600_000;
const instant = z.iso.datetime({ offset: true });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const weatherKeys = ['temperature_c', 'humidity_pct', 'wind_kmh', 'wind_direction_deg', 'precipitation_mm'] as const;
const SOURCES = {
  era5: { host: 'archive-api.open-meteo.com', path: '/v1/archive' },
  gfs_global: { host: 'api.open-meteo.com', path: '/v1/forecast' },
} as const;
export type ContextModel = keyof typeof SOURCES;

const weather = z.strictObject({
  status: z.enum(['available', 'partial', 'unavailable']),
  model: z.enum(['era5', 'gfs_global']),
  source_url: z.url(),
  sha256: hash.nullable(),
  retrieved_at: instant,
  grid_latitude: z.number().min(-90).max(90).nullable(),
  grid_longitude: z.number().min(-180).max(180).nullable(),
  error: z.string().min(1).nullable(),
  series: z.array(weatherSampleSchema).max(25),
});

const record = z
  .strictObject({
    detection_id: z.string().min(1),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    observed_at: instant,
    hour_at: instant,
    weather,
    silviculture: z.strictObject({
      distance_m: z.number().nonnegative().nullable(),
      inside_sampled_mask: z.boolean().nullable(),
      reason: z.string().min(1).nullable(),
    }),
  })
  .superRefine((r, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const valid = Date.parse(r.hour_at);
    if (valid !== Math.floor(Date.parse(r.observed_at) / hour) * hour) fail('Validade deve ser a hora UTC da passagem');
    const w = r.weather;
    const times = w.series.map((s) => Date.parse(s.at));
    if (times.some((t, i) => t % hour !== 0 || t > valid || t < valid - 24 * hour || (i > 0 && t <= times[i - 1])))
      fail('Série fora da janela de 24 horas até a passagem');
    const anyValue = w.series.some((s) => weatherKeys.some((k) => s[k] !== null));
    const complete =
      w.series.length === 25 && w.series.every((s, i) => Date.parse(s.at) === valid - (24 - i) * hour && weatherKeys.every((k) => s[k] !== null));
    if (w.status === 'available' && (!complete || w.error !== null)) fail('Disponível exige 25 horas completas');
    if (w.status === 'partial' && (!anyValue || complete)) fail('Parcial exige lacunas e algum valor');
    if (w.status === 'unavailable' && (anyValue || !w.error)) fail('Indisponível exige motivo e nenhum valor');
    if (anyValue && (w.sha256 === null || w.grid_latitude === null || w.grid_longitude === null)) fail('Valores exigem hash e grade');
    const s = r.silviculture;
    if (s.distance_m === null && !s.reason) fail('Distância ausente exige motivo');
    let source: URL;
    try {
      source = new URL(w.source_url);
    } catch {
      return;
    }
    const expected = SOURCES[w.model];
    const p = source.searchParams;
    if (
      source.protocol !== 'https:' || source.username || source.password || source.port || source.hash ||
      source.hostname !== expected.host || source.pathname !== expected.path || p.getAll('models').join() !== w.model ||
      (p.get('timezone') ?? 'UTC') !== 'UTC'
    )
      fail('Fonte meteorológica não corresponde ao modelo declarado');
    if (
      p.get('start_date') !== new Date(valid - 24 * hour).toISOString().slice(0, 10) ||
      p.get('end_date') !== new Date(valid).toISOString().slice(0, 10)
    )
      fail('Datas da consulta divergentes da janela');
    for (const [key, coordinate] of [['latitude', r.latitude], ['longitude', r.longitude]] as const) {
      const requested = Number(p.get(key));
      if (p.getAll(key).length !== 1 || !Number.isFinite(requested) || Math.abs(requested - coordinate) >= 1e-7)
        fail('Coordenadas da consulta divergentes');
    }
  });

const contextSchema = z
  .strictObject({
    schema_version: z.literal('foresttwin.year-context.v1'),
    year: z.number().int().min(2021).max(2100),
    data_origin: z.literal('external'),
    kind: z.literal('model_estimate'),
    model_input: z.literal(false),
    comparable_across_years: z.literal(false),
    generated_at: instant,
    slice_sha256: hash,
    caveat: z.string().min(1),
    silviculture: z.object({
      status: z.enum(['available', 'unavailable']),
      mask_year: z.number().int(),
      collection: z.number().int(),
      class_code: z.literal(9),
      render_zoom: z.number().int(),
      error: z.string().nullable(),
      source_url: z.url().startsWith('https://prd.plataforma.mapbiomas.org/').optional(),
      geometry_sha256: hash.optional(),
      tiles_sha256: hash.optional(),
      sample_resolution_m_approx: z.number().positive().optional(),
    }),
    records: z.array(record),
    sha256: hash,
  })
  .superRefine((doc, ctx) => {
    if (doc.silviculture.mask_year !== doc.year - 1) ctx.addIssue({ code: 'custom', message: 'Máscara deve ser do ano anterior' });
    const ids = new Set<string>();
    for (const r of doc.records) {
      if (ids.has(r.detection_id)) ctx.addIssue({ code: 'custom', message: 'Detecção repetida' });
      ids.add(r.detection_id);
    }
  });

const manifestSchema = z.strictObject({
  schema_version: z.literal('foresttwin.year-context-manifest.v1'),
  years: z.record(
    z.string().regex(/^\d{4}$/),
    z.strictObject({
      url: z.string().regex(/^\/(study\/years|runtime)\/weather-\d{4}\.json$/),
      sha256: hash,
      slice_sha256: hash,
      generated_at: instant,
    }),
  ),
});

export type YearContext = z.infer<typeof contextSchema>;
export type YearContextRecord = YearContext['records'][number];
export const parseYearContext = (input: unknown): YearContext => contextSchema.parse(input);

export class YearContextMissing extends Error {}

// A dev server answers a missing static file with the HTML shell (as in app/runtime.ts).
const unpublished = (r: Response) =>
  r.status === 404 || (r.ok && (r.headers.get('content-type') ?? '').includes('text/html'));

const hex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (n) => n.toString(16).padStart(2, '0')).join('');

/** The context of a year, checked against its manifest hash and the detections on screen. */
export async function loadYearContext(year: number, sliceSha256: string, fetchImpl: typeof fetch = fetch): Promise<YearContext> {
  const manifestUrl = year === CURRENT_YEAR ? '/runtime/weather-manifest.json' : '/study/years/weather-manifest.json';
  const manifest = await fetchImpl(manifestUrl, { cache: 'no-store' });
  if (unpublished(manifest)) throw new YearContextMissing(String(year));
  if (!manifest.ok) throw new Error(`Contexto de ${year}: HTTP ${manifest.status}`);
  const rawManifest: unknown = await manifest.json();
  const entry = manifestSchema.parse(rawManifest).years[String(year)];
  if (!entry) throw new YearContextMissing(String(year));
  if (entry.slice_sha256 !== sliceSha256) throw new Error(`Contexto de ${year} gerado para outro recorte de detecções`);
  const response = await fetchImpl(entry.url, { cache: 'no-store' });
  if (unpublished(response)) throw new YearContextMissing(String(year));
  if (!response.ok) throw new Error(`Contexto de ${year}: HTTP ${response.status}`);
  const bytes = await response.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== entry.sha256) throw new Error(`Contexto de ${year} com versão divergente`);
  const doc = parseYearContext(JSON.parse(new TextDecoder().decode(bytes)));
  if (doc.year !== year || doc.slice_sha256 !== sliceSha256) throw new Error(`Contexto de ${year} gerado para outro recorte de detecções`);
  return doc;
}

/** The weather panel record; nulls stay null. */
export function toWeatherRecord(r: YearContextRecord): DetectionWeatherRecord {
  const { model: _model, ...weather } = r.weather;
  void _model;
  return {
    detection_id: r.detection_id,
    latitude: r.latitude,
    longitude: r.longitude,
    observed_at: r.observed_at,
    hour_at: r.hour_at,
    ...weather,
  };
}
