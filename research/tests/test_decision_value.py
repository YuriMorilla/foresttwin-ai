import math

import numpy as np
import pytest

from foresttwin_study.decision.plan import (
    Action,
    Assumptions,
    cell_values,
    greedy_plan,
    optimize,
    tower_coverage,
)
from foresttwin_study.decision.season import annual_chance


def test_annual_chance_corrects_for_overlapping_72h_windows():
    # Three days at p=0.1: each detection is counted by about three overlapping windows.
    day = np.array([0, 1, 2, 0, 1])
    cell = np.array([0, 0, 0, 1, 1])
    p = np.array([0.1, 0.1, 0.1, 0.0, 0.0])
    chance, days = annual_chance(cell, day, p, n_cells=3)
    assert chance[0] == pytest.approx(1 - 0.9 ** (3 / 3))
    assert chance[1] == 0.0
    assert math.isnan(chance[2]) and days.tolist() == [3, 2, 0]


def test_value_is_hectares_times_volume_times_price():
    a = Assumptions(volume_m3_ha=120.0, price_brl_m3=100.0, loss_fraction=1.0)
    values = cell_values(np.array([0.5, 0.0]), cell_area_ha=100.0, assumptions=a)
    assert values.tolist() == [600_000.0, 0.0]


def test_tower_coverage_uses_metres_not_degrees():
    cols = np.array([0, 3, 20])
    rows = np.array([0, 4, 0])
    covered = tower_coverage(cols, rows, sites=[0], radius_m=5_000, cell_size_m=1_000)
    assert covered == [[0, 1]]  # (3, 4) km is exactly 5 km away; (20, 0) is out


def _toy():
    exposure = np.array([100.0, 80.0, 60.0, 10.0])
    cols = np.array([0, 1, 50, 51])
    rows = np.zeros(4, dtype=int)
    actions = (
        Action('aceiro', 'Aceiro', 0.5, 10.0, 'per_cell'),
        Action('ronda', 'Ronda', 0.2, 2.0, 'per_cell'),
        Action('torre', 'Torre', 0.3, 15.0, 'tower', radius_m=2_000),
    )
    return exposure, cols, rows, actions


def test_optimizer_respects_budget_and_one_effect_per_cell():
    exposure, cols, rows, actions = _toy()
    plan = optimize(exposure, cols, rows, actions, budget=30.0, tower_sites=[0, 2])
    assert plan['cost'] <= 30.0 + 1e-9
    cells = [c for c, _ in plan['cell_actions']]
    assert len(cells) == len(set(cells))
    # By hand: aceiro on cells 0, 1 and 2 costs exactly 30 and removes 50 + 40 + 30 = 120;
    # the tower over cells 0-1 (54 for 15) or rondas (0.2 each) do worse within 30.
    assert plan['reduction'] == pytest.approx(120.0)
    assert sorted(plan['cell_actions']) == [(0, 'aceiro'), (1, 'aceiro'), (2, 'aceiro')]


def test_greedy_is_feasible_and_close_to_optimal():
    exposure, cols, rows, actions = _toy()
    best = optimize(exposure, cols, rows, actions, budget=30.0, tower_sites=[0, 2])
    greedy = greedy_plan(exposure, cols, rows, actions, budget=30.0, tower_sites=[0, 2])
    assert greedy['cost'] <= 30.0 + 1e-9
    assert greedy['reduction'] <= best['reduction'] + 1e-9
    assert greedy['reduction'] >= 0.8 * best['reduction']


def test_zero_budget_selects_nothing():
    exposure, cols, rows, actions = _toy()
    plan = optimize(exposure, cols, rows, actions, budget=0.0, tower_sites=[0])
    assert plan['reduction'] == 0 and plan['cell_actions'] == [] and plan['towers'] == []


def test_unknown_chance_never_becomes_zero_exposure():
    from foresttwin_study.decision.plan import exposure_brl

    exposure = exposure_brl(np.array([0.1, np.nan]), np.array([1000.0, 1000.0]), loss_fraction=0.5)
    assert exposure[0] == pytest.approx(50.0) and math.isnan(exposure[1])


def test_build_writes_plan_with_every_number_labelled(tmp_path):
    import json

    from foresttwin_study.decision.build import build

    (tmp_path / 'public/cells').mkdir(parents=True)
    grid = {
        'cell_size_m': 1000,
        'cell_id': ['c1000-0-0', 'c1000-1-0', 'c1000-40-0'],
        'plantation_fraction_2025': [0.5, 0.2, 0.9],
        'codes': ['5008305'],
        'municipality': [0, 0, 0],
    }
    season = {
        'model_version': 'cell-orbital-72h-v1',
        'definition': 'x',
        'chance_model': [0.01, None, 0.002],
        'chance_calendar': [0.004, 0.004, 0.004],
        'observed_any': [1, 0, -1],
    }
    (tmp_path / 'public/cells/grid.json').write_text(json.dumps(grid), encoding='utf8')
    (tmp_path / 'public/cells/season-2025.json').write_text(json.dumps(season), encoding='utf8')
    plan = build(tmp_path)
    assert plan['kind'] == 'estimativa/hipótese'
    assert plan['exposure_brl']['model'][1] is None  # unknown chance is not zero
    assert plan['totals']['cells_without_chance'] == {'model': 1, 'calendar': 0}
    assert plan['totals']['expected_cells_with_detection'] == {'model': 0.0, 'calendar': 0.0}
    assert plan['totals']['observed_cells_with_detection_2025'] == 1
    assert {s['budget_factor'] for s in plan['scenarios']} == {0.6, 0.8, 1.0, 1.2}
    for scenario in plan['scenarios']:
        assert scenario['cost_brl'] <= scenario['budget_brl'] + 1e-6
        assert scenario['greedy_reduction_brl'] <= scenario['reduction_brl'] + 1e-6
    saved = json.loads((tmp_path / 'public/decision/plan.json').read_text(encoding='utf8'))
    assert saved['assumptions']['price_brl_m3']['source'].startswith('IBGE')
    assert all(a['effectiveness_kind'] == 'hipotese' for a in saved['assumptions']['actions'])
