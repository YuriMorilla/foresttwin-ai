import { fetchSnapshot, RUNTIME, SnapshotMissing } from '../../app/runtime';
import { useEffect, useState } from 'react';
import { z } from 'zod';

const time = z.string().datetime({ offset: true });
const nullableValue = (low: number, high: number) =>
  z.number().min(low).max(high).nullable();
const observation = z.object({
  observed_at: time,
  temperature_c: nullableValue(-80, 65),
  humidity_pct: nullableValue(0, 100),
  rain_mm: nullableValue(0, 1000),
  wind_ms: nullableValue(0, 150),
});
const location = z.object({
  code: z.string(),
  name: z.string(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  provider: z.literal('Open-Meteo'),
  model: z.literal('gfs_global'),
  kind: z.literal('model_estimate'),
  status: z.enum(['available', 'unavailable', 'stale']),
  valid_at: time.nullable(),
  retrieved_at: time.nullable(),
  temperature_c: nullableValue(-80, 65),
  humidity_pct: nullableValue(0, 100),
  precipitation_mm: nullableValue(0, 1000),
  precipitation_interval_s: z.number().int().positive().nullable(),
  wind_kmh: nullableValue(0, 540),
  wind_direction_deg: nullableValue(0, 360),
  source_url: z
    .url()
    .refine((value) =>
      value.startsWith('https://api.open-meteo.com/v1/forecast?'),
    ),
  sha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .nullable(),
  reason: z.string().nullable(),
});
export const weatherSchema = z
  .object({
    schema_version: z.literal('1.0'),
    checked_at: time,
    attribution: z.string(),
    stations: z.array(
      z.object({
        code: z.string(),
        name: z.string(),
        url: z.string().url(),
        status: z.enum(['available', 'unavailable']),
        observations: z.array(observation),
      }),
    ),
    model_locations: z.array(location).default([]),
  })
  .superRefine((value, ctx) => {
    const checked = Date.parse(value.checked_at);
    const fail = () =>
      ctx.addIssue({
        code: 'custom',
        message: 'Estado meteorológico inconsistente',
      });
    if (checked > Date.now() + 60000) fail();
    if (
      new Set(value.model_locations.map((row) => row.code)).size !==
      value.model_locations.length
    )
      fail();
    for (const row of value.model_locations) {
      if (
        row.status === 'available' &&
        [
          row.valid_at,
          row.retrieved_at,
          row.temperature_c,
          row.humidity_pct,
          row.precipitation_mm,
          row.precipitation_interval_s,
          row.wind_kmh,
          row.wind_direction_deg,
          row.sha256,
        ].some((item) => item === null)
      )
        fail();
      if (row.retrieved_at && Date.parse(row.retrieved_at) > checked) fail();
      if (
        row.valid_at &&
        row.retrieved_at &&
        Date.parse(row.valid_at) > Date.parse(row.retrieved_at) + 3600_000
      )
        fail();
    }
    for (const station of value.stations) {
      if ((station.status === 'available') !== station.observations.length > 0)
        fail();
      let previous = -Infinity;
      for (const obs of station.observations) {
        const date = Date.parse(obs.observed_at);
        if (date > checked || date <= previous) fail();
        previous = date;
      }
    }
  });
export type WeatherSnapshot = z.infer<typeof weatherSchema>;
export function hasMeasurement(
  row: WeatherSnapshot['stations'][number]['observations'][number],
) {
  return [row.temperature_c, row.humidity_pct, row.rain_mm, row.wind_ms].some(
    (value) => value !== null,
  );
}
export function modelIsCurrent(
  row: WeatherSnapshot['model_locations'][number],
  now: number,
) {
  return (
    row.status === 'available' &&
    !!row.valid_at &&
    !!row.retrieved_at &&
    now - Date.parse(row.valid_at) <= 3 * 3600_000 &&
    now - Date.parse(row.retrieved_at) <= 20 * 60000
  );
}
export function useWeather() {
  const [data, setData] = useState<WeatherSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [missing, setMissing] = useState(false);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function load() {
      if (pending) return;
      pending = true;
      try {
        const parsed = weatherSchema.parse(await fetchSnapshot(RUNTIME.weather, controller.signal));
        if (!controller.signal.aborted) {
          setData(parsed);
          setError(false);
          setMissing(false);
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          const notPublished = cause instanceof SnapshotMissing;
          setMissing(notPublished);
          setError(!notPublished);
        }
      } finally {
        pending = false;
        if (!controller.signal.aborted) setClock(Date.now());
      }
    }
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return { data, error, missing, clock };
}
