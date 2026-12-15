"""Build public/decision/plan.json: value, exposure and the chosen actions per budget scenario.

Run after the cell training (it reads public/cells/grid.json and season-2025.json):

    uv run --project research --locked python -m foresttwin_study.decision.build --repo-root .
"""

from __future__ import annotations

import argparse
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

import numpy as np

from ..export import atomic_json
from .plan import Action, Assumptions, cell_values, exposure_brl, greedy_plan, optimize

ASSUMPTIONS = Path(__file__).with_name('assumptions.json')
PLAN_VERSION = 'decision-plan-v1'
SOURCES = {
    'model': 'Modelo por célula (conjunto exportado)',
    'calendar': 'Referência de calendário + município',
}


def load_actions(document: dict) -> list[Action]:
    return [
        Action(
            id=a['id'],
            label=a['label'],
            effectiveness=float(a['effectiveness']),
            cost_brl=float(a['cost_brl']),
            kind=a['kind'],
            radius_m=float(a.get('radius_m') or 0),
        )
        for a in document['actions']
    ]


def cell_col_row(cell_ids: list[str]) -> tuple[np.ndarray, np.ndarray]:
    """`c1000-<col>-<row>`: column and row in grid units of the UTM 22S grid."""
    parts = [cid.split('-') for cid in cell_ids]
    return np.array([int(p[1]) for p in parts]), np.array([int(p[2]) for p in parts])


def tower_sites(cols, rows, fraction, spacing: int) -> list[int]:
    """One candidate site per spacing×spacing block: its cell with the most plantation."""
    best: dict[tuple[int, int], int] = {}
    for i, (c, r) in enumerate(zip(cols, rows)):
        key = (int(c) // spacing, int(r) // spacing)
        if key not in best or fraction[i] > fraction[best[key]]:
            best[key] = i
    return sorted(best.values())


def _sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def build(root: Path, assumptions_path: Path = ASSUMPTIONS) -> dict:
    grid_path = root / 'public/cells/grid.json'
    season_path = root / 'public/cells/season-2025.json'
    grid = json.loads(grid_path.read_text(encoding='utf8'))
    season = json.loads(season_path.read_text(encoding='utf8'))
    doc = json.loads(assumptions_path.read_text(encoding='utf8'))
    size_m = int(grid['cell_size_m'])
    fraction = np.array(grid['plantation_fraction_2025'], dtype=float)
    cols, rows = cell_col_row(grid['cell_id'])
    a = Assumptions(
        volume_m3_ha=float(doc['volume_m3_ha']['value']),
        price_brl_m3=float(doc['price_brl_m3']['value']),
        loss_fraction=float(doc['loss_fraction']['value']),
    )
    value = cell_values(fraction, float(doc['cell_area_ha']), a)
    actions = load_actions(doc)
    sites = tower_sites(cols, rows, fraction, int(doc['tower_site_spacing_km']) * 1000 // size_m)
    exposures = {
        source: exposure_brl(
            np.array([np.nan if v is None else v for v in season[f'chance_{source}']], dtype=float),
            value,
            a.loss_fraction,
        )
        for source in SOURCES
    }
    scenarios = []
    for source, exposure in exposures.items():
        total = float(np.nansum(exposure))
        for factor in doc['budget_scenarios']:
            budget = float(doc['budget_brl']) * float(factor)
            best = optimize(exposure, cols, rows, actions, budget, sites, cell_size_m=size_m)
            greedy = greedy_plan(exposure, cols, rows, actions, budget, sites, cell_size_m=size_m)
            counts = {act.id: 0 for act in actions}
            for _, act in best['cell_actions']:
                counts[act] += 1
            scenarios.append(
                {
                    'source': source,
                    'budget_factor': factor,
                    'budget_brl': round(budget, 2),
                    'cost_brl': round(best['cost'], 2),
                    'reduction_brl': round(best['reduction'], 2),
                    'reduction_share': None if total <= 0 else round(best['reduction'] / total, 6),
                    'greedy_reduction_brl': round(greedy['reduction'], 2),
                    'solver_status': best.get('status'),
                    'cells_by_action': counts,
                    'towers': best['towers'],
                    'cell_actions': [[c, act] for c, act in best['cell_actions']],
                }
            )
    plan = {
        'schema_version': '1.0',
        'plan_version': PLAN_VERSION,
        'generated_at': datetime.now(UTC).isoformat(),
        'kind': 'estimativa/hipótese',
        'model_version': season['model_version'],
        'chance_definition': season['definition'],
        'inputs': {
            'grid_sha256': _sha(grid_path),
            'season_sha256': _sha(season_path),
            'assumptions_sha256': _sha(assumptions_path),
        },
        'assumptions': doc,
        'sources': SOURCES,
        'value_brl': [round(float(v), 2) for v in value],
        'exposure_brl': {
            s: [None if not np.isfinite(v) else round(float(v), 2) for v in e] for s, e in exposures.items()
        },
        'totals': {
            'value_brl': round(float(value.sum()), 2),
            **{f'exposure_{s}_brl': round(float(np.nansum(e)), 2) for s, e in exposures.items()},
            'cells_without_chance': {s: int(np.sum(~np.isfinite(e))) for s, e in exposures.items()},
            # Calibration check of the annual chance: cells expected vs observed with a detection in 2025.
            'expected_cells_with_detection': {
                s: round(float(np.nansum([np.nan if v is None else v for v in season[f'chance_{s}']])), 1)
                for s in SOURCES
            },
            'observed_cells_with_detection_2025': int(sum(1 for v in season.get('observed_any', []) if v == 1)),
        },
        'tower_sites': sites,
        'scenarios': scenarios,
        'limitations': [
            'Valores, exposição e efetividade são estimativas ou hipóteses, não dados. Prioridades são apoio à decisão, não ordens operacionais.',
            'A chance anual vem do modelo por célula, que não superou a referência de calendário no teste 2025.',
            'Detecção orbital não é incêndio confirmado nem dano; a fração de perda de 100% é um limite superior.',
            'Efetividades da literatura vêm de outros biomas e métodos; custos são exemplos sem fonte.',
            'Uma célula recebe no máximo um efeito; efeitos de ações combinadas não são somados.',
        ],
    }
    out = root / 'public/decision/plan.json'
    atomic_json(plan, out)
    return plan


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    args = parser.parse_args()
    plan = build(args.repo_root.resolve())
    summary = [
        {
            k: s[k]
            for k in ('source', 'budget_factor', 'cost_brl', 'reduction_brl', 'greedy_reduction_brl', 'solver_status')
        }
        for s in plan['scenarios']
    ]
    print(json.dumps({'totals': plan['totals'], 'scenarios': summary}, ensure_ascii=False, indent=1))


if __name__ == '__main__':
    main()
