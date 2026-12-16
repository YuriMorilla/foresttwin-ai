import { useEffect, useState } from 'react';
import { fetchSnapshot, RUNTIME, SnapshotMissing } from './runtime';

export type SourceState = 'ok' | 'stale' | 'failed' | 'missing' | 'error' | 'loading';
export type SourceStatus = {
  id: string;
  label: string;
  short: string;
  state: SourceState;
  text: string;
  detail: string;
  /** Age of the published snapshot ('há 14 dias'), when there is one. */
  age: string | null;
  /** The scheduler's last error message, when the last collection failed. */
  error: string | null;
};

const STALE_AFTER_MS = 3 * 3600_000;
const SOURCES = [
  { id: 'inpe', label: 'INPE', short: 'INPE', url: RUNTIME.inpe, stamp: 'as_of', job: 'inpe' },
  { id: 'gfs', label: 'Meteorologia', short: 'Meteo', url: RUNTIME.weather, stamp: 'checked_at', job: 'forecast' },
  { id: 'forecast', label: 'Previsão', short: 'Prev.', url: RUNTIME.forecast, stamp: 'generated_at', job: 'forecast' },
] as const;

export const STATE_TEXT: Record<SourceState, string> = {
  ok: 'atualizado',
  stale: 'desatualizado',
  failed: 'coleta falhou',
  missing: 'não publicado',
  error: 'indisponível',
  loading: 'verificando',
};

export type JobStatus = {
  status?: string;
  last_success_at?: string;
  last_failure_at?: string;
  message?: string;
};

export function ageText(stamp: number, now: number): string {
  const minutes = Math.floor((now - stamp) / 60_000);
  if (minutes < 1) return 'agora';
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `há ${hours} h`;
  return `há ${Math.floor(hours / 24)} dias`;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {
  timeZone: 'America/Campo_Grande', hour: '2-digit', minute: '2-digit',
});

/** Freshness of one snapshot, plus the scheduler's word on its last collection (if any). */
export function describeSource(label: string, stamp: number | null, job: JobStatus | null, now: number) {
  const age = stamp === null ? null : ageText(stamp, now);
  const failedAt = job?.last_failure_at ? Date.parse(job.last_failure_at) : NaN;
  const succeededAt = job?.last_success_at ? Date.parse(job.last_success_at) : NaN;
  const lastFailed = Number.isFinite(failedAt) && !(succeededAt > failedAt);
  if (lastFailed) {
    return {
      state: 'failed' as const,
      text: STATE_TEXT.failed,
      age,
      error: job?.message || null,
      detail: `${label}: a última coleta falhou às ${clock(job!.last_failure_at!)}`
        + `${job?.message ? ` (${job.message})` : ''}; ${age ? `dados de ${age}` : 'sem dados publicados'}.`,
    };
  }
  if (stamp === null) return { state: 'error' as const, text: STATE_TEXT.error, detail: `${label}: ${STATE_TEXT.error}`, age: null, error: null };
  const state = now - stamp > STALE_AFTER_MS ? 'stale' as const : 'ok' as const;
  return { state, text: age!, detail: `${label}: ${STATE_TEXT[state]}, ${age}`, age, error: null };
}

function stampOf(document: unknown, field: string): number | null {
  const value = (document as Record<string, unknown> | null)?.[field];
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

/** Freshness of the published collector snapshots, re-read every minute. */
export function useSourceStatus(): SourceStatus[] {
  const [statuses, setStatuses] = useState<Record<string, Omit<SourceStatus, 'id' | 'label' | 'short'>>>({});
  useEffect(() => {
    const controller = new AbortController();
    async function check() {
      let jobs: Record<string, JobStatus> = {};
      try {
        const document = await fetchSnapshot(RUNTIME.collectionStatus, controller.signal);
        jobs = (document as { jobs?: Record<string, JobStatus> }).jobs ?? {};
      } catch {
        jobs = {}; // no scheduler has run: freshness alone
      }
      const entries = await Promise.all(
        SOURCES.map(async (source) => {
          const job = jobs[source.job] ?? null;
          try {
            const document = await fetchSnapshot(source.url, controller.signal);
            return [source.id, describeSource(source.label, stampOf(document, source.stamp), job, Date.now())] as const;
          } catch (error) {
            if (job?.last_failure_at) return [source.id, describeSource(source.label, null, job, Date.now())] as const;
            const state: SourceState = error instanceof SnapshotMissing ? 'missing' : 'error';
            return [source.id, { state, text: STATE_TEXT[state], detail: `${source.label}: ${STATE_TEXT[state]}`, age: null, error: null }] as const;
          }
        }),
      );
      if (!controller.signal.aborted) setStatuses(Object.fromEntries(entries));
    }
    void check();
    const timer = window.setInterval(() => void check(), 60_000);
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, []);
  return SOURCES.map((source) => {
    const status = statuses[source.id] ?? { state: 'loading' as const, text: STATE_TEXT.loading, detail: `${source.label}: ${STATE_TEXT.loading}`, age: null, error: null };
    return { id: source.id, label: source.label, short: source.short, ...status };
  });
}

/** Sources the stopped-collection card names: anything not fresh, once checked. */
export function stoppedSources(sources: SourceStatus[]): SourceStatus[] {
  return sources.filter((source) => source.state !== 'ok' && source.state !== 'loading');
}
