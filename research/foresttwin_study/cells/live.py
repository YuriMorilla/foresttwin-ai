"""Issue today's cell risk with the exported model and the same ``cell_features``.

Writes ``public/runtime/cell-risk.json`` (ignored by Git). Inputs are only what
has been collected by issue time: ERA5 rain up to the lag, Sentinel-2
scenes older than a day, and the INPE 30-day snapshot if its batches cover the
last 72 h. A cell whose model features are missing gets ``null`` (abstention),
never a guessed probability. The output is a model estimate of a future orbital
detection, not an alert and not a confirmed fire.

Run: uv run --project research --locked python -m foresttwin_study.cells.live --repo-root .
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Transformer

from ..export import atomic_json
from ..runtime_paths import LIVE_INPE_RECENT, RUNTIME_DIR
from . import rain, sentinel2
from .collect import workdir
from .features import (
    DETECTION_LAG,
    DRY_DAYS_CAP,
    HORIZON,
    RAIN_LAG_DAYS,
    VEGETATION_LAG,
    VEGETATION_MAX_AGE,
    Sources,
    VegetationLog,
    cell_features,
    local_day,
)
from .firms import FirmsUnavailable, fetch_firms
from .grid import DEFAULT_SIZE_M

CELL_RISK = RUNTIME_DIR / 'cell-risk.json'
REFERENCE = 'AQUA_M-T'
SLOT = pd.Timedelta(minutes=10)
_TO_UTM = Transformer.from_crs(4326, 32722, always_xy=True)


def probability(model: dict, features: pd.DataFrame) -> np.ndarray:
    """Logistic model from JSON; NaN in any model feature → NaN (abstention)."""
    x = features[model['feature_names']].to_numpy(np.float64)
    z = (x - np.array(model['scaler']['mean'])) / np.array(model['scaler']['scale'])
    logit = z @ np.array(model['coefficients']) + model['intercept']
    p = 1 / (1 + np.exp(-logit))
    p[~np.isfinite(x).all(axis=1)] = np.nan
    return p


def detections_from_snapshot(snapshot: dict, as_of: pd.Timestamp):
    """Reference-satellite detections and whether 10-min batches cover the window."""
    slots = {pd.Timestamp(b['slot']) for b in snapshot.get('batches', [])}
    start = (as_of - HORIZON).ceil('10min')
    stop = (as_of - DETECTION_LAG).floor('10min')
    needed = pd.date_range(start, stop, freq=SLOT)
    covered = len(needed) > 0 and all(slot in slots for slot in needed)
    rows = [d for d in snapshot.get('detections', []) if d.get('satellite') == REFERENCE]
    frame = pd.DataFrame(
        {
            'observed_at': pd.to_datetime([d['observed_at'] for d in rows], utc=True),
            'lon': [d['longitude'] for d in rows],
            'lat': [d['latitude'] for d in rows],
        }
    )
    frame['x'], frame['y'] = _TO_UTM.transform(frame.lon.to_numpy(), frame.lat.to_numpy())
    coverage = (start, stop) if covered else None
    return (
        frame[['observed_at', 'x', 'y']],
        coverage,
        {'needed_batches': len(needed), 'missing_batches': sum(s not in slots for s in needed)},
    )


def issue(root: Path, as_of: pd.Timestamp, size_m: int = DEFAULT_SIZE_M) -> dict:
    root = Path(root)
    work = workdir(root, size_m)
    grid = pd.read_csv(work / 'grid.csv', dtype={'municipality_code': str})
    model = json.loads((root / 'public/cells/model.json').read_text(encoding='utf8'))
    evaluation = json.loads((root / 'public/cells/evaluation.json').read_text(encoding='utf8'))
    status = {}
    cells = grid[['x', 'y', 'municipality_code', 'rain_node', 'road_km', 'urban_km']].copy()
    cells['fraction'] = grid['fraction_2025']  # the latest yearly map before today
    cells['grid_index'] = np.arange(len(grid))

    nodes = pd.read_csv(work / 'rain-nodes.csv')
    end = local_day(as_of) - pd.Timedelta(days=RAIN_LAG_DAYS)
    start = end - pd.Timedelta(days=DRY_DAYS_CAP + 30)
    try:
        rain_frame, _ = rain.fetch_rain(
            root / 'research/data/cells/live/era5', nodes, f'{start:%Y-%m-%d}', f'{end:%Y-%m-%d}'
        )
        rain_frame.columns = range(len(nodes))
        status['rain'] = {
            'status': 'ok',
            'last_day': f'{end:%Y-%m-%d}',
            'missing_values': int(rain_frame.isna().sum().sum()),
        }
    except Exception as exc:  # recorded, then the rain features abstain
        rain_frame = None
        status['rain'] = {'status': 'failed', 'error': type(exc).__name__}

    bbox = (grid.lon.min() - 0.05, grid.lat.min() - 0.05, grid.lon.max() + 0.05, grid.lat.max() + 0.05)
    window_start = as_of - VEGETATION_LAG - VEGETATION_MAX_AGE
    try:
        items = sentinel2.search(
            root / 'research/data/cells/live/stac',
            bbox,
            f'{window_start:%Y-%m-%dT%H:%M:%SZ}',
            f'{as_of - VEGETATION_LAG:%Y-%m-%dT%H:%M:%SZ}',
        )
        cache = root / 'research/data/cells/s2' / f'{size_m}m'

        def read(item):
            out = sentinel2.process_item(cache, item, grid, size_m)
            out['acquired_at'] = item['properties']['datetime']
            return out

        with ThreadPoolExecutor(max_workers=8) as pool:
            observations = [o for o in pool.map(read, items) if len(o)]
        vegetation = VegetationLog.build(pd.concat(observations)) if observations else None
        status['vegetation'] = {'status': 'ok' if observations else 'no_scenes', 'scenes': len(items)}
    except Exception as exc:
        vegetation = None
        status['vegetation'] = {'status': 'failed', 'error': type(exc).__name__}

    snapshot_path = root / LIVE_INPE_RECENT
    if snapshot_path.exists():
        detections, coverage, detail = detections_from_snapshot(
            json.loads(snapshot_path.read_text(encoding='utf8')), as_of
        )
        status['detections'] = {'status': 'ok' if coverage else 'incomplete_window', **detail}
    else:
        detections, coverage = None, None
        status['detections'] = {'status': 'missing_snapshot'}
    try:
        fetch_firms((bbox[0], bbox[1], bbox[2], bbox[3]), f'{local_day(as_of):%Y-%m-%d}', days=1)
        status['firms_viirs'] = {'status': 'available_not_used_by_model'}
    except FirmsUnavailable as exc:
        status['firms_viirs'] = {'status': 'unavailable', 'reason': str(exc)}

    sources = Sources(cells.reset_index(drop=True), rain_frame, vegetation, detections, coverage)
    features = cell_features(as_of, sources)
    p = probability(model, features)
    missing = {n: int(features[n].isna().sum()) for n in model['feature_names'] if features[n].isna().any()}
    ranges = model['training_ranges']
    outside = int(sum(((features[n] < r['min']) | (features[n] > r['max'])).sum() for n, r in ranges.items()))
    grid_hash = hashlib.sha256((work / 'grid.csv').read_bytes()).hexdigest()
    document = {
        'schema_version': '1.0',
        'kind': 'model_estimate',
        'model_version': model['model_version'],
        'feature_set': model['feature_set'],
        'as_of': as_of.isoformat().replace('+00:00', 'Z'),
        'issued_at': datetime.now(UTC).isoformat().replace('+00:00', 'Z'),
        'horizon_hours': int(HORIZON / pd.Timedelta(hours=1)),
        'target': model['protocol']['target'],
        'grid_sha256': grid_hash,
        'cells': len(grid),
        'probabilities': [None if math.isnan(v) else round(float(v), 6) for v in p],
        'abstained': int(np.isnan(p).sum()),
        'missing_by_feature': missing,
        'outside_training_range_values': outside,
        'sources': status,
        'conclusion': evaluation['conclusion'],
        'winners': evaluation['winners'],
    }
    atomic_json(document, root / CELL_RISK)
    return document


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    parser.add_argument('--cell-size', type=int, default=DEFAULT_SIZE_M)
    parser.add_argument('--as-of', help='local date (YYYY-MM-DD); default today')
    args = parser.parse_args()
    day = pd.Timestamp(args.as_of) if args.as_of else local_day(pd.Timestamp.now(tz='UTC'))
    as_of = pd.Timestamp(day.date()).tz_localize('UTC') + pd.Timedelta(hours=4)
    document = issue(args.repo_root, as_of, args.cell_size)
    print(json.dumps({k: document[k] for k in ('as_of', 'cells', 'abstained', 'sources')}, ensure_ascii=False))


if __name__ == '__main__':
    main()
