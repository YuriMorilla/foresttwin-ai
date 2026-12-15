import { describe, expect, it } from 'vitest';
import {
  exposureLevel, greedyPlan, recompute, scenarioRows, type PlanAction,
} from '../../../src/features/decision/plan';

const ACTIONS: PlanAction[] = [
  { id: 'aceiro', label: 'Aceiro', kind: 'per_cell', effectiveness: 0.5, cost_brl: 10 },
  { id: 'ronda', label: 'Ronda', kind: 'per_cell', effectiveness: 0.2, cost_brl: 2 },
  { id: 'torre', label: 'Torre', kind: 'tower', effectiveness: 0.3, cost_brl: 15, radius_m: 2000 },
];
const COLS = [0, 1, 50, 51];
const ROWS = [0, 0, 0, 0];

describe('greedy plan in the browser', () => {
  it('matches the Python toy case and stays within budget', () => {
    const plan = greedyPlan([100, 80, 60, 10], COLS, ROWS, ACTIONS, 30, [0, 2], 1000);
    expect(plan.cost).toBeLessThanOrEqual(30);
    expect(plan.reduction).toBeCloseTo(120);
    expect(plan.cellActions.map(([c, a]) => `${c}:${a}`).sort()).toEqual(['0:aceiro', '1:aceiro', '2:aceiro']);
  });

  it('skips cells with unknown exposure and spends nothing with no budget', () => {
    const plan = greedyPlan([null, 80, 60, 10], COLS, ROWS, ACTIONS, 0, [0], 1000);
    expect(plan).toMatchObject({ cost: 0, reduction: 0, cellActions: [], towers: [] });
    const some = greedyPlan([null, 80, 60, 10], COLS, ROWS, ACTIONS, 12, [0], 1000);
    expect(some.cellActions.some(([c]) => c === 0)).toBe(false);
  });
});

describe('recomputing with edited assumptions', () => {
  it('rescales value and exposure linearly and keeps unknowns unknown', () => {
    const base = { volume_m3_ha: 100, price_brl_m3: 100, loss_fraction: 1 };
    const out = recompute([1000, 2000], [100, null], base, { ...base, price_brl_m3: 200, loss_fraction: 0.5 });
    expect(out.value).toEqual([2000, 4000]);
    expect(out.exposure).toEqual([100, null]);
  });
});

describe('exposure levels and scenario rows', () => {
  it('bins R$ exposure into five levels, unknown as zero level', () => {
    expect(exposureLevel(null)).toBe(0);
    expect(exposureLevel(50)).toBe(1);
    expect(exposureLevel(5_000_000)).toBe(5);
  });

  it('orders scenarios by budget and reports the share of exposure removed', () => {
    const rows = scenarioRows([
      { source: 'model', budget_factor: 1, budget_brl: 100, cost_brl: 90, reduction_brl: 10, reduction_share: 0.1, greedy_reduction_brl: 9, solver_status: 'Optimal', cells_by_action: { aceiro: 1 }, towers: [], cell_actions: [[0, 'aceiro']] },
      { source: 'model', budget_factor: 0.8, budget_brl: 80, cost_brl: 80, reduction_brl: 8, reduction_share: 0.08, greedy_reduction_brl: 8, solver_status: 'Optimal', cells_by_action: { aceiro: 1 }, towers: [], cell_actions: [[0, 'aceiro']] },
      { source: 'calendar', budget_factor: 1, budget_brl: 100, cost_brl: 100, reduction_brl: 5, reduction_share: 0.05, greedy_reduction_brl: 5, solver_status: 'Optimal', cells_by_action: {}, towers: [], cell_actions: [] },
    ], 'model');
    expect(rows.map((r) => r.budget_factor)).toEqual([0.8, 1]);
    expect(rows[1].label).toBe('Orçamento base');
    expect(rows[0].label).toBe('Orçamento −20%');
  });
});

describe('grouping chosen actions for display', () => {
  it('gives one row per tower (cells assigned to the nearest built tower) and one per cell action', async () => {
    const { groupActions } = await import('../../../src/features/decision/plan');
    const rows = groupActions(
      [[0, 'torre'], [1, 'torre'], [3, 'aceiro']], [100, 80, 60, 10], [0], COLS, ROWS, 1000, ACTIONS,
    );
    expect(rows).toEqual([
      { kind: 'tower', action: 'Torre', site: 0, cells: 2, reduction: 54 },
      { kind: 'cell', action: 'Aceiro', site: 3, cells: 1, reduction: 5 },
    ]);
  });
});
