import { describe, expect, it } from 'vitest';
import {
  compareInspections, inspectionInput, observedSurvival, type Inspection,
} from '../../../src/features/twin/inspections';

const first: Inspection = {
  id: 'one', data_origin: 'simulated', zone: 'A', observedOn: '2026-02-01',
  inspector: 'Equipe virtual', sample: 'A-01', coverage: 'Fileiras 1–4',
  inspected: 40, alive: 38, note: '',
};
const second: Inspection = { ...first, id: 'two', observedOn: '2026-02-08', alive: 34 };

describe('comparação de vistorias de pegamento', () => {
  it('ordena por observação e calcula a queda em pontos percentuais', () => {
    expect(observedSurvival(first)).toBe(95);
    expect(observedSurvival(second)).toBe(85);
    expect(compareInspections([second, first], 'A', 'simulated')).toMatchObject({
      state: 'revisit', delta: -10, previous: first, latest: second,
    });
  });

  it('distingue falta de vistoria, um único registro e contagens estáveis', () => {
    expect(compareInspections([], 'C', 'simulated').state).toBe('missing');
    expect(compareInspections([first], 'A', 'simulated')).toMatchObject({ state: 'unpaired', delta: null });
    const stable = [first, second].map((row) => ({ ...row, zone: 'B' as const, alive: 36 }));
    expect(compareInspections(stable, 'B', 'simulated')).toMatchObject({ state: 'no-decline', delta: 0 });
    expect(compareInspections(stable, 'C', 'simulated').latest).toBeNull();
  });

  it.each([
    [{ sample: 'Outra' }, 'sample'],
    [{ inspected: 45 }, 'denominator'],
    [{ coverage: 'Trecho ampliado' }, 'coverage'],
    [{ observedOn: first.observedOn }, 'date'],
  ])('preserva as duas observações quando há incompatibilidade %j', (change, reason) => {
    const result = compareInspections([first, { ...second, ...change }], 'A', 'simulated');
    expect(result).toMatchObject({ state: 'unpaired', delta: null, reason });
    expect(result.history).toHaveLength(2);
    expect(result.previous).not.toBeNull();
  });

  it('separa relatos locais dos exemplos e das outras zonas', () => {
    const local = { ...second, data_origin: 'user_reported' as const };
    const other = { ...second, zone: 'B' as const };
    expect(compareInspections([first, local, other], 'A', 'simulated')).toMatchObject({
      state: 'unpaired', latest: first, previous: null,
    });
  });
});

describe('validação dos campos', () => {
  it.each([
    { inspected: 0 }, { alive: -1 }, { inspected: 1.5 }, { alive: 42 },
    { alive: 34.5 }, { alive: '' }, { alive: null }, { observedOn: '2026-02-30' },
    { inspector: ' ' }, { sample: '' }, { coverage: '' },
  ])('rejeita campos inválidos %j', (change) => {
    expect(inspectionInput.safeParse({ ...first, ...change }).success).toBe(false);
  });

  it('preserva um zero realmente observado e aceita nota omitida', () => {
    const value = inspectionInput.parse({ ...first, alive: 0, note: undefined });
    expect(value.note).toBe('');
    expect(observedSurvival(value)).toBe(0);
  });
});
