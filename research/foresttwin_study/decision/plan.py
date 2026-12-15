"""Value, exposure and the choice of prevention actions under a budget.

Every number here is an estimate or a hypothesis, never data:

- value of a cell = plantation hectares x standing volume per hectare (assumption)
  x wood price (IBGE PEVS, cited in the assumptions file);
- exposure = annual chance of an orbital detection in the cell x value x the
  fraction of value lost per detection (assumption; 100 % is an upper bound);
- each action removes a fraction of a cell's exposure (its effectiveness, taken
  from the literature where a number exists, otherwise a stated hypothesis).

A cell receives at most one effect (the strongest action chosen for it). Towers
cover every cell whose centre is within their radius, measured in metres on the
UTM grid. The exact choice is a 0-1 integer programme solved with PuLP/CBC; a
greedy heuristic (the same one the browser uses when assumptions are edited) is
kept for comparison.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pulp


@dataclass(frozen=True)
class Assumptions:
    volume_m3_ha: float
    price_brl_m3: float
    loss_fraction: float = 1.0


@dataclass(frozen=True)
class Action:
    id: str
    label: str
    effectiveness: float  # fraction of the cell's exposure removed
    cost_brl: float  # per cell (per_cell) or per tower (tower)
    kind: str  # 'per_cell' | 'tower'
    radius_m: float = 0.0
    reference: str = ''
    note: str = ''
    extra: dict = field(default_factory=dict)


def cell_values(plantation_fraction: np.ndarray, cell_area_ha: float, assumptions: Assumptions) -> np.ndarray:
    """R$ of standing wood per cell (estimate)."""
    hectares = np.asarray(plantation_fraction, dtype=float) * cell_area_ha
    return hectares * assumptions.volume_m3_ha * assumptions.price_brl_m3


def exposure_brl(chance: np.ndarray, value: np.ndarray, loss_fraction: float) -> np.ndarray:
    """Expected R$ at risk per year; unknown chance stays NaN."""
    return np.asarray(chance, dtype=float) * np.asarray(value, dtype=float) * loss_fraction


def tower_coverage(cols, rows, sites, radius_m: float, cell_size_m: float) -> list[list[int]]:
    """For each candidate site (a cell index), the cells within radius (UTM metres)."""
    x = np.asarray(cols, dtype=float) * cell_size_m
    y = np.asarray(rows, dtype=float) * cell_size_m
    out = []
    for site in sites:
        d2 = (x - x[site]) ** 2 + (y - y[site]) ** 2
        out.append(np.flatnonzero(d2 <= radius_m**2 + 1e-6).tolist())
    return out


def _split(actions):
    per_cell = [a for a in actions if a.kind == 'per_cell']
    towers = [a for a in actions if a.kind == 'tower']
    if len(towers) > 1:
        raise ValueError('at most one tower action')
    return per_cell, (towers[0] if towers else None)


def _summary(exposure, cell_actions, towers, actions, cost):
    by_id = {a.id: a for a in actions}
    effect = {c: by_id[a].effectiveness for c, a in cell_actions}
    reduction = sum(float(exposure[c]) * e for c, e in effect.items())
    return {
        'cell_actions': sorted(cell_actions),
        'towers': sorted(towers),
        'cost': round(float(cost), 6),
        'reduction': float(reduction),
    }


def optimize(exposure, cols, rows, actions, budget: float, tower_sites, cell_size_m: float = 1_000, time_limit_s=120):
    """Exact choice (0-1 programme). Cells with unknown exposure are left out."""
    exposure = np.asarray(exposure, dtype=float)
    per_cell, tower = _split(actions)
    cells = [int(c) for c in np.flatnonzero(np.isfinite(exposure) & (exposure > 0))]
    if budget <= 0 or not cells:
        return _summary(exposure, [], [], actions, 0.0)
    prob = pulp.LpProblem('prevention', pulp.LpMaximize)
    x = {(c, a.id): pulp.LpVariable(f'x_{c}_{a.id}', cat='Binary') for c in cells for a in per_cell}
    covers, y, z = [], {}, {}
    if tower:
        covers = tower_coverage(cols, rows, tower_sites, tower.radius_m, cell_size_m)
        y = {s: pulp.LpVariable(f'y_{s}', cat='Binary') for s in tower_sites}
        covering: dict[int, list[int]] = {}
        for site, covered in zip(tower_sites, covers):
            for c in covered:
                covering.setdefault(c, []).append(site)
        for c in cells:
            if c in covering:
                z[c] = pulp.LpVariable(f'z_{c}', lowBound=0, upBound=1)
                prob += z[c] <= pulp.lpSum(y[s] for s in covering[c])
    objective = pulp.lpSum(float(exposure[c]) * a.effectiveness * x[c, a.id] for c in cells for a in per_cell)
    if tower:
        objective += pulp.lpSum(float(exposure[c]) * tower.effectiveness * z[c] for c in z)
    prob += objective
    for c in cells:
        prob += pulp.lpSum(x[c, a.id] for a in per_cell) + (z[c] if c in z else 0) <= 1
    cost = pulp.lpSum(a.cost_brl * x[c, a.id] for c in cells for a in per_cell)
    if tower:
        cost += pulp.lpSum(tower.cost_brl * y[s] for s in tower_sites)
    prob += cost <= budget
    status = prob.solve(pulp.PULP_CBC_CMD(msg=False, timeLimit=time_limit_s))
    if pulp.LpStatus[status] not in ('Optimal', 'Not Solved'):
        raise RuntimeError(f'optimizer status {pulp.LpStatus[status]}')
    chosen = [(c, a.id) for c in cells for a in per_cell if (x[c, a.id].value() or 0) > 0.5]
    built = [s for s in tower_sites if (y[s].value() or 0) > 0.5] if tower else []
    if tower and built:
        taken = {c for c, _ in chosen}
        for site, covered in zip(tower_sites, covers):
            if site in built:
                chosen += [(c, tower.id) for c in covered if c in z and c not in taken and (z[c].value() or 0) > 0.5]
                taken |= {c for c, _ in chosen}
    total = sum(
        next(a.cost_brl for a in per_cell if a.id == aid) for _, aid in chosen if aid != (tower.id if tower else None)
    )
    total += len(built) * (tower.cost_brl if tower else 0)
    return {**_summary(exposure, chosen, built, actions, total), 'status': pulp.LpStatus[status]}


def greedy_plan(exposure, cols, rows, actions, budget: float, tower_sites, cell_size_m: float = 1_000):
    """Best marginal gain per R$ first; a cell's action may be replaced by a stronger one (refunding the old)."""
    exposure = np.nan_to_num(np.asarray(exposure, dtype=float), nan=0.0)
    per_cell, tower = _split(actions)
    covers = tower_coverage(cols, rows, tower_sites, tower.radius_m, cell_size_m) if tower else []
    effect = np.zeros(len(exposure))
    paid = np.zeros(len(exposure))  # per-cell cost already paid for the current action
    current: dict[int, str] = {}
    built: list[int] = []
    spent = 0.0
    while True:
        best = None  # (ratio, gain, cost, kind, target, action)
        for a in per_cell:
            gains = exposure * np.maximum(a.effectiveness - effect, 0)
            extra = a.cost_brl - paid
            ok = (gains > 0) & (extra > 0) & (spent + extra <= budget + 1e-9)
            if ok.any():
                ratio = np.where(ok, gains / np.where(extra > 0, extra, 1), -1)
                c = int(np.argmax(ratio))
                if best is None or ratio[c] > best[0]:
                    best = (ratio[c], gains[c], extra[c], 'cell', c, a)
        if tower and spent + tower.cost_brl <= budget + 1e-9:
            for site, covered in zip(tower_sites, covers):
                if site in built:
                    continue
                gain = float(np.sum(exposure[covered] * np.maximum(tower.effectiveness - effect[covered], 0)))
                ratio = gain / tower.cost_brl
                if gain > 0 and (best is None or ratio > best[0]):
                    best = (ratio, gain, tower.cost_brl, 'tower', site, tower)
        if best is None:
            break
        _, _, cost, kind, target, action = best
        spent += cost
        if kind == 'cell':
            effect[target] = action.effectiveness
            paid[target] = action.cost_brl
            current[target] = action.id
        else:
            built.append(target)
            for c in covers[tower_sites.index(target)]:
                if tower.effectiveness > effect[c]:
                    effect[c] = tower.effectiveness
                    paid[c] = 0.0  # a tower-covered cell can still be upgraded at full price
                    current[c] = tower.id
    # Per-cell actions superseded by a tower were already paid for; keep the spend honest.
    chosen = list(current.items())
    return _summary(exposure, chosen, built, actions, spent)
