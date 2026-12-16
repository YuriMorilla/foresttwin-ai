// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  addOccurrence,
  casesToOccurrences,
  matchDetection,
  OCCURRENCE_PREFIX,
  occurrencesCsv,
  parseOccurrencesCsv,
  readOccurrences,
  removeOccurrence,
} from '../../../src/features/decision/occurrences';
import type { CaseMap } from '../../../src/features/live/localCases';

const VALID = {
  date: '2025-08-20',
  latitude: -20.75,
  longitude: -51.7,
  municipality: 'Três Lagoas',
  cause: 'queima_agricola',
  area_ha: 12.5,
  source: 'Brigada da fazenda',
  note: 'Fogo em aceiro',
  detection_id: '',
};

describe('field occurrence register', () => {
  beforeEach(() => localStorage.clear());

  it('stores a validated field report and reads it back', () => {
    const saved = addOccurrence(localStorage, VALID);
    expect(saved.origin).toBe('field_report');
    const { records, unreadable } = readOccurrences(localStorage);
    expect(unreadable).toBe(0);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ cause: 'queima_agricola', area_ha: 12.5, detection_id: null });
  });

  it('refuses future dates, points outside Mato Grosso do Sul and an empty source', () => {
    expect(() => addOccurrence(localStorage, { ...VALID, date: '2999-01-01' })).toThrow(/futura/);
    expect(() => addOccurrence(localStorage, { ...VALID, latitude: -10 })).toThrow(/Mato Grosso do Sul/);
    expect(() => addOccurrence(localStorage, { ...VALID, source: ' ' })).toThrow(/fonte/);
  });

  it('keeps an unknown area as null, never zero', () => {
    const saved = addOccurrence(localStorage, { ...VALID, area_ha: null });
    expect(saved.area_ha).toBeNull();
    expect(() => addOccurrence(localStorage, { ...VALID, area_ha: 0, note: 'outro' })).toThrow(/área/);
  });

  it('refuses an identical report and skips unreadable entries', () => {
    addOccurrence(localStorage, VALID);
    expect(() => addOccurrence(localStorage, VALID)).toThrow(/idêntica/);
    localStorage.setItem(`${OCCURRENCE_PREFIX}broken`, '{');
    expect(readOccurrences(localStorage)).toMatchObject({ unreadable: 1 });
  });

  it('removes one report by id', () => {
    const saved = addOccurrence(localStorage, VALID);
    removeOccurrence(localStorage, saved.id);
    expect(readOccurrences(localStorage).records).toHaveLength(0);
  });
});

describe('CSV', () => {
  beforeEach(() => localStorage.clear());

  it('round-trips through export and import, formula-looking text included', () => {
    const saved = addOccurrence(localStorage, { ...VALID, note: '=HYPERLINK("x")', source: 'Brigada; "norte"' });
    const csv = occurrencesCsv([saved]);
    expect(csv.split('\r\n')[0]).toBe('\ufeffdata,latitude,longitude,municipio,causa,area_ha,fonte,observacao,id_deteccao');
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    const { rows, errors } = parseOccurrencesCsv(csv);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ note: '=HYPERLINK("x")', source: 'Brigada; "norte"', area_ha: 12.5 });
  });

  it('accepts semicolons with decimal commas, cause labels and an empty area', () => {
    const text = 'data;latitude;longitude;municipio;causa;area_ha;fonte;observacao;id_deteccao\n'
      + '2025-09-01;-20,5;-52,1;Selvíria;Raio;;Corpo de Bombeiros;;\n';
    const { rows, errors } = parseOccurrencesCsv(text);
    expect(errors).toEqual([]);
    expect(rows).toEqual([expect.objectContaining({ latitude: -20.5, longitude: -52.1, cause: 'raio', area_ha: null })]);
  });

  it('reports bad rows by line without dropping good ones', () => {
    const text = 'data,latitude,longitude,municipio,causa,area_ha,fonte,observacao,id_deteccao\n'
      + '2025-09-01,-20.5,-52.1,,desconhecida,,Brigada,,\n'
      + '01/09/2025,-20.5,-52.1,,desconhecida,,Brigada,,\n'
      + '2025-09-02,-20.5,-52.1,,vulcão,,Brigada,,\n';
    const { rows, errors } = parseOccurrencesCsv(text);
    expect(rows).toHaveLength(1);
    expect(errors.map((e) => e.line)).toEqual([3, 4]);
  });

  it('refuses a file whose header does not match', () => {
    expect(parseOccurrencesCsv('a,b\n1,2').errors[0]).toMatchObject({ line: 1 });
  });
});

describe('field validation helpers', () => {
  it('pairs a report with the nearest orbital detection within 2 km and 24 h', () => {
    const detections = [
      { id: 'far', latitude: -20.9, longitude: -51.7, observed_at: '2025-08-20T17:00:00Z' },
      { id: 'near', latitude: -20.755, longitude: -51.7, observed_at: '2025-08-20T17:00:00Z' },
      { id: 'late', latitude: -20.75, longitude: -51.7, observed_at: '2025-08-23T17:00:00Z' },
    ];
    const match = matchDetection({ date: '2025-08-20', latitude: -20.75, longitude: -51.7 }, detections);
    expect(match?.detection.id).toBe('near');
    expect(match?.distance_km).toBeCloseTo(0.56, 1);
    expect(matchDetection({ date: '2025-08-25', latitude: -20.75, longitude: -51.7 }, detections)).toBeNull();
  });

  it('turns reported local cases into draft occurrences with unknown cause and area', () => {
    const cases: CaseMap = new Map([[
      'a'.repeat(64),
      {
        id: 'a'.repeat(64),
        state: 'Encerrada',
        evidence: {
          id: 'a'.repeat(64), municipality_name: 'Inocência', latitude: -19.7, longitude: -51.9,
          observed_at: '2025-08-20T02:30:00Z',
        } as never,
        history: [{
          action: 'closed', detection_id: 'a'.repeat(64), at: '2025-08-21T10:00:00Z',
          actor: 'Ana', note: 'Brigada confirmou', outcome: 'Ocorrência relatada',
        }],
      },
    ]]);
    expect(casesToOccurrences(cases)).toEqual([expect.objectContaining({
      date: '2025-08-19', cause: 'desconhecida', area_ha: null, source: 'Ana (diário local)',
      detection_id: 'a'.repeat(64), municipality: 'Inocência',
    })]);
  });
});
