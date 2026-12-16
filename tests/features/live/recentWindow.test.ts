import { describe, expect, it } from 'vitest';
import raw from '../../fixtures/runtime/inpe.json';
import published from '../../fixtures/runtime/inpe-30d.json';
import { liveSchema } from '../../../src/features/live/liveSchema';
import {
  parseRecentSnapshot,
  recentCoverage,
  recentWindowSchema,
  selectRecentDetections,
} from '../../../src/features/live/recentWindow';

const legacy = liveSchema.parse(raw);
function sourceUrl(slot: string) {
  const instant = new Date(slot).toISOString();
  const fileStamp = instant.slice(0, 10).replaceAll('-', '') + '_' + instant.slice(11, 16).replace(':', '');
  return `https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/10min/focos_10min_${fileStamp}.csv`;
}
const base = {
  id: 'a'.repeat(64),
  municipality_code: '5000203' as const,
  observed_at: '2026-12-01T12:00:00Z',
  available_at: '2026-12-01T12:10:00Z',
  ingested_at: '2026-12-01T12:10:00Z',
  first_obtained_at: '2026-12-01T12:10:00Z',
  satellite: 'AQUA_M-T',
  latitude: -20,
  longitude: -52,
  source_url: sourceUrl('2026-12-01T12:10:00Z'),
  sha256: legacy.batches[0].sha256,
  source_refs: [{
    slot: '2026-12-01T12:10:00Z',
    source_url: sourceUrl('2026-12-01T12:10:00Z'),
    sha256: legacy.batches[0].sha256,
    available_at: '2026-12-01T12:10:00Z',
  }],
  data_origin: 'external' as const,
  kind: 'orbital_unconfirmed' as const,
};
function recentFixture() {
  const windowEnd = '2026-12-04T12:00:00Z';
  const windowStart = new Date(Date.parse(windowEnd) - (4320 - 1) * 600_000).toISOString();
  const batch = (slot: string) => ({
    slot,
    source_url: sourceUrl(slot),
    sha256: legacy.batches[0].sha256,
    available_at: slot.startsWith('2026-12-01') ? '2026-12-01T12:10:00Z' : '2026-12-04T11:55:00Z',
    total_rows: 100,
    regional_rows: 1,
  });
  return {
    schema_version: '1.0',
    data_origin: 'external',
    generated_at: windowEnd,
    as_of: windowEnd,
    last_attempt_at: '2026-12-04T11:55:00Z',
    last_successful_at: '2026-12-04T11:55:00Z',
    geometry_sha256: legacy.geometry_sha256,
    municipalities: legacy.municipalities,
    window_start: windowStart,
    window_end: windowEnd,
    coverage: {
      start: '2026-12-01T12:10:00Z',
      end: '2026-12-04T11:50:00Z',
      expected_batches: 4320,
      covered_batches: 3,
      gaps: 4317,
    },
    batches: [batch('2026-12-04T11:50:00Z'), batch('2026-12-04T11:40:00Z'), batch('2026-12-01T12:10:00Z')],
    detections: [base],
  };
}

describe('recent INPE windows', () => {
  it('validates the real artifact generated from the local INPE SQLite archive', () => {
    const parsed = parseRecentSnapshot(published);
    expect(parsed.data_origin).toBe('external');
    expect(parsed.coverage.covered_batches).toBe(parsed.batches.length);
    expect(parsed.coverage.expected_batches).toBe(4320);
  });

  it('validates a bounded artifact and retains provenance for repeated observations', () => {
    const fixture = recentFixture();
    fixture.detections[0].source_refs.push({
      slot: fixture.batches[1].slot,
      source_url: fixture.batches[1].source_url,
      sha256: fixture.batches[1].sha256,
      available_at: fixture.batches[1].available_at,
    });
    expect(recentWindowSchema.parse(fixture).detections[0].source_refs).toHaveLength(2);
    expect(recentWindowSchema.safeParse({ ...fixture, coverage: { ...fixture.coverage, gaps: 0 } }).success).toBe(false);
  });

  it('keeps map, list, and export input on the same selected passage window', () => {
    const parsed = parseRecentSnapshot(recentFixture());
    expect(selectRecentDetections(parsed, 24, '', 'all', new Map())).toHaveLength(0);
    expect(selectRecentDetections(parsed, 168, '', 'all', new Map()).map((item) => item.id)).toEqual([base.id]);
    expect(selectRecentDetections(parsed, 720, '5008305', 'all', new Map())).toHaveLength(0);
  });

  it('reports partial coverage instead of treating uncollected slots as zeros', () => {
    const parsed = parseRecentSnapshot(recentFixture());
    expect(recentCoverage(parsed, 168, Date.parse('2026-12-04T12:00:00Z'))).toMatchObject({
      state: 'partial', coveredBatches: 3, expectedBatches: 168 * 6,
    });
    expect(recentCoverage(parsed, 168, Date.parse('2026-12-04T13:00:00Z')).state).toBe('stale');
    expect(recentCoverage(null, 168, Date.now()).state).toBe('unavailable');
  });

  it('distinguishes a zero in a fully covered recut from a partial interval', () => {
    const fixture = recentFixture();
    const anchor = Date.parse(fixture.as_of);
    fixture.detections = [];
    fixture.batches = Array.from({ length: 4320 }, (_, index) => {
      const slot = new Date(anchor - index * 600_000).toISOString();
      return {
        slot,
        source_url: sourceUrl(slot),
        sha256: legacy.batches[0].sha256,
        available_at: fixture.last_successful_at!,
        total_rows: 0,
        regional_rows: 0,
      };
    });
    fixture.coverage = {
      start: fixture.batches.at(-1)!.slot,
      end: fixture.batches[0].slot,
      expected_batches: 4320,
      covered_batches: 4320,
      gaps: 0,
    };
    const parsed = parseRecentSnapshot(fixture);
    expect(recentCoverage(parsed, 168, Date.parse(parsed.as_of))).toMatchObject({
      state: 'complete', coveredBatches: 168 * 6, expectedBatches: 168 * 6,
    });
    expect(selectRecentDetections(parsed, 168, '', 'all', new Map())).toHaveLength(0);
  });
});
