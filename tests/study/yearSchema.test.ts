import { describe, expect, it } from 'vitest';
import y2024 from '../../public/study/years/ms-2024.json';
import { parseStudyYear } from '../../src/study/yearSchema';

const clone = () => structuredClone(y2024) as typeof y2024;

describe('yearly map slices', () => {
  it('accepts the published 2024 file and keeps its role and provenance', () => {
    const year = parseStudyYear(y2024);
    expect(year.year).toBe(2024);
    expect(year.role).toBe('excluded');
    expect(year.status).toBe('complete');
    expect(year.model_input).toBe(false);
    expect(year.detections.every((d) => d.kind === 'orbital_unconfirmed')).toBe(true);
  });
  it('rejects a point from another year or outside the coverage', () => {
    const doc = clone();
    doc.detections[0].observed_at = '2023-12-31T17:00:00Z';
    expect(() => parseStudyYear(doc)).toThrow();
    const partial = { ...clone(), coverage: { from: '2024-01-01', through: '2024-01-31' } };
    expect(() => parseStudyYear(partial)).toThrow();
  });
  it('rejects a point whose file is not listed or whose hash differs', () => {
    const doc = clone();
    doc.detections[0].source_id = 'inpe-mensal-202401';
    expect(() => parseStudyYear(doc)).toThrow();
    const other = clone();
    other.detections[0].asset_sha256 = 'b'.repeat(64);
    expect(() => parseStudyYear(other)).toThrow();
  });
  it('rejects points outside the five municipalities and unofficial hosts', () => {
    const doc = clone();
    doc.detections[0].municipality_code = '5002704';
    expect(() => parseStudyYear(doc)).toThrow();
    const host = clone();
    host.sources[0].url = 'https://example.com/focos.zip';
    expect(() => parseStudyYear(host)).toThrow();
  });
  it('only a closed protocol year may be complete', () => {
    expect(() => parseStudyYear({ ...clone(), year: 2026, status: 'complete' })).toThrow();
  });
});
