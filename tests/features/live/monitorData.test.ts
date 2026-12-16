import { describe, expect, it } from 'vitest';
import type { CaseMap } from '../../../src/features/live/localCases';
import actual from '../../fixtures/runtime/inpe.json';
import { liveSchema } from '../../../src/features/live/liveSchema';
import {
  detectionsCsv,
  filterDetections,
  type Detection,
} from '../../../src/features/live/monitorData';

const snapshot = liveSchema.parse(actual);
const base = {
  id: 'a'.repeat(64),
  municipality_code: '5000203',
  observed_at: snapshot.as_of,
  available_at: snapshot.as_of,
  ingested_at: snapshot.as_of,
  satellite: 'TEST',
  longitude: -52,
  latitude: -20,
  source_url: snapshot.batches[0].source_url,
  sha256: snapshot.batches[0].sha256,
  kind: 'orbital_unconfirmed',
  data_origin: 'external',
} satisfies Detection;
const old: Detection = {
  ...base,
  id: 'b'.repeat(64),
  municipality_code: '5008305',
  observed_at: new Date(
    Date.parse(snapshot.as_of) - 7 * 3600_000,
  ).toISOString(),
};
const cases: CaseMap = new Map([[base.id, {
  id: base.id, state: 'Em verificação', evidence: null,
  history: [{ detection_id: base.id, at: snapshot.as_of, actor: 'Equipe', note: 'Teste', action: 'reviewed', outcome: 'Ocorrência relatada' }],
}]]);
const values = { ...snapshot, detections: [old, base] };

describe('regional monitor selection', () => {
  it('uses observation time anchored to the snapshot and sorts newest first', () => {
    expect(
      filterDetections(
        values,
        { municipality: '', hours: 0, review: 'all' },
        new Map(),
      ).map((d) => d.id),
    ).toEqual([base.id, old.id]);
    expect(
      filterDetections(
        values,
        { municipality: '', hours: 6, review: 'all' },
        new Map(),
      ),
    ).toEqual([base]);
  });
  it('combines municipality and local-review filters without changing the snapshot', () => {
    expect(
      filterDetections(
        values,
        { municipality: '5008305', hours: 0, review: 'pending' },
        cases,
      ),
    ).toEqual([old]);
    expect(
      filterDetections(
        values,
        { municipality: '5008305', hours: 1, review: 'all' },
        cases,
      ),
    ).toEqual([]);
    expect(
      filterDetections(
        values,
        { municipality: '', hours: 0, review: 'reviewed' },
        cases,
      ),
    ).toEqual([]);
    expect(filterDetections(values, { municipality: '', hours: 0, review: 'pending' }, cases)).toEqual([base, old]);
    expect(values.detections).toEqual([old, base]);
  });
  it('exports selected records with provenance, review and spreadsheet escaping', () => {
    const csv = detectionsCsv([base], { '5000203': '=TEST;"quoted"' }, cases);
    expect(csv).toContain('"\'=TEST;""quoted"""');
    expect(csv).toContain('"-20"');
    expect(csv).toContain(base.source_url);
    expect(csv).toContain('"Em verificação";"Ocorrência relatada"');
    expect(csv).not.toContain(old.id);
    expect(
      detectionsCsv(
        [{ ...base, satellite: '-1+2' }],
        { '5000203': 'Água Clara' },
        new Map(),
      ),
    ).toContain('"\'-1+2"');
  });
});
