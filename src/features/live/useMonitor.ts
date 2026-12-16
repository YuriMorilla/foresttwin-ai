import { fetchSnapshot, SnapshotMissing } from '../../app/runtime';
import { useCallback, useEffect, useState } from 'react';
import { liveSchema, type LiveSnapshot } from './liveSchema';
import { parseRecentSnapshot, type RecentSnapshot, type WindowHours } from './recentWindow';
import { appendCaseEvent, isJournalKey, readJournal, type CaseEvent } from './localCases';
import { loadStudy } from '../../study/loadStudy';
import type { StudySnapshot } from '../../study/studySchema';
import type { Filters } from './monitorData';

export const POLL_MS = 60_000;
export type MonitorTab = 'detections' | 'weather' | 'sources';

/** Wall clock used to age the published snapshots; advanced by the poller. */
export function useClock() {
  const [now, setNow] = useState(Date.now());
  const touch = useCallback(() => setNow(Date.now()), []);
  return { now, touch };
}

/** Polls the 24h snapshot and the 30-day window together; both may fail independently. */
export function useLiveSnapshots(snapshotUrl: string, recentSnapshotUrl: string, touchClock: () => void) {
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null);
  const [recentSnapshot, setRecentSnapshot] = useState<RecentSnapshot | null>(null);
  const [error, setError] = useState(false);
  const [missing, setMissing] = useState(false);
  const [refreshing, setRefreshing] = useState(true);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let pending = false;
    async function poll() {
      if (pending) return;
      pending = true;
      setRefreshing(true);
      try {
        const [legacyResult, recentResult] = await Promise.allSettled([
          fetchSnapshot(snapshotUrl, controller.signal).then((value) => liveSchema.parse(value)),
          fetchSnapshot(recentSnapshotUrl, controller.signal).then((value) => parseRecentSnapshot(value)),
        ]);
        if (controller.signal.aborted) return;
        const legacyValue = legacyResult.status === 'fulfilled' ? legacyResult.value : null;
        const recentValue = recentResult.status === 'fulfilled' ? recentResult.value : null;
        // Neither snapshot was ever published: an empty state, not a failure.
        const notPublished = [legacyResult, recentResult].every(
          (result) => result.status === 'rejected' && result.reason instanceof SnapshotMissing,
        );
        setSnapshot(legacyValue);
        setRecentSnapshot(recentValue);
        setMissing(notPublished);
        setError(!legacyValue && !recentValue && !notPublished);
        touchClock();
      } catch {
        if (!controller.signal.aborted) setError(true);
      } finally {
        pending = false;
        if (!controller.signal.aborted) setRefreshing(false);
      }
    }
    void poll();
    const interval = setInterval(() => {
      touchClock();
      void poll();
    }, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [attempt, snapshotUrl, recentSnapshotUrl, touchClock]);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  return { snapshot, recentSnapshot, error, missing, refreshing, reload };
}

export type RegionalGeography = Pick<StudySnapshot, 'municipalities'> & { historicalExampleId: string | null };

/** Municipal polygons from the validated study bundle; failure keeps the list usable. */
export function useRegionalGeography() {
  const [geography, setGeography] = useState<RegionalGeography | null>(null);
  const [geographyError, setGeographyError] = useState(false);
  useEffect(() => {
    let active = true;
    loadStudy()
      .then(({ snapshot: study }) => {
        if (active) setGeography({
          municipalities: study.municipalities,
          historicalExampleId: study.detections[0]?.id ?? null,
        });
      })
      .catch(() => {
        if (active) setGeographyError(true);
      });
    return () => {
      active = false;
    };
  }, []);
  return { geography, geographyError };
}

/** Local review journal, synchronised across tabs through the storage event. */
export function useJournal() {
  const [journal, setJournal] = useState(readJournal);
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    const refresh = (event: StorageEvent) => {
      if (isJournalKey(event.key)) setJournal(readJournal());
    };
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);
  function save(entry: CaseEvent) {
    try {
      setJournal(appendCaseEvent(entry));
      setStorageError(false);
      return true;
    } catch {
      setJournal(readJournal());
      setStorageError(true);
      return false;
    }
  }
  return { journal, storageError, save };
}

/** Selection, tab and filters shared by map, list and CSV; the time window comes from the map toolbar. */
export function useMonitorFilters(windowHours: WindowHours) {
  const [selected, setSelected] = useState<string | null>(null);
  const [baseFilters, setFilters] = useState<Omit<Filters, 'hours'>>({ municipality: '', review: 'all' });
  const [tab, setTab] = useState<MonitorTab>('detections');
  const [shownWindow, setShownWindow] = useState(windowHours);
  if (shownWindow !== windowHours) {
    // A new period clears the selection: the detection may not exist in the new window.
    setShownWindow(windowHours);
    setSelected(null);
  }
  const filters: Filters = { ...baseFilters, hours: windowHours };
  function select(id: string, municipalities: Record<string, string>) {
    if (id in municipalities) setFilters((current) => ({ ...current, municipality: id }));
    setSelected(id);
    setTab('detections');
  }
  function changeFilters(next: Filters) {
    setFilters({ municipality: next.municipality, review: next.review });
    setSelected(next.municipality || null);
  }
  function openCase(id: string) {
    setSelected(id);
    setTab('detections');
  }
  return {
    selected, selectedWindow: windowHours, filters, tab,
    setSelected, setTab, select, changeFilters, openCase,
  };
}
