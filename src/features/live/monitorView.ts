// Pure derivations of what the Monitor shows; no React, no I/O.
import { liveStatus, type LiveSnapshot } from './liveSchema';
import { recentCoverage, selectRecentDetections, type RecentSnapshot, type WindowHours } from './recentWindow';
import { filterDetections, type Filters } from './monitorData';
import type { readJournal } from './localCases';

type Journal = ReturnType<typeof readJournal>;
export type Coverage = ReturnType<typeof recentCoverage>;

export function utc(value: string) {
  return value.replace('T', ' ').replace('Z', ' UTC');
}

export function windowLabel(hours: WindowHours, long = false) {
  if (long) return hours === 24 ? 'últimas 24 horas' : hours === 168 ? 'últimos 7 dias' : 'últimos 30 dias';
  return hours === 24 ? '24h' : hours === 168 ? '7 dias' : '30 dias';
}

export function ageText(ageMs: number | null) {
  if (ageMs === null) return 'indisponível';
  if (ageMs < 60_000) return 'menos de 1 min';
  if (ageMs < 3_600_000) return `${Math.floor(ageMs / 60_000)} min`;
  return `${Math.floor(ageMs / 3_600_000)} h`;
}

export function coverageLabel(state: Coverage['state']) {
  return state === 'complete' ? 'Cobertura completa'
    : state === 'partial' ? 'Cobertura parcial'
      : state === 'stale' ? 'Dados desatualizados' : 'Dados indisponíveis';
}

function legacyCoverage(snapshot: LiveSnapshot, clock: number): Coverage {
  const slots = snapshot.batches.map((batch) => batch.slot).sort();
  return {
    state: liveStatus(snapshot, clock) === 'Coleta desatualizada' ? 'stale'
      : snapshot.gaps.length ? 'partial' : 'complete',
    coveredBatches: snapshot.batches.length,
    expectedBatches: snapshot.expected_batches,
    start: slots[0] ?? null,
    end: slots.at(-1) ?? null,
  };
}

export function deriveMonitorView({ snapshot, recentSnapshot, error, filters, selectedWindow, journal, clock }: {
  snapshot: LiveSnapshot | null;
  recentSnapshot: RecentSnapshot | null;
  error: boolean;
  filters: Filters;
  selectedWindow: WindowHours;
  journal: Journal;
  clock: number;
}) {
  const municipalities: Record<string, string> = recentSnapshot?.municipalities ?? snapshot?.municipalities ?? {};
  const activeDetections = recentSnapshot?.detections ?? snapshot?.detections ?? [];
  const activeHours: WindowHours = recentSnapshot ? selectedWindow : 24;
  const coverage = recentSnapshot
    ? recentCoverage(recentSnapshot, activeHours, clock)
    : snapshot ? legacyCoverage(snapshot, clock) : recentCoverage(null, 24, clock);
  const detections = recentSnapshot
    ? selectRecentDetections(recentSnapshot, activeHours, filters.municipality, filters.review, journal.cases)
    : snapshot ? filterDetections(snapshot, { ...filters, hours: 24 }, journal.cases) : [];
  const detections24h = recentSnapshot
    ? selectRecentDetections(recentSnapshot, 24, '', 'all', journal.cases)
    : snapshot ? filterDetections(snapshot, { municipality: '', hours: 24, review: 'all' }, journal.cases) : [];
  const coverage24h = recentSnapshot ? recentCoverage(recentSnapshot, 24, clock) : coverage;
  const currentIds = (recentSnapshot || snapshot) && !error ? new Set(activeDetections.map((d) => d.id)) : null;
  const pendingIds = new Set(Array.from(journal.cases.values()).filter((c) => c.state !== 'Encerrada').map((c) => c.id));
  for (const point of detections)
    if (!journal.cases.has(point.id)) pendingIds.add(point.id);
  const legacyLastSuccess = snapshot?.batches.map((batch) => batch.available_at).sort().at(-1) ?? null;
  const lastCollection = recentSnapshot?.last_successful_at ?? legacyLastSuccess;
  const collectionAge = lastCollection ? Math.max(0, clock - Date.parse(lastCollection)) : null;
  return {
    municipalities,
    activeDetections,
    activeHours,
    coverage,
    detections,
    detections24h,
    coverage24h,
    currentIds,
    pendingIds,
    lastCollection,
    lastAttempt: recentSnapshot?.last_attempt_at ?? snapshot?.as_of ?? null,
    generatedAt: recentSnapshot?.generated_at ?? null,
    legacyGeneratedAt: snapshot?.as_of ?? null,
    ageText: ageText(collectionAge),
    statusLabel: coverageLabel(coverage.state),
  };
}
export type MonitorView = ReturnType<typeof deriveMonitorView>;
