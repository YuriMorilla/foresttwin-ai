// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import {
  appendInspection, INSPECTION_PREFIX, readInspections, reviseInspection,
} from '../../../src/features/twin/inspectionStorage';
import { compareInspections } from '../../../src/features/twin/inspections';

const valid = {
  zone: 'B', observedOn: '2026-02-01', inspector: 'Pessoa',
  sample: 'B-01', coverage: 'Fileiras 1–4', inspected: 40, alive: 0,
};
afterEach(() => localStorage.clear());

it('acrescenta registros locais e preserva cada entrada anterior', () => {
  const first = appendInspection(localStorage, valid);
  const second = appendInspection(localStorage, { ...valid, observedOn: '2026-02-03', alive: 34 });
  expect(readInspections(localStorage).records).toEqual([first, second]);
  expect(first.data_origin).toBe('user_reported');
});

it('valida antes de gravar e conserva um registro anterior ilegível', () => {
  localStorage.setItem(INSPECTION_PREFIX + 'corrupto', '{');
  expect(() => appendInspection(localStorage, { ...valid, alive: 41 })).toThrow();
  expect(localStorage.length).toBe(1);
  const saved = appendInspection(localStorage, valid);
  expect(readInspections(localStorage)).toEqual({ records: [saved], unreadable: 1 });
  expect(localStorage.getItem(INSPECTION_PREFIX + 'corrupto')).toBe('{');
});

it('rejeita data futura e reenvio idêntico', () => {
  expect(() => appendInspection(localStorage, { ...valid, observedOn: '2099-01-01' })).toThrow(/futura/);
  appendInspection(localStorage, valid);
  expect(() => appendInspection(localStorage, { ...valid, sample: ' B-01 ' })).toThrow(/idêntica/);
  expect(readInspections(localStorage).records).toHaveLength(1);
});

it('compara apenas a revisão corrente e mantém o original para consulta', () => {
  appendInspection(localStorage, { ...valid, alive: 38 });
  const previous = appendInspection(localStorage, { ...valid, observedOn: '2026-02-08', alive: 34 });
  const corrected = reviseInspection(localStorage, previous.id, { ...previous, alive: 36 });
  const { records } = readInspections(localStorage);
  expect(records).toContainEqual(previous);
  expect(corrected.revises).toBe(previous.id);
  expect(corrected.recordedAt).toBeTruthy();
  expect(compareInspections(records, 'B', 'user_reported')).toMatchObject({ delta: -5, latest: corrected });
  expect(() => reviseInspection(localStorage, previous.id, { ...previous, alive: 35 })).toThrow(/já foi corrigida/);
});
