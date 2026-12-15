import { z } from 'zod';
import type { CellLayer } from '../study/mapLayers';
import { square, type CellGrid } from './cellRisk';

/**
 * public/decision/plan.json (research/foresttwin_study/decision/build.py): value, exposure and
 * the actions chosen per budget scenario. Every number is an estimate or a hypothesis.
 */
const assumption = z.object({
  value: z.number().nonnegative(),
  kind: z.enum(['estimativa', 'hipotese']),
  label: z.string(),
  unit: z.string(),
  source: z.string().nullable(),
  url: z.string().url().optional(),
  note: z.string(),
});
const action = z.object({
  id: z.string(),
  label: z.string(),
  kind: z.enum(['per_cell', 'tower']),
  effectiveness: z.number().min(0).max(1),
  effectiveness_kind: z.enum(['estimativa', 'hipotese']),
  cost_brl: z.number().nonnegative(),
  cost_unit: z.string(),
  radius_m: z.number().positive().optional(),
  reference: z.string().nullable(),
  doi: z.string().nullable(),
  note: z.string(),
});
const scenario = z.object({
  source: z.enum(['model', 'calendar']),
  budget_factor: z.number().positive(),
  budget_brl: z.number().nonnegative(),
  cost_brl: z.number().nonnegative(),
  reduction_brl: z.number().nonnegative(),
  reduction_share: z.number().min(0).max(1).nullable(),
  greedy_reduction_brl: z.number().nonnegative(),
  solver_status: z.string().nullable().optional(),
  cells_by_action: z.record(z.string(), z.number().int().nonnegative()),
  towers: z.array(z.number().int().nonnegative()),
  cell_actions: z.array(z.tuple([z.number().int().nonnegative(), z.string()])),
});
export const planSchema = z.object({
  schema_version: z.literal('1.0'),
  plan_version: z.string(),
  generated_at: z.string(),
  kind: z.literal('estimativa/hipótese'),
  model_version: z.string(),
  chance_definition: z.string(),
  inputs: z.object({ grid_sha256: z.string(), season_sha256: z.string(), assumptions_sha256: z.string() }),
  assumptions: z.object({
    cell_area_ha: z.number().positive(),
    volume_m3_ha: assumption,
    price_brl_m3: assumption,
    loss_fraction: assumption,
    actions: z.array(action).min(1),
    costs_note: z.string(),
    budget_brl: z.number().nonnegative(),
    budget_scenarios: z.array(z.number().positive()),
    tower_site_spacing_km: z.number().positive(),
  }),
  sources: z.record(z.string(), z.string()),
  value_brl: z.array(z.number().nonnegative()),
  exposure_brl: z.object({ model: z.array(z.number().nonnegative().nullable()), calendar: z.array(z.number().nonnegative().nullable()) }),
  totals: z.object({
    value_brl: z.number(),
    exposure_model_brl: z.number(),
    exposure_calendar_brl: z.number(),
    cells_without_chance: z.object({ model: z.number().int(), calendar: z.number().int() }),
    expected_cells_with_detection: z.object({ model: z.number(), calendar: z.number() }),
    observed_cells_with_detection_2025: z.number().int().nonnegative(),
  }),
  tower_sites: z.array(z.number().int().nonnegative()),
  scenarios: z.array(scenario).min(1),
  limitations: z.array(z.string()).min(1),
}).superRefine((plan, ctx) => {
  const n = plan.value_brl.length;
  if (plan.exposure_brl.model.length !== n || plan.exposure_brl.calendar.length !== n) {
    ctx.addIssue({ code: 'custom', message: 'Exposição e valor com tamanhos diferentes' });
  }
  for (const s of plan.scenarios) {
    if (s.cost_brl > s.budget_brl + 0.01) ctx.addIssue({ code: 'custom', message: 'Cenário acima do orçamento' });
    if (s.cell_actions.some(([c]) => c >= n) || s.towers.some((t) => t >= n)) {
      ctx.addIssue({ code: 'custom', message: 'Cenário aponta célula fora da grade' });
    }
  }
});
export type Plan = z.infer<typeof planSchema>;
export type Scenario = z.infer<typeof scenario>;
export type Source = Scenario['source'];
export type PlanAction = { id: string; label: string; kind: 'per_cell' | 'tower'; effectiveness: number; cost_brl: number; radius_m?: number };

export function assertPlanGrid(plan: Plan, grid: CellGrid) {
  if (plan.value_brl.length !== grid.cell_id.length) throw new Error('Plano publicado para outra grade de células');
}

export function colRow(cellId: string): [number, number] {
  const [, col, row] = cellId.split('-');
  return [Number(col), Number(row)];
}

export type GreedyResult = { cellActions: [number, string][]; towers: number[]; cost: number; reduction: number };

/** Same heuristic as plan.greedy_plan in Python: best gain per R$ first, a stronger action replaces a weaker one. */
export function greedyPlan(
  exposure: (number | null)[], cols: number[], rows: number[], actions: PlanAction[],
  budget: number, towerSites: number[], cellSizeM: number,
): GreedyResult {
  const e = exposure.map((v) => (v === null || !Number.isFinite(v) ? 0 : v));
  const perCell = actions.filter((a) => a.kind === 'per_cell');
  const tower = actions.find((a) => a.kind === 'tower') ?? null;
  const covers = tower ? towerSites.map((site) => {
    const out: number[] = [];
    const r2 = (tower.radius_m ?? 0) ** 2 + 1e-6;
    for (let c = 0; c < e.length; c++) {
      const dx = (cols[c] - cols[site]) * cellSizeM;
      const dy = (rows[c] - rows[site]) * cellSizeM;
      if (dx * dx + dy * dy <= r2) out.push(c);
    }
    return out;
  }) : [];
  const effect = new Array<number>(e.length).fill(0);
  const paid = new Array<number>(e.length).fill(0);
  const current = new Map<number, string>();
  const built: number[] = [];
  let spent = 0;
  for (;;) {
    let best: { ratio: number; cost: number; kind: 'cell' | 'tower'; target: number; action: PlanAction } | null = null;
    for (const a of perCell) {
      for (let c = 0; c < e.length; c++) {
        const gain = e[c] * Math.max(a.effectiveness - effect[c], 0);
        const extra = a.cost_brl - paid[c];
        if (gain <= 0 || extra <= 0 || spent + extra > budget + 1e-9) continue;
        const ratio = gain / extra;
        if (!best || ratio > best.ratio) best = { ratio, cost: extra, kind: 'cell', target: c, action: a };
      }
    }
    if (tower && spent + tower.cost_brl <= budget + 1e-9) {
      towerSites.forEach((site, i) => {
        if (built.includes(site)) return;
        let gain = 0;
        for (const c of covers[i]) gain += e[c] * Math.max(tower.effectiveness - effect[c], 0);
        const ratio = gain / tower.cost_brl;
        if (gain > 0 && (!best || ratio > best.ratio)) best = { ratio, cost: tower.cost_brl, kind: 'tower', target: site, action: tower };
      });
    }
    if (!best) break;
    spent += best.cost;
    if (best.kind === 'cell') {
      effect[best.target] = best.action.effectiveness;
      paid[best.target] = best.action.cost_brl;
      current.set(best.target, best.action.id);
    } else {
      built.push(best.target);
      for (const c of covers[towerSites.indexOf(best.target)]) {
        if (tower!.effectiveness > effect[c]) {
          effect[c] = tower!.effectiveness;
          paid[c] = 0;
          current.set(c, tower!.id);
        }
      }
    }
  }
  const byId = new Map(actions.map((a) => [a.id, a]));
  let reduction = 0;
  for (const [c, id] of current) reduction += e[c] * (byId.get(id)?.effectiveness ?? 0);
  return {
    cellActions: [...current].sort((a, b) => a[0] - b[0]),
    towers: [...built].sort((a, b) => a - b),
    cost: spent,
    reduction,
  };
}

export type ValueAssumptions = { volume_m3_ha: number; price_brl_m3: number; loss_fraction: number };

/** Value and exposure under edited assumptions: both scale linearly; unknown stays unknown. */
export function recompute(value: number[], exposure: (number | null)[], base: ValueAssumptions, edited: ValueAssumptions) {
  const valueScale = (edited.volume_m3_ha * edited.price_brl_m3) / (base.volume_m3_ha * base.price_brl_m3);
  const exposureScale = valueScale * (edited.loss_fraction / base.loss_fraction);
  return {
    value: value.map((v) => v * valueScale),
    exposure: exposure.map((v) => (v === null ? null : v * exposureScale)),
  };
}

/** R$ per year, fixed bins (upper bounds). */
export const EXPOSURE_BINS = [100, 1_000, 10_000, 100_000, Infinity] as const;
const brlShort = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
export const EXPOSURE_LEGEND = EXPOSURE_BINS.map((upper, i) =>
  i === 0 ? `Nível 1 · menos de ${brlShort(upper)}/ano`
    : i === EXPOSURE_BINS.length - 1 ? `Nível 5 · ${brlShort(EXPOSURE_BINS[i - 1])}/ano ou mais`
      : `Nível ${i + 1} · ${brlShort(EXPOSURE_BINS[i - 1])} a ${brlShort(upper)}/ano`);

export function exposureLevel(v: number | null): number {
  if (v === null || !Number.isFinite(v)) return 0;
  return EXPOSURE_BINS.findIndex((upper) => v < upper) + 1;
}

export function exposureLayer(grid: CellGrid, exposure: (number | null)[]): CellLayer {
  return {
    cells: grid.cell_id.map((id, i) => ({
      id, ring: square(grid.lon[i], grid.lat[i], grid.cell_size_m), level: exposureLevel(exposure[i]),
    })),
    legend: EXPOSURE_LEGEND,
    title: 'Exposição anual estimada (R$) · estimativa/hipótese',
    abstainLabel: 'Sem estimativa de chance',
  };
}

export function scenarioRows(scenarios: Scenario[], source: Source) {
  return scenarios
    .filter((s) => s.source === source)
    .sort((a, b) => a.budget_factor - b.budget_factor)
    .map((s) => ({
      ...s,
      label: s.budget_factor === 1 ? 'Orçamento base'
        : `Orçamento ${s.budget_factor > 1 ? '+' : '−'}${Math.round(Math.abs(s.budget_factor - 1) * 100)}%`,
    }));
}

export const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });

export type ActionRow = { kind: 'tower' | 'cell'; action: string; site: number; cells: number; reduction: number };

/** One row per built tower (covered cells go to the nearest tower) and one per per-cell action, by reduction. */
export function groupActions(
  chosen: [number, string][], exposure: (number | null)[], towers: number[],
  cols: number[], rows: number[], cellSizeM: number, actions: PlanAction[],
): ActionRow[] {
  const byId = new Map(actions.map((a) => [a.id, a]));
  const towerRows = new Map<number, ActionRow>();
  const out: ActionRow[] = [];
  for (const [cell, id] of chosen) {
    const action = byId.get(id);
    if (!action) continue;
    const gain = (exposure[cell] ?? 0) * action.effectiveness;
    if (action.kind === 'tower' && towers.length) {
      let site = towers[0];
      let best = Infinity;
      for (const t of towers) {
        const d = ((cols[cell] - cols[t]) * cellSizeM) ** 2 + ((rows[cell] - rows[t]) * cellSizeM) ** 2;
        if (d < best) { best = d; site = t; }
      }
      const row = towerRows.get(site) ?? { kind: 'tower', action: action.label, site, cells: 0, reduction: 0 };
      row.cells += 1;
      row.reduction += gain;
      towerRows.set(site, row);
    } else {
      out.push({ kind: 'cell', action: action.label, site: cell, cells: 1, reduction: gain });
    }
  }
  return [...towerRows.values(), ...out].sort((a, b) => b.reduction - a.reduction);
}
