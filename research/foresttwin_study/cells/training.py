"""Train and evaluate the cell × day model (ADR0011). Outputs go to public/cells/.

Target: at least one reference-satellite orbital detection (INPE "focos de
referência") inside the cell within (issue, issue + 72 h]. Not a confirmed fire.
Splits are temporal: train 2021–2022, validation 2023, test 2025 (the INPE 2024
archive is not part of this study, as in the municipal forecasts). Every
choice — C, the exported set, the threshold — uses validation only; 2025 is
reported, never used to choose.

Run: uv run --project research --locked python -m foresttwin_study.cells.training --repo-root .
"""

from __future__ import annotations

import argparse
import hashlib
import json
import time
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from sklearn.linear_model import LogisticRegression
from sklearn.preprocessing import StandardScaler

from ..contracts import RawAsset
from ..decision.season import annual_chance, observed_any
from ..export import atomic_json
from ..observations import parse_inpe_archive
from .collect import LABEL_YEARS, study_region, workdir
from .evaluate import Ranked, block_ids, calibration_quantiles, judge, paired_bootstrap
from .features import (
    DETECTION_LAG,
    DRY_DAY_MM,
    FEATURE_NAMES,
    FEATURE_SETS,
    RAIN_LAG_DAYS,
    VEGETATION_LAG,
    VEGETATION_MAX_AGE,
    Sources,
    VegetationLog,
    cell_features,
    cell_labels,
    issue_times,
    local_day,
)
from .grid import DEFAULT_MIN_FRACTION, DEFAULT_SIZE_M, lookup
from .replay import TOP_N as REPLAY_TOP_N
from .replay import replay_days

MODEL_VERSION = 'cell-orbital-72h-v1'
SPLITS = {2021: 'train', 2022: 'train', 2023: 'validation', 2025: 'test'}
C_GRID = (1e-4, 1e-3, 1e-2, 1e-1, 1, 10)
NEGATIVE_SAMPLE = 0.03
SEED = 42
TOP_K = (10, 50)
CANDIDATES = [name for name in FEATURE_SETS if name != 'calendar']
_TO_UTM = Transformer.from_crs(4326, 32722, always_xy=True)

PROTOCOL = {
    'model_version': MODEL_VERSION,
    'unit': 'célula de plantio × dia (emissão à meia-noite local, UTC−4)',
    'target': 'ao menos uma detecção orbital do satélite de referência do INPE dentro da célula em (emissão, emissão+72 h]',
    'target_is_not': 'incêndio confirmado, área queimada ou dano; detecção orbital não confirmada',
    'secondary_label': 'área queimada mapeada no mês (MapBiomas Fogo, mensal) — avaliada à parte, nunca usada no treino',
    'splits': {'train': [2021, 2022], 'validation': [2023], 'test': [2025]},
    'eligibility': 'célula conta no ano Y se a fração de plantio no mapa MapBiomas de Y−1 for ≥ limiar',
    'availability_lags': {
        'rain_days': RAIN_LAG_DAYS,
        'vegetation_hours': VEGETATION_LAG / pd.Timedelta(hours=1),
        'vegetation_max_age_days': VEGETATION_MAX_AGE / pd.Timedelta(days=1),
        'detections_hours': DETECTION_LAG / pd.Timedelta(hours=1),
    },
    'dry_day_threshold_mm': DRY_DAY_MM,
    'selection': 'C e conjunto exportado escolhidos pela AP na validação 2023; teste 2025 só reportado',
    'comparison': 'todos os conjuntos nas mesmas linhas de caso completo; IC 95% por bootstrap pareado em blocos de 14 dias',
    'criterion': 'supera calendário somente se os IC 95% das diferenças de AP e de Brier excluírem zero a favor do conjunto',
    'training_sample': f'todos os positivos e {NEGATIVE_SAMPLE:.0%} dos negativos (semente {SEED}), com peso 1/{NEGATIVE_SAMPLE} nos negativos',
    'test_already_examined': '2025 foi examinado em estudos municipais anteriores; o resultado é exploratório',
}


def _asset(raw: Path, name: str, key: str) -> RawAsset:
    path = raw / name
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    prior = raw / 'weather' / digest / 'manifest.json'
    meta = json.loads(prior.read_text(encoding='utf8')) if prior.exists() else {}
    retrieved = datetime.fromisoformat(meta['retrieved_at']) if 'retrieved_at' in meta else datetime.now(UTC)
    return RawAsset(key, digest, path, retrieved, meta.get('url', ''), {})


def load_detections(root: Path, grid: pd.DataFrame, size_m: int) -> tuple[pd.DataFrame, dict]:
    raw = root / 'research/data/raw'
    rows, hashes = [], {}
    for year in LABEL_YEARS:
        asset = _asset(raw, f'weather-inpe-{year}.zip', f'inpe-{year}')
        hashes[str(year)] = asset.sha256
        rows.extend(parse_inpe_archive(asset)[0])
    frame = pd.DataFrame(
        {
            'observed_at': pd.to_datetime([d.observed_at for d in rows], utc=True),
            'lon': [d.longitude for d in rows],
            'lat': [d.latitude for d in rows],
            'year': [d.source_year for d in rows],
        }
    )
    frame['x'], frame['y'] = _TO_UTM.transform(frame.lon.to_numpy(), frame.lat.to_numpy())
    # Same regional filter as the live collector (points covered by a study municipality),
    # so neighbour counts mean the same thing in training and live.
    region = study_region(root)
    frame = frame[shapely.covers(region, shapely.points(frame.x.to_numpy(), frame.y.to_numpy()))]
    frame['cell'] = lookup(grid, frame.x.to_numpy(), frame.y.to_numpy(), size_m)
    return frame.sort_values('observed_at').reset_index(drop=True), hashes


def load_inputs(root: Path, size_m: int):
    work = workdir(root, size_m)
    grid = pd.read_csv(work / 'grid.csv', dtype={'municipality_code': str})
    rain = pd.read_csv(work / 'rain.csv', index_col=0, parse_dates=True)
    rain.columns = rain.columns.astype(int)
    veg = VegetationLog.build(pd.read_csv(work / 'vegetation.csv'))
    burned = pd.read_csv(work / 'burned.csv')
    sources = json.loads((work / 'sources.json').read_text(encoding='utf8'))
    return grid, rain, veg, burned, sources


def year_sources(grid, year, rain, veg, detections) -> tuple[Sources, np.ndarray]:
    fraction = grid[f'fraction_{year - 1}'].to_numpy()
    eligible = np.flatnonzero(np.nan_to_num(fraction, nan=0.0) >= DEFAULT_MIN_FRACTION)
    cells = grid.iloc[eligible][['x', 'y', 'municipality_code', 'rain_node', 'road_km', 'urban_km']].copy()
    cells['fraction'] = fraction[eligible]
    cells['grid_index'] = eligible
    in_year = detections[detections.year.eq(year)]
    coverage = (pd.Timestamp(f'{year}-01-01T00:00Z'), pd.Timestamp(f'{year}-12-31T23:59:59Z'))
    return Sources(cells.reset_index(drop=True), rain, veg, in_year[['observed_at', 'x', 'y']], coverage), eligible


def build_rows(grid, rain, veg, detections, log):
    """Feature rows for every eligible cell-day; training negatives subsampled."""
    rng = np.random.default_rng(SEED)
    parts, coverage = [], []
    for year, split in SPLITS.items():
        sources, eligible = year_sources(grid, year, rain, veg, detections)
        in_year = detections[detections.year.eq(year)]
        index_of = {g: i for i, g in enumerate(eligible)}
        det_cells = np.array([index_of.get(c, -1) for c in in_year.cell], dtype=np.int64)
        started = time.time()
        n_rows = n_complete = 0
        missing = {name: 0 for name in FEATURE_NAMES}
        for as_of in issue_times(f'{year}-01-01', f'{year}-12-28'):
            f = cell_features(as_of, sources)
            y = cell_labels(as_of, det_cells, in_year.observed_at, len(eligible))
            values = f.to_numpy(np.float32)
            finite = np.isfinite(values)
            complete = finite.all(axis=1)
            n_rows += len(values)
            n_complete += int(complete.sum())
            for j, name in enumerate(FEATURE_NAMES):
                missing[name] += int((~finite[:, j]).sum())
            keep = complete if split != 'train' else complete & ((y == 1) | (rng.random(len(y)) < NEGATIVE_SAMPLE))
            if keep.any():
                parts.append(
                    {
                        'x': values[keep],
                        'y': y[keep],
                        'cell': eligible[keep],
                        'day': np.full(int(keep.sum()), np.datetime64(local_day(as_of).date(), 'D')),
                        'split': split,
                    }
                )
        coverage.append(
            {
                'year': year,
                'split': split,
                'eligible_cells': len(eligible),
                'cell_days': n_rows,
                'complete_cell_days': n_complete,
                'missing_by_feature': missing,
            }
        )
        log(f'{year}: {len(eligible)} cells, {n_rows} cell-days, {n_complete} complete ({time.time() - started:.0f}s)')
    x = np.concatenate([p['x'] for p in parts])
    y = np.concatenate([p['y'] for p in parts]).astype(np.int8)
    cell = np.concatenate([p['cell'] for p in parts])
    day = np.concatenate([p['day'] for p in parts])
    split = np.concatenate([np.full(len(p['y']), p['split']) for p in parts])
    return x, y, cell, day, split, coverage


def fit(x, y, weights, train, val, names):
    columns = [FEATURE_NAMES.index(n) for n in names]
    xs = x[:, columns].astype(np.float64)
    scaler = StandardScaler().fit(xs[train], sample_weight=weights[train])
    scaled_train = scaler.transform(xs[train])
    scaled_val = scaler.transform(xs[val])
    candidates = []
    for c in C_GRID:
        estimator = LogisticRegression(C=c, max_iter=3000, solver='lbfgs', random_state=SEED)
        estimator.fit(scaled_train, y[train], sample_weight=weights[train])
        ap = Ranked(y[val], estimator.predict_proba(scaled_val)[:, 1]).ap()
        candidates.append((ap if ap is not None else -1.0, c, estimator))
    ap, c, estimator = max(candidates, key=lambda item: (item[0], -item[1]))
    selection = {
        'C': c,
        'validation_ap': ap,
        'grid': list(C_GRID),
        'winner_on_grid_edge': c in (C_GRID[0], C_GRID[-1]),
        'candidates': [{'C': v[1], 'validation_ap': v[0]} for v in candidates],
    }
    return columns, scaler, estimator, selection


def predict(x, columns, scaler, estimator, chunk=2_000_000):
    out = np.empty(len(x))
    for start in range(0, len(x), chunk):
        part = scaler.transform(x[start : start + chunk, columns].astype(np.float64))
        out[start : start + chunk] = estimator.predict_proba(part)[:, 1]
    return out


def point_metrics(y, p, threshold):
    r = Ranked(y, p)
    selected = p >= threshold
    tp = int((selected & (y == 1)).sum())
    return {
        'samples': int(len(y)),
        'positives': int(y.sum()),
        'prevalence': float(y.mean()),
        'ap': r.ap(),
        'brier': r.brier(),
        'threshold': float(threshold),
        'selected': int(selected.sum()),
        'precision': tp / int(selected.sum()) if selected.any() else None,
        'recall': tp / int(y.sum()) if y.sum() else None,
        'calibration_quantiles': calibration_quantiles(y, p),
        'mean_probability': float(p.mean()),
    }


def f1_threshold(y, p):
    order = np.argsort(-p, kind='stable')
    tp = np.cumsum(y[order])
    k = np.arange(1, len(y) + 1)
    f1 = 2 * tp / (k + y.sum())
    best = int(np.argmax(f1))
    return float(p[order][best])


def top_k(y, p, day, k):
    frame = pd.DataFrame({'y': y, 'p': p, 'day': day})
    chosen = frame.sort_values('p', ascending=False, kind='stable').groupby('day').head(k)
    days = frame.day.nunique()
    tp = int(chosen.y.sum())
    return {
        'k_cells_per_day': k,
        'days': int(days),
        'selected': int(len(chosen)),
        'true_positives': tp,
        'precision': tp / len(chosen) if len(chosen) else None,
        'recall': tp / int(y.sum()) if y.sum() else None,
        'false_positives_per_day': (len(chosen) - tp) / days if days else None,
    }


def burned_eval(p_by_set, cell, day, mask, burned):
    """Secondary: first issue of the month per cell vs mapped burned area in that month.

    Only the month's first complete issue counts: later issues may already see a
    post-burn drop in NDVI/NDMI or nearby detections, which would reward hindsight.
    """
    frame = pd.DataFrame({'cell': cell[mask], 'day': day[mask]})
    frame['month'] = pd.DatetimeIndex(frame.day).to_period('M')
    for name, p in p_by_set.items():
        frame[name] = p[mask]
    first = frame.sort_values('day', kind='stable').groupby(['cell', 'month'], as_index=False).head(1)
    keys = set(zip(burned.cell_index, burned.year, burned.month))
    y = np.array([int((c, m.year, m.month) in keys) for c, m in zip(first.cell, first.month)])
    return {
        'unit': 'célula × mês (emissão do primeiro dia completo do mês)',
        'label': 'área queimada mapeada no mês (MapBiomas Fogo) — não é incêndio confirmado nem o alvo do modelo',
        'samples': int(len(y)),
        'positives': int(y.sum()),
        'ap': {name: Ranked(y, first[name].to_numpy()).ap() for name in p_by_set},
        'note': 'Só ordenação (AP): as probabilidades são de detecção orbital em 72 h, não de queimada no mês.',
    }


def grid_document(grid: pd.DataFrame, size_m: int, grid_sha256: str) -> dict:
    """Display grid for the browser: cell centres in WGS84; squares are drawn from them."""
    codes = sorted(grid.municipality_code.unique())
    return {
        'schema_version': '1.0',
        'cell_size_m': size_m,
        'grid_sha256': grid_sha256,
        'geometry': 'centros em WGS84 da grade UTM 22S; quadrados só para exibição',
        'codes': codes,
        'cell_id': grid.cell_id.tolist(),
        'lon': grid.lon.round(5).tolist(),
        'lat': grid.lat.round(5).tolist(),
        'municipality': [codes.index(c) for c in grid.municipality_code],
        'plantation_fraction_2025': grid.fraction_2025.round(2).fillna(-1).tolist(),
    }


def build(root: Path, size_m: int = DEFAULT_SIZE_M) -> dict:
    root = Path(root)
    log = lambda message: print(f'[{datetime.now():%H:%M:%S}] {message}', flush=True)  # noqa: E731
    grid, rain, veg, burned, sources = load_inputs(root, size_m)
    detections, inpe_hashes = load_detections(root, grid, size_m)
    log(f'{len(grid)} cells; {int((detections.cell >= 0).sum())} of {len(detections)} detections fall in cells')
    x, y, cell, day, split, coverage = build_rows(grid, rain, veg, detections, log)
    train, val, test = (split == s for s in ('train', 'validation', 'test'))
    weights = np.where(train & (y == 0), 1 / NEGATIVE_SAMPLE, 1.0)
    dataset_digest = hashlib.sha256(
        x.tobytes() + y.tobytes() + cell.tobytes() + day.astype('int64').tobytes()
    ).hexdigest()

    models, predictions, selection = {}, {}, {}
    for name, names in FEATURE_SETS.items():
        log(f'fitting {name} ({len(names)} features) on {int(train.sum())} sampled rows')
        columns, scaler, estimator, selection[name] = fit(x, y, weights, train, val, names)
        predictions[name] = predict(x, columns, scaler, estimator)
        models[name] = {
            'feature_names': names,
            'scaler': {'mean': scaler.mean_.tolist(), 'scale': scaler.scale_.tolist()},
            'coefficients': estimator.coef_[0].tolist(),
            'intercept': float(estimator.intercept_[0]),
            'C': selection[name]['C'],
            'training_ranges': {
                n: {
                    'min': float(x[train, FEATURE_NAMES.index(n)].min()),
                    'max': float(x[train, FEATURE_NAMES.index(n)].max()),
                }
                for n in names
            },
        }
    thresholds = {name: f1_threshold(y[val], p[val]) for name, p in predictions.items()}
    for name in models:
        models[name]['threshold_validation_f1'] = thresholds[name]
    metrics = {
        s: {name: point_metrics(y[m], p[m], thresholds[name]) for name, p in predictions.items()}
        for s, m in (('train_sample', train), ('validation', val), ('test', test))
    }
    budget = {
        s: {name: [top_k(y[m], p[m], day[m], k) for k in TOP_K] for name, p in predictions.items()}
        for s, m in (('validation', val), ('test', test))
    }
    log('bootstrap on test')
    pairs = [(name, 'calendar') for name in CANDIDATES]
    uncertainty = paired_bootstrap(y[test], {n: p[test] for n, p in predictions.items()}, block_ids(day[test]), pairs)
    verdicts, winners = judge(uncertainty['deltas'], metrics['test'], CANDIDATES)
    exported = max(CANDIDATES + ['calendar'], key=lambda n: (metrics['validation'][n]['ap'] or -1, n == 'calendar'))
    if winners:
        conclusion = (
            'Pelo critério pré-registrado, ' + ', '.join(winners) + ' supera calendário + município no teste 2025 '
            'por célula (IC 95% de AP e de Brier excluem zero). Resultado exploratório: o teste 2025 já foi '
            'examinado em estudos municipais; não é validação operacional nem de campo.'
        )
    else:
        conclusion = (
            'Nenhum conjunto de variáveis (focos vizinhos, chuva, vegetação, paisagem ou completo) supera '
            'calendário + município no teste 2025 por célula com IC 95% excluindo zero em AP e em Brier. '
            'As variáveis novas não acrescentaram informação demonstrável a este alvo. Não há validação de campo.'
        )
    burned_rows = {
        s: burned_eval(predictions, cell, day, m, burned[burned.year.eq(year)])
        for s, m, year in (('validation', val, 2023), ('test', test, 2025))
    }

    out = root / 'public/cells'
    out.mkdir(parents=True, exist_ok=True)
    code_hash = hashlib.sha256(
        b''.join((Path(__file__).parent / f).read_bytes() for f in ('features.py', 'training.py', 'evaluate.py'))
    ).hexdigest()
    evaluation = {
        'schema_version': '1.0',
        'model_version': MODEL_VERSION,
        'generated_at': datetime.now(UTC).isoformat(),
        'code_sha256': code_hash,
        'dataset_sha256': dataset_digest,
        'protocol': PROTOCOL,
        'cell_size_m': size_m,
        'min_plantation_fraction': DEFAULT_MIN_FRACTION,
        'feature_sets': FEATURE_SETS,
        'coverage': coverage,
        'selection': selection,
        'exported_set': exported,
        'metrics': metrics,
        'budget_top_k': budget,
        'uncertainty_test': uncertainty,
        'verdicts': verdicts,
        'winners': winners,
        'conclusion': conclusion,
        'secondary_burned_area': burned_rows,
        'sources': {'inpe_reference_archives_sha256': inpe_hashes, **sources},
        'firms_viirs': 'Registrada como fonte separada (FIRMS_MAP_KEY). Sem chave nesta execução: não usada.',
        'limitations': [
            'Detecção orbital não é incêndio confirmado; o alvo é a detecção do satélite de referência.',
            'Máscara MapBiomas renderizada em z10 (~143 m) para elegibilidade anual; grade a partir do mapa 2025.',
            'Chuva ERA5 (reanálise, 0,25°) amostrada em nós de 0,5°, com 7 dias de defasagem de publicação; o ERA5-Land não traz precipitação no Open-Meteo.',
            'OpenStreetMap atual aplicado a dias passados (contexto retrospectivo).',
            'Poucos eventos por ano dentro das células: intervalos largos.',
            'Sem validação de campo; ocorrências locais não entram no treino.',
        ],
    }
    model = {
        'schema_version': '1.0',
        'model_version': MODEL_VERSION,
        'feature_set': exported,
        **models[exported],
        'all_sets': models,
        'feature_names_all': FEATURE_NAMES,
        'protocol': PROTOCOL,
        'code_sha256': code_hash,
    }
    build_id = hashlib.sha256(json.dumps(model, sort_keys=True).encode()).hexdigest()[:16]
    archive = root / 'research/data/builds/cells' / build_id
    archive.mkdir(parents=True, exist_ok=True)
    for name, value in (('evaluation.json', evaluation), ('model.json', model)):
        atomic_json(value, archive / name)
        atomic_json(value, out / name)
    eligible_2025 = next(c['eligible_cells'] for c in coverage if c['year'] == 2025)
    replay = {
        'schema_version': '1.0',
        'model_version': MODEL_VERSION,
        'feature_set': exported,
        'year': 2025,
        'split': 'test',
        'issue': 'meia-noite local (04:00 UTC); horizonte de 72 h',
        'top_n': REPLAY_TOP_N,
        'note': (
            'Leitura retrospectiva das linhas de teste: o que o modelo exportado teria emitido na véspera e as '
            'detecções do satélite de referência nas 72 h seguintes. Posições empatadas ficam com a melhor '
            'posição. Detecção orbital não é incêndio confirmado.'
        ),
        'days': replay_days(
            day[test],
            cell[test],
            y[test],
            predictions[exported][test],
            predictions['calendar'][test],
            detections[detections.year.eq(2025)],
            eligible_2025,
        ),
    }
    atomic_json(replay, archive / 'replay-2025.json')
    atomic_json(replay, out / 'replay-2025.json')
    n_cells = len(grid)
    season_rows = test & np.isfinite(predictions[exported])
    chance_model, days_model = annual_chance(
        cell[season_rows], day[season_rows], predictions[exported][season_rows], n_cells
    )
    chance_calendar, _ = annual_chance(
        cell[season_rows], day[season_rows], predictions['calendar'][season_rows], n_cells
    )

    def rounded(values):
        return [None if not np.isfinite(v) else round(float(v), 6) for v in values]

    season = {
        'schema_version': '1.0',
        'model_version': MODEL_VERSION,
        'feature_set': exported,
        'year': 2025,
        'split': 'test',
        'definition': (
            'Chance de ao menos uma detecção orbital do satélite de referência na célula no ano, '
            'aproximada das emissões diárias de 72 h: 1 - prod(1 - p_d)^(1/3), porque cada detecção cai em cerca '
            'de três janelas sobrepostas. Não é chance de incêndio confirmado nem de dano.'
        ),
        'issues': days_model.astype(int).tolist(),
        'chance_model': rounded(chance_model),
        'chance_calendar': rounded(chance_calendar),
        'observed_any': observed_any(cell[test], y[test], n_cells).tolist(),
    }
    atomic_json(season, archive / 'season-2025.json')
    atomic_json(season, out / 'season-2025.json')
    grid_sha = hashlib.sha256((workdir(root, size_m) / 'grid.csv').read_bytes()).hexdigest()
    atomic_json(grid_document(grid, size_m, grid_sha), out / 'grid.json')
    log(f'exported {exported}; winners: {winners or "none"}')
    return evaluation


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    parser.add_argument('--cell-size', type=int, default=DEFAULT_SIZE_M)
    args = parser.parse_args()
    result = build(args.repo_root, args.cell_size)
    print(json.dumps({'exported': result['exported_set'], 'conclusion': result['conclusion']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
