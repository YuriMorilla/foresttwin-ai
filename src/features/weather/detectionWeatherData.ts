import { fetchSnapshot, RUNTIME, SnapshotMissing } from '../../app/runtime';
import proj4 from 'proj4';
import { z } from 'zod';

const hour = 3_600_000;
const instant = z.iso.datetime({ offset: true });
const latitude = z.number().min(-90).max(90);
const longitude = z.number().min(-180).max(180);
const weatherKeys = [
  'temperature_c',
  'humidity_pct',
  'wind_kmh',
  'wind_direction_deg',
  'precipitation_mm',
] as const;

export type WeatherDetection = {
  id: string;
  latitude: number;
  longitude: number;
  observed_at: string;
};

function allowedSource(value: string): boolean {
  try {
    const url = new URL(value);
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      url.hash ||
      ![
        'historical-forecast-api.open-meteo.com',
        'api.open-meteo.com',
      ].includes(url.hostname) ||
      url.pathname !== '/v1/forecast'
    )
      return false;
    const params = url.searchParams;
    return (
      params.getAll('models').length === 1 &&
      params.get('models') === 'gfs_global' &&
      [
        'timezone',
        'temperature_unit',
        'wind_speed_unit',
        'precipitation_unit',
      ].every((key) => params.getAll(key).length <= 1) &&
      (params.get('timezone') ?? 'UTC') === 'UTC' &&
      (params.get('temperature_unit') ?? 'celsius') === 'celsius' &&
      (params.get('wind_speed_unit') ?? 'kmh') === 'kmh' &&
      (params.get('precipitation_unit') ?? 'mm') === 'mm'
    );
  } catch {
    return false;
  }
}

export const weatherSampleSchema = z
  .object({
    at: instant,
    temperature_c: z.number().min(-90).max(65).nullable(),
    humidity_pct: z.number().min(0).max(100).nullable(),
    wind_kmh: z.number().min(0).max(540).nullable(),
    wind_direction_deg: z.number().min(0).max(360).nullable(),
    precipitation_mm: z.number().min(0).max(1000).nullable(),
  })
  .strict();

const recordSchema = z
  .object({
    detection_id: z.string().min(1),
    latitude,
    longitude,
    observed_at: instant,
    hour_at: instant,
    status: z.enum(['available', 'partial', 'unavailable']),
    source_url: z
      .string()
      .refine(allowedSource, 'Fonte GFS ou unidades inválidas'),
    sha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    retrieved_at: instant,
    grid_latitude: latitude.nullable(),
    grid_longitude: longitude.nullable(),
    error: z.string().min(1).nullable(),
    series: z.array(weatherSampleSchema).max(25),
  })
  .strict()
  .superRefine((record, ctx) => {
    const fail = (message: string) => ctx.addIssue({ code: 'custom', message });
    const validTime = Date.parse(record.hour_at);
    if (!Number.isFinite(validTime)) {
      fail('Validade horária inválida');
      return;
    }
    if (validTime !== Math.floor(Date.parse(record.observed_at) / hour) * hour)
      fail('Validade deve ser a hora UTC da passagem, truncada para baixo');
    const times = record.series.map((sample) => Date.parse(sample.at));
    if (
      times.some(
        (time, index) =>
          time % hour !== 0 ||
          time > validTime ||
          time < validTime - 24 * hour ||
          (index > 0 && time <= times[index - 1]),
      )
    )
      fail('Série horária fora da janela, duplicada ou desordenada');
    const anyValue = record.series.some((sample) =>
      weatherKeys.some((key) => sample[key] !== null),
    );
    const complete =
      record.series.length === 25 &&
      record.series.every(
        (sample, index) =>
          Date.parse(sample.at) === validTime - (24 - index) * hour &&
          weatherKeys.every((key) => sample[key] !== null),
      );
    if (record.status === 'available' && (!complete || record.error !== null))
      fail('Disponível exige 25 horas completas sem erro');
    if (record.status === 'partial' && (!anyValue || complete))
      fail('Parcial exige algum valor e cobertura incompleta');
    if (record.status === 'unavailable' && (anyValue || !record.error))
      fail('Indisponível exige erro e ausência de valores');
    if ((record.grid_latitude === null) !== (record.grid_longitude === null))
      fail('Coordenadas da grade incompletas');
    if (anyValue && (record.sha256 === null || record.grid_latitude === null))
      fail('Valores exigem hash e coordenadas de grade');
    if (record.grid_latitude !== null && record.grid_longitude !== null) {
      // A local azimuthal equidistant projection measures meters from the requested point.
      const projection = `+proj=aeqd +lat_0=${record.latitude} +lon_0=${record.longitude} +datum=WGS84 +units=m +no_defs`;
      const [x, y] = proj4('EPSG:4326', projection, [
        record.grid_longitude,
        record.grid_latitude,
      ]);
      if (
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        Math.hypot(x, y) > 40_000
      )
        fail('Grade além de 40 km do ponto solicitado');
    }
    if (!allowedSource(record.source_url)) return;
    const source = new URL(record.source_url);
    for (const [key, expected] of [
      [
        'start_date',
        new Date(validTime - 24 * hour).toISOString().slice(0, 10),
      ],
      ['end_date', new Date(validTime).toISOString().slice(0, 10)],
    ]) {
      if (
        source.searchParams.getAll(key).length !== 1 ||
        source.searchParams.get(key) !== expected
      )
        fail('Datas da consulta divergentes da janela');
    }
    for (const [key, coordinate] of [
      ['latitude', record.latitude],
      ['longitude', record.longitude],
    ] as const) {
      const requested = source.searchParams.get(key);
      if (
        requested === null ||
        requested.trim() === '' ||
        !Number.isFinite(Number(requested)) ||
        source.searchParams.getAll(key).length !== 1 ||
        Math.abs(Number(requested) - coordinate) >= 1e-7
      )
        fail('Coordenadas da consulta divergentes');
    }
  });

export const detectionWeatherSchema = z
  .object({
    schema_version: z.literal('foresttwin.detection-weather.v1'),
    data_origin: z.literal('external'),
    kind: z.literal('model_estimate'),
    model: z.literal('gfs_global'),
    generated_at: instant,
    records: z.array(recordSchema),
  })
  .strict()
  .superRefine((snapshot, ctx) => {
    const seen = new Set<string>();
    snapshot.records.forEach((record) => {
      if (seen.has(record.detection_id))
        ctx.addIssue({ code: 'custom', message: 'ID de detecção duplicado' });
      seen.add(record.detection_id);
      if (Date.parse(record.retrieved_at) > Date.parse(snapshot.generated_at))
        ctx.addIssue({
          code: 'custom',
          message: 'Obtenção posterior à publicação',
        });
    });
  });

export type DetectionWeatherSnapshot = z.infer<typeof detectionWeatherSchema>;
export type DetectionWeatherRecord =
  DetectionWeatherSnapshot['records'][number];
export type WeatherSample = DetectionWeatherRecord['series'][number];
export const parseDetectionWeather = (
  input: unknown,
): DetectionWeatherSnapshot => detectionWeatherSchema.parse(input);

export function findDetectionWeather(
  snapshot: DetectionWeatherSnapshot,
  detection: WeatherDetection,
): DetectionWeatherRecord | null {
  return (
    snapshot.records.find(
      (record) =>
        record.detection_id === detection.id &&
        Math.abs(record.latitude - detection.latitude) < 1e-7 &&
        Math.abs(record.longitude - detection.longitude) < 1e-7 &&
        Date.parse(record.observed_at) === Date.parse(detection.observed_at),
    ) ?? null
  );
}

/** Versioned historical contexts plus the optional runtime file for live IDs. */
export async function loadDetectionWeather(
  signal?: AbortSignal,
): Promise<DetectionWeatherSnapshot> {
  const response = await fetch('/weather/detections.json', {
    signal,
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const historical = parseDetectionWeather(await response.json());
  let live: DetectionWeatherSnapshot;
  try {
    live = parseDetectionWeather(await fetchSnapshot(RUNTIME.detectionWeather, signal));
  } catch (cause) {
    // Not published yet: live points stay pending; an invalid file is still an error.
    if (cause instanceof SnapshotMissing) return historical;
    throw cause;
  }
  const known = new Set(historical.records.map((record) => record.detection_id));
  return {
    ...historical,
    generated_at: live.generated_at > historical.generated_at ? live.generated_at : historical.generated_at,
    records: [...historical.records, ...live.records.filter((record) => !known.has(record.detection_id))],
  };
}

/** Hourly precipitation covers the previous hour: the first of 25 values is excluded. */
export function precipitation24h(
  record: DetectionWeatherRecord,
): number | null {
  const end = Date.parse(record.hour_at);
  const samples = record.series.filter(
    (sample) => Date.parse(sample.at) > end - 24 * hour,
  );
  if (
    samples.length !== 24 ||
    samples.some(
      (sample, index) =>
        sample.precipitation_mm === null ||
        Date.parse(sample.at) !== end - (23 - index) * hour,
    )
  )
    return null;
  return samples.reduce((total, sample) => total + sample.precipitation_mm!, 0);
}

function csvCell(value: string | number | null): string {
  if (value === null) return '';
  const string = String(value);
  const safe =
    typeof value === 'string' && /^[=+\-@\t\r]/.test(string)
      ? `'${string}`
      : string;
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function detectionWeatherCsv(record: DetectionWeatherRecord, model: 'gfs_global' | 'era5' = 'gfs_global'): string {
  const headers = [
    'detection_id',
    'latitude',
    'longitude',
    'observed_at',
    'hour_at',
    'data_origin',
    'kind',
    'model',
    'status',
    'at',
    ...weatherKeys,
    'precipitation_24h_mm',
    'grid_latitude',
    'grid_longitude',
    'retrieved_at',
    'source_url',
    'sha256',
    'error',
  ];
  const samples: (WeatherSample | null)[] = record.series.length
    ? record.series
    : [null];
  const rows = samples.map((sample) =>
    [
      record.detection_id,
      record.latitude,
      record.longitude,
      record.observed_at,
      record.hour_at,
      'external',
      'model_estimate',
      model,
      record.status,
      sample?.at ?? null,
      ...weatherKeys.map((key) => sample?.[key] ?? null),
      precipitation24h(record),
      record.grid_latitude,
      record.grid_longitude,
      record.retrieved_at,
      record.source_url,
      record.sha256,
      record.error,
    ]
      .map(csvCell)
      .join(','),
  );
  return [headers.join(','), ...rows].join('\r\n');
}
