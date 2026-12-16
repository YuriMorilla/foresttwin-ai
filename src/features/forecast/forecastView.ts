import { useEffect, useState } from 'react';
import { z } from 'zod';
import { ageText } from '../../app/useSourceStatus';
import type { Choropleth } from '../study/mapLayers';
import { forecastChoropleth } from './forecastMap';

/**
 * What the Previsão area shows for each municipality (ADR0018). The screen is
 * never empty: without a current issuance it falls back to the calendar
 * reference the live model publishes (month only, from training), and shows the
 * last issuance greyed out as expired. A missing number stays null, never zero.
 */
export type CalendarReference = {
  modelVersion: string;
  version: string;
  monthProbabilities: Record<string, number>;
};

type Row = {
  id: string;
  municipality_code: string;
  municipality_name: string;
  as_of: string;
  horizon_end: string;
  status: 'issued' | 'abstained';
  probability: number | null;
  baseline_probability: number | null;
};

export type Shown<R> =
  | { kind: 'model'; probability: number; row: R }
  | { kind: 'abstained'; calendar: number | null; row: R }
  | { kind: 'calendar'; probability: number | null };

export type MunicipalityView<R> = {
  code: string;
  name: string;
  shown: Shown<R>;
  /** The last issuance whose horizon has ended, shown only when nothing is current. */
  last: { probability: number | null; asOf: string; horizonEnd: string; age: string } | null;
};

export type ForecastViewState = 'loading' | 'current' | 'expired' | 'missing' | 'error';

export function calendarProbability(calendar: CalendarReference | null, clock: number): number | null {
  const value = calendar?.monthProbabilities[String(new Date(clock).getUTCMonth() + 1)];
  return typeof value === 'number' && value >= 0 && value <= 1 ? value : null;
}

export function forecastView<R extends Row>({
  rows,
  missing,
  error,
  clock,
  municipalities,
  calendar,
}: {
  rows: R[] | null;
  missing: boolean;
  error: boolean;
  clock: number;
  municipalities: { code: string; name: string }[];
  calendar: CalendarReference | null;
}): { state: ForecastViewState; municipalities: MunicipalityView<R>[]; lastIssuedAt: string | null } {
  if (rows === null && !missing && !error) return { state: 'loading', municipalities: [], lastIssuedAt: null };
  const all = rows ?? [];
  const reference = calendarProbability(calendar, clock);
  const isCurrent = (row: R) => Date.parse(row.as_of) <= clock && clock < Date.parse(row.horizon_end);
  const latest = (list: R[]) => list.reduce<R | null>((a, b) => (a && Date.parse(a.as_of) >= Date.parse(b.as_of) ? a : b), null);
  const names = new Map(municipalities.map((m) => [m.code, m.name]));
  for (const row of all) if (!names.has(row.municipality_code)) names.set(row.municipality_code, row.municipality_name);
  const views = [...names].map(([code, name]): MunicipalityView<R> => {
    const own = all.filter((row) => row.municipality_code === code);
    const current = latest(own.filter(isCurrent));
    if (current) {
      const shown: Shown<R> = current.status === 'issued' && current.probability !== null
        ? { kind: 'model', probability: current.probability, row: current }
        : { kind: 'abstained', calendar: reference, row: current };
      return { code, name, shown, last: null };
    }
    const ended = latest(own.filter((row) => row.status === 'issued' && Date.parse(row.horizon_end) <= clock));
    return {
      code,
      name,
      shown: { kind: 'calendar', probability: reference },
      last: ended && {
        probability: ended.probability,
        asOf: ended.as_of,
        horizonEnd: ended.horizon_end,
        age: ageText(Date.parse(ended.as_of), clock),
      },
    };
  });
  const issued = all.filter((row) => row.status === 'issued').map((row) => row.as_of).sort();
  const state: ForecastViewState = rows === null ? (missing ? 'missing' : 'error') : all.some(isCurrent) ? 'current' : 'expired';
  return { state, municipalities: views, lastIssuedAt: issued.at(-1) ?? null };
}

/** The map follows the panel: the model while current, the calendar fallback (labelled) otherwise. */
export function viewChoropleth<R extends Row>(view: { municipalities: MunicipalityView<R>[] }): Choropleth {
  const model = view.municipalities.filter((m) => m.shown.kind === 'model');
  if (model.length > 0) {
    return forecastChoropleth(model.map((m) => ({ municipality_code: m.code, probability: (m.shown as { probability: number }).probability, status: 'issued' })));
  }
  const calendar = forecastChoropleth(view.municipalities.map((m) => ({
    municipality_code: m.code,
    probability: m.shown.kind === 'calendar' ? m.shown.probability : null,
    status: m.shown.kind === 'calendar' && m.shown.probability !== null ? 'issued' : 'abstained',
  })));
  return { ...calendar, title: 'Referência de calendário · sem clima' };
}

const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
const manifestSchema = z.object({ artifacts: z.object({ 'model.json': z.object({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }) }) });
const modelSchema = z.object({
  model_version: z.string(),
  municipality_codes: z.array(z.string()),
  baseline: z.object({
    version: z.string(),
    month_probabilities: z.record(z.string().regex(/^(?:[1-9]|1[0-2])$/), z.number().min(0).max(1)),
  }),
});

/** The frozen live model's calendar reference, checked against the published manifest hash. */
export async function loadCalendarReference(fetchImpl: typeof fetch = fetch): Promise<CalendarReference & { codes: string[] }> {
  const [manifestResponse, modelResponse] = await Promise.all([
    fetchImpl('/forecast/manifest.json', { cache: 'no-cache' }),
    fetchImpl('/forecast/model.json', { cache: 'no-cache' }),
  ]);
  if (!manifestResponse.ok || !modelResponse.ok) throw new Error('Modelo publicado indisponível');
  const manifest = manifestSchema.parse(await manifestResponse.json());
  const bytes = await modelResponse.arrayBuffer();
  if (hex(await crypto.subtle.digest('SHA-256', bytes)) !== manifest.artifacts['model.json'].sha256) {
    throw new Error('Modelo publicado com versão divergente');
  }
  const model = modelSchema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  if (Object.keys(model.baseline.month_probabilities).length !== 12) throw new Error('Referência de calendário incompleta');
  return {
    modelVersion: model.model_version,
    version: model.baseline.version,
    monthProbabilities: model.baseline.month_probabilities,
    codes: model.municipality_codes,
  };
}

export function useCalendarReference() {
  const [state, setState] = useState<{ calendar: (CalendarReference & { codes: string[] }) | null; failed: boolean }>({ calendar: null, failed: false });
  useEffect(() => {
    let live = true;
    loadCalendarReference().then(
      (calendar) => live && setState({ calendar, failed: false }),
      () => live && setState({ calendar: null, failed: true }),
    );
    return () => {
      live = false;
    };
  }, []);
  return state;
}
