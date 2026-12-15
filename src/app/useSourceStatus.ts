import { useEffect, useState } from 'react';
import { fetchSnapshot, RUNTIME, SnapshotMissing } from './runtime';

export type SourceState = 'ok' | 'stale' | 'missing' | 'error' | 'loading';
export type SourceStatus = { id: string; label: string; short: string; state: SourceState; detail: string };

const STALE_AFTER_MS = 3 * 3600_000;
const SOURCES = [
  { id: 'inpe', label: 'INPE', short: 'INPE', url: RUNTIME.inpe, stamp: 'as_of' },
  { id: 'gfs', label: 'Meteorologia', short: 'Meteo', url: RUNTIME.weather, stamp: 'checked_at' },
  { id: 'forecast', label: 'Previsão', short: 'Prev.', url: RUNTIME.forecast, stamp: 'generated_at' },
] as const;

export const STATE_TEXT: Record<SourceState, string> = {
  ok: 'atualizado',
  stale: 'desatualizado',
  missing: 'não publicado',
  error: 'indisponível',
  loading: 'verificando',
};

function classify(document: unknown, stamp: string, now: number): SourceState {
  const value = (document as Record<string, unknown> | null)?.[stamp];
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  if (!Number.isFinite(time)) return 'error';
  return now - time > STALE_AFTER_MS ? 'stale' : 'ok';
}

/** Freshness of the published collector snapshots, re-read every five minutes. */
export function useSourceStatus(): SourceStatus[] {
  const [states, setStates] = useState<Record<string, SourceState>>({});
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      const entries = await Promise.all(
        SOURCES.map(async (source) => {
          try {
            const document = await fetchSnapshot(source.url, controller.signal);
            return [source.id, classify(document, source.stamp, Date.now())] as const;
          } catch (error) {
            return [source.id, error instanceof SnapshotMissing ? 'missing' : 'error'] as const;
          }
        }),
      );
      if (!controller.signal.aborted) setStates(Object.fromEntries(entries));
    }
    void check();
    const timer = window.setInterval(() => void check(), 300_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);
  return SOURCES.map((source) => {
    const state = states[source.id] ?? 'loading';
    return { id: source.id, label: source.label, short: source.short, state, detail: `${source.label}: ${STATE_TEXT[state]}` };
  });
}
