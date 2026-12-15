"""v2 exploratory ablation: v1 inputs plus GFS drought/rain features, run in shadow.

v1 (``forecast_training``) stays frozen and primary; its code hash is part of the
published v1 model. v2 reuses v1's sources, target, splits, labels and recent
count, and adds drought features from ``drought`` (the same function the live
shadow worker calls). All feature sets are compared on identical complete-case
rows. 2025 was already examined in earlier studies; it is reported, never used
to choose anything.
"""

import argparse
import json
import math
import numbers
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.preprocessing import StandardScaler

from .contracts import RawAsset
from .drought import drought_frame
from .evaluation import _threshold
from .export import atomic_json
from .forecast_training import (
    BASE_FEATURES,
    CODES,
    GFS_HISTORY_HOSTS,
    WEATHER_FEATURES,
    YEARS,
    canonical_digest,
    eligible_cutoffs,
    metric,
    temporal_counts,
)
from .forecast_training import PROTOCOL as PROTOCOL_V1
from .geography import assign_detections, load_ms_municipalities
from .http import fetch_bytes
from .observations import parse_inpe_archive
from .weather_recent import LOCATIONS

MODEL_VERSION = 'gfs-reference-72h-v2'
SOURCE_FIELDS = {
    'temperature_2m': ('temperature_c', '°C', -90, 65),
    'relative_humidity_2m': ('humidity_pct', '%', 0, 100),
    'wind_speed_10m': ('wind_kmh', 'km/h', 0, 540),
    'precipitation': ('precipitation_mm', 'mm', 0, 500),
    'vapour_pressure_deficit': ('vpd_kpa', 'kPa', 0, 15),
}
DROUGHT_FEATURES = [
    'rain_24h_log1p',
    'rain_72h_log1p',
    'rain_7d_log1p',
    'rain_30d_log1p',
    'dry_days',
    'fma_log1p',
    'vpd_max_24h_kpa',
    'humidity_min_24h_pct',
    'temperature_max_24h_c',
]
GEOGRAPHY = ['municipality_' + c for c in CODES]
RECENT = ['recent_detections_log1p']
FEATURE_NAMES = BASE_FEATURES + WEATHER_FEATURES + DROUGHT_FEATURES + RECENT + GEOGRAPHY
FEATURE_SETS = {
    'calendar': BASE_FEATURES + GEOGRAPHY,
    'drought': BASE_FEATURES + DROUGHT_FEATURES + GEOGRAPHY,
    'weather': BASE_FEATURES + WEATHER_FEATURES + GEOGRAPHY,
    'full': FEATURE_NAMES,
}
EXPORTED_SET = 'full'
C_GRID = (1e-4, 1e-3, 1e-2, 1e-1, 1, 10)
HGB_GRID = ({'max_leaf_nodes': 15}, {'max_leaf_nodes': 31})
TOP_K = (1, 2)
HISTORY_DAYS = 32  # fetched before each archive year for the 30-day windows
PROTOCOL = {
    'schema_version': 'foresttwin.forecast-protocol.v2',
    'version': MODEL_VERSION,
    'status': 'exploratory_retrospective_shadow',
    'supersedes_for_research_only': PROTOCOL_V1['version'],
    'operational_role': 'Shadow. v1 stays the primary live model; v2 issues are recorded separately and never shown as the primary forecast.',
    'target': PROTOCOL_V1['target'],
    'unit': PROTOCOL_V1['unit'],
    'train': PROTOCOL_V1['train'],
    'validation': PROTOCOL_V1['validation'] + ' Also HistGradientBoosting comparison settings.',
    'test': '2025, full final 72h purged. ALREADY EXAMINED by v1 and earlier studies: exploratory, not independent, never used for any choice.',
    'spatial_scope': PROTOCOL_V1['spatial_scope'],
    'features': 'v1 features (UTC month/hour sin/cos, municipality, GFS temperature/RH/wind at t, log1p reference detections in (t-27h,t-3h]) plus drought: log1p rain accumulated over 24h/72h/7d/30d, consecutive dry days (<1 mm per day, capped at 30), log1p Monte Alegre index (30-day lookback), maximum VPD, minimum RH and maximum temperature over the last 24h.',
    'drought_leakage_rule': 'Drought features use only hourly GFS values whose interval ended strictly before t (stamps <= ceil_hour(t)-1h). A day is the 24h ending at 13h local (17 UTC).',
    'drought_missing_rule': 'Any absent hour inside a window makes the feature unknown; the row leaves the complete-case set and live abstains. Never zero rain.',
    'fma_rule': 'Soares 1972: sum of 100/RH(13h local); before adding day d the sum keeps 100% (<2.5 mm), 70% (2.5-4.9), 40% (5.0-9.9), 20% (10.0-12.9) or resets to zero (>12.9 mm, restart next day). Running sum starts at zero 30 days back so training and live agree.',
    'vpd_rule': 'Open-Meteo vapour_pressure_deficit (kPa) when present; otherwise Tetens from temperature and RH for that hour.',
    'weather_source': 'Open-Meteo historical-forecast-api, NOAA gfs_global, hourly temperature_2m, relative_humidity_2m, wind_speed_10m, precipitation, vapour_pressure_deficit; each year requested from 32 days before its first cutoff. Live shadow uses api.open-meteo.com forecast with past_days, same model, fields and units.',
    'historical_availability': PROTOCOL_V1['historical_availability'],
    'comparison': 'Monthly Laplace baseline; logistic calendar (calendar+municipality), drought (calendar+municipality+drought), weather (calendar+municipality+current GFS), full (all). All on identical complete-case rows. HistGradientBoosting on the full features is a comparison only; the exported model stays logistic JSON.',
    'exported_model': 'full logistic set, fixed before training, as in v1.',
    'selection': 'StandardScaler fit only on train. Logistic C in [1e-4,1e-3,1e-2,1e-1,1,10] by minimum validation Brier (ties to smaller C); a winner on the grid edge is recorded. HistGradientBoosting (learning_rate 0.05, 300 iterations, min_samples_leaf 100, l2 1.0) max_leaf_nodes in [15,31] by validation Brier. F1 threshold on validation, highest threshold on ties. No calibration refit, no test choice.',
    'budget_policy': 'Top-k per UTC day: the k municipality-hours with the highest probability among all five municipalities that day, k in [1,2]. Reported: precision, recall over positive municipality-hours, false positives per day.',
    'daily_evaluation': 'Municipality x UTC day: maximum hourly probability issued that day vs any reference detection in (end of day, end of day + 72h]. The window starts after the last issuance of the day so no recent-count input overlaps the label. Only days with all 24 complete-case hours. Hourly labels overlap by up to 71 hours and daily labels by 2 days, so the effective sample size is far below the row count; the maximum hourly probability is not a calibrated daily probability and its calibration is descriptive.',
    'uncertainty': '200 paired 14-day time-block bootstrap resamples, all municipalities together, seed 42. Conditional on fitted models.',
    'success_criterion': 'Fixed before training. A feature set beats calendar on test only if the 95% interval of its Brier difference (set - calendar) is entirely below zero AND the 95% interval of its AP difference is entirely above zero. One metric alone is reported as partial. Otherwise the conclusion says explicitly that it does not beat calendar.',
    'operational_use': PROTOCOL_V1['operational_use'],
    'prospective': PROTOCOL_V1['prospective'],
}
V2_HOSTS = GFS_HISTORY_HOSTS


def normalize_hourly(payload):
    """Hourly UTC frame for every v2 field; out-of-range values become missing."""
    if payload.get('utc_offset_seconds') != 0:
        raise ValueError('Weather UTC required')
    hourly, units = payload['hourly'], payload['hourly_units']
    index = pd.to_datetime(hourly['time'], utc=True)
    if index.duplicated().any() or not index.is_monotonic_increasing:
        raise ValueError('Duplicate/unordered GFS hour')
    frame = pd.DataFrame(index=index)
    for source, (target, unit, low, high) in SOURCE_FIELDS.items():
        if source not in hourly:
            frame[target] = np.nan
            continue
        if units.get(source) != unit or len(hourly[source]) != len(index):
            raise ValueError(f'Wrong GFS units/dimensions: {source}')
        frame[target] = pd.to_numeric(pd.Series(hourly[source], index=index, dtype='object'), errors='coerce').astype(
            float
        )
        frame.loc[~frame[target].between(low, high), target] = np.nan
    return frame


def _finite(value):
    return isinstance(value, (numbers.Real, np.number)) and not isinstance(value, bool) and math.isfinite(value)


def make_features(as_of, code, current, drought, recent_count):
    """Feature dict by name; a missing input leaves its feature ``None`` (abstention).

    ``current`` holds temperature/RH/wind at the hour of ``as_of``; ``drought`` is a
    row of ``drought.drought_frame`` for the same ``as_of``.
    """
    t = pd.Timestamp(as_of)
    if t.tzinfo is None or code not in CODES:
        raise ValueError('UTC-aware timestamp and supported municipality required')
    t = t.tz_convert('UTC')

    def value(source, key):
        raw = source.get(key) if source is not None else None
        return float(raw) if _finite(raw) else None

    def log1p(raw):
        return math.log1p(raw) if raw is not None and raw >= 0 else None

    features = {
        'month_sin': math.sin(2 * math.pi * (t.month - 1) / 12),
        'month_cos': math.cos(2 * math.pi * (t.month - 1) / 12),
        'hour_sin': math.sin(2 * math.pi * t.hour / 24),
        'hour_cos': math.cos(2 * math.pi * t.hour / 24),
        **{name: value(current, name) for name in WEATHER_FEATURES},
        'rain_24h_log1p': log1p(value(drought, 'rain_24h_mm')),
        'rain_72h_log1p': log1p(value(drought, 'rain_72h_mm')),
        'rain_7d_log1p': log1p(value(drought, 'rain_7d_mm')),
        'rain_30d_log1p': log1p(value(drought, 'rain_30d_mm')),
        'dry_days': value(drought, 'dry_days'),
        'fma_log1p': log1p(value(drought, 'fma')),
        'vpd_max_24h_kpa': value(drought, 'vpd_max_24h_kpa'),
        'humidity_min_24h_pct': value(drought, 'humidity_min_24h_pct'),
        'temperature_max_24h_c': value(drought, 'temperature_max_24h_c'),
        'recent_detections_log1p': log1p(float(recent_count)) if _finite(recent_count) else None,
        **{f'municipality_{c}': float(c == code) for c in CODES},
    }
    return features


def current_weather(hours, as_of):
    """Temperature/RH/wind stamped at the hour of ``as_of`` (v1 convention)."""
    stamp = pd.Timestamp(as_of).tz_convert('UTC').floor('h')
    if stamp not in hours.index:
        return {}
    row = hours.loc[stamp]
    return {name: row[name] for name in WEATHER_FEATURES}


def live_features(hours, as_of, code, recent_count):
    """Exactly what the live shadow worker scores for one municipality."""
    drought = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp(as_of)])).iloc[0].to_dict()
    return make_features(as_of, code, current_weather(hours, as_of), drought, recent_count)


def training_features(hours, cutoffs, code, recent_counts):
    """The same ``make_features`` per row, with drought computed for all cutoffs at once."""
    drought = drought_frame(hours, cutoffs)
    rows = []
    for t, count, (_, d) in zip(cutoffs, recent_counts, drought.iterrows(), strict=True):
        rows.append(make_features(t, code, current_weather(hours, t), d.to_dict(), count))
    return rows


def complete(features):
    return all(_finite(features.get(name)) for name in FEATURE_NAMES)


def fetch_year(root, year, location):
    directory = root / 'research/data/forecast-gfs-v2'
    directory.mkdir(parents=True, exist_ok=True)
    first = (
        pd.Timestamp('2021-04-01') if year == 2021 else pd.Timestamp(f'{year}-01-01') - pd.Timedelta(days=HISTORY_DAYS)
    )
    url = 'https://historical-forecast-api.open-meteo.com/v1/forecast?' + urlencode(
        {
            'latitude': location[2],
            'longitude': location[3],
            'start_date': first.date().isoformat(),
            'end_date': f'{year}-12-31',
            'hourly': ','.join(SOURCE_FIELDS),
            'models': 'gfs_global',
            'wind_speed_unit': 'kmh',
            'timezone': 'UTC',
        }
    )
    request_id = sha256(url.encode()).hexdigest()
    record = directory / (request_id + '.metadata.json')
    if record.exists():
        metadata = json.loads(record.read_text(encoding='utf8'))
        payload = (directory / (metadata['sha256'] + '.json')).read_bytes()
        if sha256(payload).hexdigest() != metadata['sha256'] or metadata['url'] != url:
            raise ValueError('Cached GFS source mismatch')
    else:
        print(f'Fetching GFS v2 {year} {location[0]}', flush=True)
        payload = fetch_bytes(
            url,
            allowed_hosts=V2_HOSTS,
            allowed_paths={'/v1/forecast'},
            max_bytes=30_000_000,
            timeout=(15, 180),
            retries=2,
            backoff_seconds=3,
        )
        digest = sha256(payload).hexdigest()
        raw = directory / (digest + '.json')
        if not raw.exists():
            with raw.open('xb') as file:
                file.write(payload)
        metadata = {
            'id': f'open-meteo-gfs-v2-{year}-{location[0]}',
            'year': year,
            'url': url,
            'sha256': digest,
            'retrieved_at': datetime.now(UTC).isoformat(),
            'model': 'gfs_global',
            'kind': 'model_estimate',
        }
        atomic_json(metadata, record)
    data = json.loads(payload)
    if isinstance(data, list):
        if len(data) != 1:
            raise ValueError('Expected one GFS location')
        data = data[0]
    return year, location[0], normalize_hourly(data), metadata


def top_k(frame, y, p, k):
    """Each UTC day, select the k highest municipality-hours among all municipalities."""
    days = frame.as_of.dt.floor('D').to_numpy()
    codes = pd.factorize(frame.municipality_code, sort=True)[0]
    order = np.lexsort((codes, frame.as_of.to_numpy(), -p, days))
    selected = np.zeros(len(p), dtype=bool)
    taken = {}
    for i in order:
        if taken.get(days[i], 0) < k:
            selected[i] = True
            taken[days[i]] = taken.get(days[i], 0) + 1
    tp = int((selected & (y == 1)).sum())
    fp = int((selected & (y == 0)).sum())
    day_count = len(np.unique(days))
    return {
        'k': k,
        'days': day_count,
        'selected': int(selected.sum()),
        'precision': tp / int(selected.sum()) if selected.any() else None,
        'recall_positive_municipality_hours': tp / int(y.sum()) if y.sum() else None,
        'false_positives_per_day': fp / day_count if day_count else None,
        'true_positives': tp,
        'false_positives': fp,
    }


def daily_frame(frame, probabilities, detections_by_code):
    """Municipality x UTC day: max probability vs detection in (end of day, +72h]."""
    keyed = frame[['as_of', 'municipality_code', 'split']].copy()
    keyed['day'] = keyed.as_of.dt.floor('D')
    for name, p in probabilities.items():
        keyed['p_' + name] = p
    grouped = keyed.groupby(['municipality_code', 'day'], sort=True)
    daily = grouped.agg(
        hours=('as_of', 'size'), split=('split', 'first'), **{n: ('p_' + n, 'max') for n in probabilities}
    ).reset_index()
    daily = daily[daily.hours.eq(24)].reset_index(drop=True)
    daily['label'] = 0
    for code, times in detections_by_code.items():
        mask = daily.municipality_code.eq(code).to_numpy()
        if mask.any():
            ends = pd.DatetimeIndex(daily.loc[mask, 'day']) + pd.Timedelta(days=1)
            label, _ = temporal_counts(ends, times)
            daily.loc[mask, 'label'] = label
    # The label window must close inside the archive year, as in the hourly purge.
    year_end = pd.to_datetime((daily.day.dt.year + 1).astype(str) + '-01-01', utc=True)
    keep = (daily.day + pd.Timedelta(days=1) + pd.Timedelta(hours=72)) <= year_end
    return daily[keep].reset_index(drop=True)


def bootstrap(frame, y, probabilities, pairs):
    blocks = ((frame.as_of - frame.as_of.min().floor('D')).dt.days // 14).to_numpy()
    groups = [np.flatnonzero(blocks == b) for b in np.unique(blocks)]
    rng = np.random.default_rng(42)
    samples = {name: [] for name in probabilities}
    deltas = {f'{a}_vs_{b}': [] for a, b in pairs}
    for _ in range(200):
        ix = np.concatenate([groups[i] for i in rng.integers(0, len(groups), len(groups))])
        if len(np.unique(y[ix])) < 2:
            continue
        scores = {
            name: [float(average_precision_score(y[ix], p[ix])), float(np.mean((y[ix] - p[ix]) ** 2))]
            for name, p in probabilities.items()
        }
        for name, score in scores.items():
            samples[name].append(score)
        for a, b in pairs:
            deltas[f'{a}_vs_{b}'].append(np.subtract(scores[a], scores[b]).tolist())

    def interval(rows):
        if not rows:
            return {'ap_95': [None, None], 'brier_95': [None, None], 'resamples': 0}
        q = np.quantile(rows, [0.025, 0.975], axis=0)
        return {'ap_95': q[:, 0].tolist(), 'brier_95': q[:, 1].tolist(), 'resamples': len(rows)}

    return {
        'method': 'paired 14-day blocks; all municipalities together; fixed fitted models; seed42',
        'models': {name: interval(rows) for name, rows in samples.items()},
        'deltas': {name: interval(rows) for name, rows in deltas.items()},
        'limitations': 'Exploratory, conditional on fitted models; not selection uncertainty or independent hourly trials.',
    }


def judge(deltas, test_metrics):
    """Apply the pre-registered criterion against calendar."""
    verdicts = {}
    for name in ('drought', 'weather', 'full'):
        d = deltas[f'{name}_vs_calendar']
        brier_better = d['brier_95'][1] is not None and d['brier_95'][1] < 0
        ap_better = d['ap_95'][0] is not None and d['ap_95'][0] > 0
        brier_worse = d['brier_95'][0] is not None and d['brier_95'][0] > 0
        ap_worse = d['ap_95'][1] is not None and d['ap_95'][1] < 0
        verdict = (
            'beats_calendar'
            if brier_better and ap_better
            else 'partial'
            if (brier_better or ap_better) and not (brier_worse or ap_worse)
            else 'worse_than_calendar'
            if brier_worse and ap_worse
            else 'not_distinguishable_from_calendar'
        )
        verdicts[name] = {
            'verdict': verdict,
            'test_ap': test_metrics[name]['ap'],
            'test_brier': test_metrics[name]['brier'],
            'ap_delta_95': d['ap_95'],
            'brier_delta_95': d['brier_95'],
        }
    winners = [n for n, v in verdicts.items() if v['verdict'] == 'beats_calendar']
    if winners:
        text = (
            'Pelo critério pré-registrado, '
            + ', '.join(winners)
            + ' supera calendário + município no teste 2025 (IC 95% de AP e Brier excluem zero). '
            'O teste 2025 já foi examinado antes; isto é exploratório e não validação operacional ou de campo.'
        )
    else:
        text = (
            'Nenhum conjunto de features (seca, clima atual ou completo) supera calendário + município no teste 2025 '
            'com intervalo de 95% excluindo zero em AP e Brier. As variáveis de seca não acrescentaram informação '
            'demonstrável a este alvo. O teste 2025 já foi examinado antes; não há validação operacional ou de campo.'
        )
    return verdicts, winners, text


def fit_logistic(x, y, train, val):
    scaler = StandardScaler().fit(x[train])
    scaled = scaler.transform(x)
    candidates = []
    for c in C_GRID:
        estimator = LogisticRegression(C=c, max_iter=2000, solver='lbfgs', random_state=42).fit(scaled[train], y[train])
        p = estimator.predict_proba(scaled)[:, 1]
        candidates.append((float(brier_score_loss(y[val], p[val])), c, estimator, p))
    loss, c, estimator, p = min(candidates, key=lambda item: (item[0], item[1]))
    selection = {
        'C': c,
        'validation_brier': loss,
        'grid': list(C_GRID),
        'winner_on_grid_edge': c in (C_GRID[0], C_GRID[-1]),
        'candidates': [{'C': v[1], 'validation_brier': v[0]} for v in candidates],
    }
    return scaler, estimator, p, selection


def fit_hgb(x, y, train, val):
    candidates = []
    for params in HGB_GRID:
        estimator = HistGradientBoostingClassifier(
            learning_rate=0.05,
            max_iter=300,
            min_samples_leaf=100,
            l2_regularization=1.0,
            early_stopping=False,
            random_state=42,
            **params,
        ).fit(x[train], y[train])
        p = estimator.predict_proba(x)[:, 1]
        candidates.append((float(brier_score_loss(y[val], p[val])), params['max_leaf_nodes'], params, p))
    loss, _, params, p = min(candidates, key=lambda item: (item[0], item[1]))
    return p, {
        'params': params,
        'validation_brier': loss,
        'candidates': [{**v[2], 'validation_brier': v[0]} for v in candidates],
    }


def build(root):
    root = Path(root)
    raw = root / 'research/data/raw'
    sources = []

    def asset(name, key):
        path = raw / name
        digest = sha256(path.read_bytes()).hexdigest()
        prior = raw / 'weather' / digest / 'manifest.json'
        metadata = (
            json.loads(prior.read_text(encoding='utf8'))
            if prior.exists()
            else {
                'id': key,
                'sha256': digest,
                'filename': name,
                'retrieved_at': datetime.now(UTC).isoformat(),
                'retrieval_basis': 'conservative_first_validation',
            }
        )
        sources.append(metadata)
        return RawAsset(
            key, digest, path, datetime.fromisoformat(metadata['retrieved_at']), metadata.get('url', ''), {}
        )

    municipalities = load_ms_municipalities(asset('weather-ibge-2019.zip', 'ibge-ms-2019'), '2019')
    observations = []
    for year in YEARS:
        observations.extend(parse_inpe_archive(asset(f'weather-inpe-{year}.zip', f'inpe-{year}'))[0])
    assignments, _ = assign_detections(observations, municipalities)
    assigned = pd.DataFrame(assignments)
    tasks = [(year, location) for year in YEARS for location in LOCATIONS]
    with ThreadPoolExecutor(max_workers=4) as pool:
        weather = list(pool.map(lambda task: fetch_year(root, *task), tasks))
    rows, coverage, detections_by_code = [], [], {}
    for code in CODES:
        detections_by_code[code] = pd.DatetimeIndex(
            assigned.loc[assigned.municipality_code.eq(code), 'observed_at']
        ).sort_values()
    for year, code, hours, metadata in weather:
        sources.append(metadata)
        cutoffs = hours.index[eligible_cutoffs(hours.index, year)]
        d = assigned.loc[assigned.municipality_code.eq(code) & assigned.source_year.eq(year), 'observed_at']
        label, recent = temporal_counts(cutoffs, d)
        features = training_features(hours, cutoffs, code, recent)
        frame = pd.DataFrame(features)
        frame['as_of'] = cutoffs
        frame['municipality_code'] = code
        frame['label'] = label
        frame['month'] = cutoffs.month
        frame['split'] = 'train' if year in (2021, 2022) else 'validation' if year == 2023 else 'test'
        ok = frame[FEATURE_NAMES].notna().all(axis=1)
        coverage.append(
            {
                'year': year,
                'municipality_code': code,
                'eligible_hours': len(frame),
                'complete_case_hours': int(ok.sum()),
                'missing_by_feature': {n: int(frame[n].isna().sum()) for n in FEATURE_NAMES if frame[n].isna().any()},
            }
        )
        rows.append(frame[ok])
    frame = pd.concat(rows, ignore_index=True).sort_values(['as_of', 'municipality_code']).reset_index(drop=True)
    train = frame.split.eq('train').to_numpy()
    val = frame.split.eq('validation').to_numpy()
    test = frame.split.eq('test').to_numpy()
    y = frame.label.to_numpy(dtype=int)
    dataset_digest = sha256(
        frame[['as_of', 'municipality_code', 'label'] + FEATURE_NAMES]
        .to_csv(index=False, float_format='%.12g')
        .encode()
    ).hexdigest()
    monthly = frame.loc[train].groupby('month').label.agg(['sum', 'count'])
    overall = (y[train].sum() + 1) / (train.sum() + 2)
    rates = {int(m): float((row['sum'] + 1) / (row['count'] + 2)) for m, row in monthly.iterrows()}
    predictions = {'monthly': np.array([rates.get(m, overall) for m in frame.month])}
    thresholds = {'monthly': _threshold(y[val], predictions['monthly'][val])}
    fitted, selection = {}, {}
    for name, names in FEATURE_SETS.items():
        print(f'Fitting {name} on {int(train.sum())} rows', flush=True)
        x = frame[names].to_numpy(float)
        scaler, estimator, p, selection[name] = fit_logistic(x, y, train, val)
        predictions[name] = p
        thresholds[name] = _threshold(y[val], p[val])
        fitted[name] = {
            'feature_names': names,
            'scaler': {'mean': scaler.mean_.tolist(), 'scale': scaler.scale_.tolist()},
            'coefficients': estimator.coef_[0].tolist(),
            'intercept': float(estimator.intercept_[0]),
            'threshold': thresholds[name],
            'C': selection[name]['C'],
            'training_ranges': {
                f: {'min': float(frame.loc[train, f].min()), 'max': float(frame.loc[train, f].max())} for f in names
            },
        }
    print('Fitting HistGradientBoosting comparison', flush=True)
    predictions['hist_gradient_boosting'], hgb_selection = fit_hgb(frame[FEATURE_NAMES].to_numpy(float), y, train, val)
    thresholds['hist_gradient_boosting'] = _threshold(y[val], predictions['hist_gradient_boosting'][val])

    splits = [('train', train), ('validation', val), ('test', test)]
    metrics = {split: {n: metric(y[m], p[m], thresholds[n]) for n, p in predictions.items()} for split, m in splits}
    prevalence = {
        split: {
            'rows': int(m.sum()),
            'prevalence': float(y[m].mean()),
            'ece_10_equal_width': {n: metrics[split][n]['ece_10_equal_width'] for n in predictions},
        }
        for split, m in splits
    }
    budget = {
        split: {
            n: [top_k(frame.loc[m].reset_index(drop=True), y[m], p[m], k) for k in TOP_K]
            for n, p in predictions.items()
        }
        for split, m in splits
        if split != 'train'
    }
    daily = daily_frame(frame, predictions, detections_by_code)
    daily_metrics = {}
    for split in ('validation', 'test'):
        m = daily.split.eq(split).to_numpy()
        yd = daily.label.to_numpy(int)[m]
        daily_metrics[split] = {n: metric(yd, daily[n].to_numpy(float)[m], thresholds[n]) for n in predictions}
        daily_metrics[split]['_rows'] = int(m.sum())
    testframe = frame.loc[test].reset_index(drop=True)
    print('Computing paired uncertainty', flush=True)
    pairs = [
        ('drought', 'calendar'),
        ('weather', 'calendar'),
        ('full', 'calendar'),
        ('full', 'drought'),
        ('calendar', 'monthly'),
        ('hist_gradient_boosting', 'full'),
    ]
    intervals = bootstrap(testframe, y[test], {n: p[test] for n, p in predictions.items()}, pairs)
    verdicts, winners, text = judge(intervals['deltas'], metrics['test'])

    exported = fitted[EXPORTED_SET]
    model = {
        'schema_version': 'foresttwin.forecast-model.v2',
        'model_version': MODEL_VERSION,
        'kind': 'logistic_regression',
        'generated_at': datetime.now(UTC).isoformat(),
        'data_origin': 'external',
        'status': 'exploratory_retrospective_shadow',
        'operational_role': 'shadow',
        'target': PROTOCOL['target'],
        'horizon_hours': 72,
        'municipality_codes': list(CODES),
        'reference_satellite': 'AQUA_M-T',
        'weather_model': 'gfs_global',
        'weather_fields': list(SOURCE_FIELDS),
        'recent_detection_lag_hours': 3,
        'recent_detection_window_hours': 24,
        'drought_lookback_days': 30,
        'feature_set': 'utc-calendar-municipality-gfs-current-drought-reference-recent-v2',
        'exported_feature_set': EXPORTED_SET,
        'baseline': {'version': 'train-month-laplace-v1', 'month_probabilities': {str(m): v for m, v in rates.items()}},
        'geometry_version': '2019',
        'geometry_source_sha256': sources[0]['sha256'],
        'geometry_sha256': sources[0]['sha256'],
        'dataset_sha256': dataset_digest,
        'protocol_sha256': canonical_digest(PROTOCOL),
        'source_sha256s': sorted(s['sha256'] for s in sources),
        'code_sha256': {
            name: sha256((Path(__file__).parent / name).read_bytes()).hexdigest()
            for name in ('forecast_v2.py', 'drought.py')
        },
        'training_period': PROTOCOL['train'],
        'validation_period': PROTOCOL['validation'],
        'historical_availability': 'assumed_not_verified',
        'operationally_validated': False,
        'beats_calendar_on_test': bool(winners),
        **exported,
    }
    model['trained_at'] = model['generated_at']
    model['frozen_at'] = model['generated_at']
    model['feature_set_version'] = model['feature_set']
    model['sha256'] = canonical_digest(model)
    evaluation = {
        'schema_version': 'foresttwin.forecast-evaluation.v2',
        'model_version': MODEL_VERSION,
        'model_sha256': model['sha256'],
        'generated_at': datetime.now(UTC).isoformat(),
        'status': 'exploratory_retrospective_shadow',
        'data_origin': 'external',
        'dataset_sha256': dataset_digest,
        'protocol': PROTOCOL,
        'sources': sources,
        'coverage': coverage,
        'sample_count': len(frame),
        'metrics': metrics,
        'prevalence_by_split': prevalence,
        'selection': selection,
        'comparison_models': {
            'hist_gradient_boosting': {
                'role': 'comparison only; not exported, not used live',
                'features': FEATURE_NAMES,
                'selection': hgb_selection,
            }
        },
        'budget_top_k_per_day': budget,
        'daily_municipality': daily_metrics,
        'uncertainty': intervals,
        'models': fitted,
        'monthly_rates': rates,
        'conclusion': {
            'criterion': PROTOCOL['success_criterion'],
            'verdicts': verdicts,
            'beats_calendar': winners,
            'operationally_validated': False,
            'independent_test_completed': False,
            'spatial_test_completed': False,
            'test_already_examined': True,
            'text': text,
        },
    }
    out = root / 'public/forecast/v2'
    out.mkdir(parents=True, exist_ok=True)
    versions = root / 'research/data/builds/forecast' / model['sha256']
    versions.mkdir(parents=True, exist_ok=True)
    audit = frame[['as_of', 'municipality_code', 'split', 'label'] + FEATURE_NAMES].copy()
    for name, p in predictions.items():
        audit['probability_' + name] = p
    audit.to_csv(versions / 'retrospective-predictions.csv.gz', index=False, compression='gzip')
    for filename, value in [('model.json', model), ('evaluation.json', evaluation), ('protocol.json', PROTOCOL)]:
        atomic_json(value, versions / filename)
        atomic_json(value, out / filename)
    manifest = {
        'schema_version': 'foresttwin.forecast-manifest.v1',
        'model_version': MODEL_VERSION,
        'model_sha256': model['sha256'],
        'model_digest_method': 'SHA256 of canonical JSON excluding sha256: sort_keys, UTF8 ensure_ascii=false, compact separators',
        'artifacts': {
            filename: {'sha256': sha256((out / filename).read_bytes()).hexdigest()}
            for filename in ('model.json', 'evaluation.json', 'protocol.json')
        },
    }
    atomic_json(manifest, versions / 'manifest.json')
    atomic_json(manifest, out / 'manifest.json')
    print(
        json.dumps(
            {
                'model_sha256': model['sha256'],
                'samples': len(frame),
                'test': {n: {k: metrics['test'][n][k] for k in ('ap', 'brier')} for n in metrics['test']},
                'deltas': {k: {'ap_95': v['ap_95'], 'brier_95': v['brier_95']} for k, v in intervals['deltas'].items()},
                'conclusion': text,
            },
            ensure_ascii=False,
        ),
        flush=True,
    )
    return model, evaluation


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    build(parser.parse_args().repo_root.resolve())
