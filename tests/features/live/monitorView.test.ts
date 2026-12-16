import { describe, expect, it } from 'vitest';
import { ageText, coverageLabel, deriveMonitorView, utc, windowLabel } from '../../../src/features/live/monitorView';

const emptyJournal = { cases: new Map() } as Parameters<typeof deriveMonitorView>[0]['journal'];

describe('monitorView', () => {
  it('formats collection age without inventing a value', () => {
    expect(ageText(null)).toBe('indisponível');
    expect(ageText(59_999)).toBe('menos de 1 min');
    expect(ageText(61_000)).toBe('1 min');
    expect(ageText(2 * 3_600_000 + 5)).toBe('2 h');
  });

  it('labels windows, coverage and UTC times', () => {
    expect(windowLabel(24)).toBe('24h');
    expect(windowLabel(168, true)).toBe('últimos 7 dias');
    expect(coverageLabel('stale')).toBe('Dados desatualizados');
    expect(utc('2026-12-01T10:20:00Z')).toBe('2026-12-01 10:20:00 UTC');
  });

  it('without any snapshot reports unavailable coverage and no current ids', () => {
    const view = deriveMonitorView({
      snapshot: null, recentSnapshot: null, error: true, journal: emptyJournal,
      filters: { municipality: '', hours: 0, review: 'all' }, selectedWindow: 168, clock: Date.now(),
    });
    expect(view.detections).toEqual([]);
    expect(view.currentIds).toBeNull();
    expect(view.activeHours).toBe(24);
    expect(view.coverage.state).toBe('unavailable');
    expect(view.statusLabel).toBe('Dados indisponíveis');
    expect(view.lastCollection).toBeNull();
    expect(view.ageText).toBe('indisponível');
  });
});
