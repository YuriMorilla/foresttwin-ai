"""Exploratory hourly GFS/reference-INPE ablation, separate from frozen studies.

The historical API stitches the first hours of archived runs. Neither that series
nor annual INPE files establish historical availability at a prediction cutoff.
The explicit three-hour publication delay is a sensitivity assumption, not fact.
"""

import argparse
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.preprocessing import StandardScaler

from .contracts import RawAsset
from .evaluation import _confusion, _threshold
from .export import atomic_json
from .geography import assign_detections, load_ms_municipalities
from .http import fetch_bytes
from .observations import parse_inpe_archive
from .weather_recent import LOCATIONS

YEARS = (2021, 2022, 2023, 2025)
CODES = tuple(item[0] for item in LOCATIONS)
BASE_FEATURES = ['month_sin', 'month_cos', 'hour_sin', 'hour_cos']
WEATHER_FEATURES = ['temperature_c', 'humidity_pct', 'wind_kmh']
FEATURE_NAMES = BASE_FEATURES + WEATHER_FEATURES + ['recent_detections_log1p'] + ['municipality_' + c for c in CODES]
SOURCE_FIELDS = {
    'temperature_2m': ('temperature_c', '°C', -90, 65),
    'relative_humidity_2m': ('humidity_pct', '%', 0, 100),
    'wind_speed_10m': ('wind_kmh', 'km/h', 0, 540),
}
MODEL_VERSION = 'gfs-reference-72h-v1'
PROTOCOL = {
    'schema_version': 'foresttwin.forecast-protocol.v1',
    'version': MODEL_VERSION,
    'status': 'exploratory_retrospective',
    'target': 'Any reference-satellite AQUA_M-T orbital detection assigned to municipality in (t,t+72h]. Not confirmed fire.',
    'unit': 'municipality-hour, five municipalities only; not stands or municipal mean meteorology',
    'train': '2021-04-01 through 2022, full final 72h of each year purged',
    'validation': '2023, full final 72h purged; model C and threshold selection only here',
    'test': '2025, full final 72h purged; already examined in prior studies, exploratory and not independent',
    'spatial_scope': 'All five municipalities in training and evaluation; NOT spatial generalization and NOT original Estudo MS G2.',
    'features': 'UTC month/hour sin/cos, municipality identity, GFS temperature/RH/wind at t, log1p reference detections in (t-27h,t-3h].',
    'recent_detection_lag_hours': 3,
    'lag_sensitivity': 'Fixed fitted full model evaluated with 0h/3h/6h assumed publication lags, same held-out rows. This is input sensitivity, not retraining or proof of actual source availability.',
    'recent_detection_window_hours': 24,
    'historical_availability': 'UNKNOWN. Annual INPE recent-count uses an ASSUMED 3h publication delay. GFS stitched archive lacks original issue/availability times. Observed/valid-before-cutoff does not prove available-before-cutoff. This is sensitivity analysis, not leakage-free operational replay.',
    'weather_source': 'Open-Meteo historical-forecast-api, NOAA gfs_global, same model/location/units as live current estimates. Archived first few run hours stitched hourly; no ERA5 substitution.',
    'weather_docs': 'https://open-meteo.com/en/docs/historical-forecast-api',
    'weather_probe': '2021-04-01 through 2021-04-03 Três Lagoas returned all 72 temperature/RH/wind values; training begins April rather than partial March archive.',
    'comparison': 'Monthly Laplace-smoothed baseline; calendar/municipality; calendar/municipality+current weather; calendar/municipality+weather+recent. Identical complete-case rows in every comparison.',
    'selection': 'StandardScaler fit only train. Logistic C in [0.01,0.1,1,10], minimum validation Brier; maximum validation F1 threshold with conservative highest-threshold tie. No calibration refit or test selection.',
    'uncertainty': '200 paired 14-day time-block bootstrap resamples with all municipalities together, seed42. Conditional fitted-model uncertainty; overlapping 72h labels and model-selection uncertainty remain.',
    'operational_use': 'Exploratory probabilities only; no critical alert, dispatch or validated fire forecast. Live abstains on missing/stale inputs or unrepresented feature ranges.',
    'prospective': {
        'start': '2027-01-01T00:00:00Z',
        'end': '2028-01-01T00:00:00Z',
        'status': 'not_started',
        'requirement': 'Freeze model/hash and policy before start; preserve every issued prediction and actually ingested inputs; separately audit coverage, Brier/AP/calibration and false verification budget. Human-approved policy required.',
    },
}
GFS_HISTORY_HOSTS = frozenset({'historical-forecast-api.open-meteo.com'})


def canonical_digest(value):
    return sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode()
    ).hexdigest()


def make_features(as_of, code, temperature_c, humidity_pct, wind_kmh, recent_count):
    t = pd.Timestamp(as_of)
    if t.tzinfo is None or code not in CODES:
        raise ValueError('UTC-aware timestamp and supported municipality required')
    t = t.tz_convert('UTC')
    raw = [temperature_c, humidity_pct, wind_kmh, recent_count]
    if not all(type(v) in (int, float) and math.isfinite(v) for v in raw) or recent_count < 0:
        raise ValueError('Finite weather and nonnegative recent count required')
    return [
        math.sin(2 * math.pi * (t.month - 1) / 12),
        math.cos(2 * math.pi * (t.month - 1) / 12),
        math.sin(2 * math.pi * t.hour / 24),
        math.cos(2 * math.pi * t.hour / 24),
        temperature_c,
        humidity_pct,
        wind_kmh,
        math.log1p(recent_count),
    ] + [float(code == c) for c in CODES]


def predict_probability(model, features):
    values = np.asarray(features, dtype=float)
    if values.shape != (len(model['feature_names']),) or not np.isfinite(values).all():
        raise ValueError('Invalid feature vector')
    score = float(
        ((values - np.asarray(model['scaler']['mean'])) / np.asarray(model['scaler']['scale']))
        @ np.asarray(model['coefficients'])
        + model['intercept']
    )
    return float(1 / (1 + math.exp(-max(-700, min(700, score)))))


def temporal_counts(cutoffs, detections):
    """Strict future (t,t+72h], strict historical (t-27h,t-3h]."""
    # pandas may infer microseconds for constructed inputs and nanoseconds for parsed
    # sources. Explicit normalization prevents silent hour-window unit errors.
    t = pd.DatetimeIndex(cutoffs).as_unit('ns').asi8
    d = np.sort(pd.DatetimeIndex(detections).as_unit('ns').asi8)
    hour = pd.Timedelta(hours=1).value
    future = np.searchsorted(d, t + 72 * hour, side='right') - np.searchsorted(d, t, side='right')
    recent = np.searchsorted(d, t - 3 * hour, side='right') - np.searchsorted(d, t - 27 * hour, side='right')
    return (future > 0).astype(int), recent


def eligible_cutoffs(index, year):
    """Remove the first incomplete retrospective feature window and final 72h."""
    return (index >= pd.Timestamp(f'{year}-01-02T03:00Z')) & (
        index < pd.Timestamp(f'{year + 1}-01-01T00:00Z') - pd.Timedelta(hours=72)
    )


def normalize_weather(payload):
    if payload.get('utc_offset_seconds') != 0:
        raise ValueError('Weather UTC required')
    hourly, units = payload['hourly'], payload['hourly_units']
    index = pd.to_datetime(hourly['time'], utc=True)
    if index.duplicated().any() or not index.is_monotonic_increasing:
        raise ValueError('Duplicate/unordered GFS hour')
    frame = pd.DataFrame(index=index)
    for source, (target, unit, low, high) in SOURCE_FIELDS.items():
        if units[source] != unit or len(hourly[source]) != len(index):
            raise ValueError('Wrong GFS units/dimensions')
        frame[target] = pd.to_numeric(hourly[source], errors='raise')
        frame.loc[~frame[target].between(low, high), target] = np.nan
    return frame


def fetch_year(root, year, location=None):
    directory = root / 'research/data/forecast-gfs'
    directory.mkdir(parents=True, exist_ok=True)
    locations = (location,) if location is not None else LOCATIONS
    url = 'https://historical-forecast-api.open-meteo.com/v1/forecast?' + urlencode(
        {
            'latitude': ','.join(str(item[2]) for item in locations),
            'longitude': ','.join(str(item[3]) for item in locations),
            'start_date': f'{year}-04-01' if year == 2021 else f'{year}-01-01',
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
        print(f'Fetching GFS {year} {location[0] if location else "all"}', flush=True)
        payload = fetch_bytes(
            url,
            allowed_hosts=GFS_HISTORY_HOSTS,
            allowed_paths={'/v1/forecast'},
            max_bytes=20_000_000,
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
            'id': f'open-meteo-gfs-{year}' + ('-' + location[0] if location else ''),
            'year': year,
            'url': url,
            'sha256': digest,
            'retrieved_at': datetime.now(UTC).isoformat(),
            'model': 'gfs_global',
            'kind': 'model_estimate',
        }
        atomic_json(metadata, record)
    data = json.loads(payload)
    if len(locations) == 1 and isinstance(data, dict):
        data = [data]
    if not isinstance(data, list) or len(data) != len(locations):
        raise ValueError('Expected requested GFS locations')
    return year, [(code, normalize_weather(item)) for (code, *_), item in zip(locations, data)], metadata


def metric(y, p, threshold):
    selected = p >= threshold
    c = _confusion(y, selected)
    calibration = []
    for lower, upper in zip(np.arange(0, 1, 0.1), np.arange(0.1, 1.1, 0.1)):
        mask = (p >= lower) & ((p < upper) if upper < 1 else (p <= 1))
        calibration.append(
            {
                'lower': float(lower),
                'upper': float(upper),
                'samples': int(mask.sum()),
                'mean_probability': float(p[mask].mean()) if mask.any() else None,
                'observed_rate': float(y[mask].mean()) if mask.any() else None,
            }
        )
    ece = sum(
        bin['samples'] / len(y) * abs(bin['mean_probability'] - bin['observed_rate'])
        for bin in calibration
        if bin['samples']
    )
    return {
        'samples': len(y),
        'positives': int(y.sum()),
        'prevalence': float(y.mean()),
        'ap': float(average_precision_score(y, p)) if len(np.unique(y)) > 1 else None,
        'brier': float(brier_score_loss(y, p)),
        'threshold': threshold,
        'confusion': c,
        'precision': c['tp'] / (c['tp'] + c['fp']) if selected.any() else None,
        'recall': c['tp'] / int(y.sum()) if y.sum() else None,
        'false_positive_fraction_of_selected': c['fp'] / int(selected.sum()) if selected.any() else None,
        'false_positive_municipality_hours': c['fp'],
        'calibration': calibration,
        'ece_10_equal_width': ece,
    }


def uncertainty(frame, y, probabilities):
    blocks = ((frame.as_of - pd.Timestamp('2025-01-01', tz='UTC')).dt.days // 14).to_numpy()
    groups = [np.flatnonzero(blocks == b) for b in np.unique(blocks)]
    rng = np.random.default_rng(42)
    samples = {name: [] for name in probabilities}
    pairs = {'weather_vs_calendar': [], 'recent_vs_weather': [], 'full_vs_monthly': []}
    for _ in range(200):
        ix = np.concatenate([groups[i] for i in rng.integers(0, len(groups), len(groups))])
        if len(np.unique(y[ix])) < 2:
            continue
        scores = {}
        for name, p in probabilities.items():
            scores[name] = [float(average_precision_score(y[ix], p[ix])), float(np.mean((y[ix] - p[ix]) ** 2))]
            samples[name].append(scores[name])
        for name, a, b in [
            ('weather_vs_calendar', 'weather', 'calendar'),
            ('recent_vs_weather', 'full', 'weather'),
            ('full_vs_monthly', 'full', 'monthly'),
        ]:
            pairs[name].append(np.subtract(scores[a], scores[b]).tolist())

    def interval(rows):
        if not rows:
            return {'ap_95': [None, None], 'brier_95': [None, None], 'resamples': 0}
        q = np.quantile(rows, [0.025, 0.975], axis=0)
        return {'ap_95': q[:, 0].tolist(), 'brier_95': q[:, 1].tolist(), 'resamples': len(rows)}

    return {
        'method': 'paired 14-day blocks; all municipalities together; fixed fitted models; seed42',
        'models': {name: interval(rows) for name, rows in samples.items()},
        'deltas': {name: interval(rows) for name, rows in pairs.items()},
        'limitations': 'Exploratory, conditional on fitted models; not selection uncertainty or independent hourly trials.',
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
    assignments, audit = assign_detections(observations, municipalities)
    assigned = pd.DataFrame(assignments)
    print(f'Assignment columns: {list(assigned)}', flush=True)
    # Small single-location requests avoid slow provider-side multi-location scans.
    tasks = [(year, location) for year in YEARS if year != 2022 for location in LOCATIONS]
    tasks.append((2022, None))  # Reuse already archived complete regional response.
    with ThreadPoolExecutor(max_workers=4) as pool:
        weather = list(pool.map(lambda task: fetch_year(root, *task), tasks))
    rows, coverage = [], []
    for year, locations, metadata in weather:
        sources.append(metadata)
        for code, hours in locations:
            # Require full recent window within each archive and future target fully in year.
            eligible = eligible_cutoffs(hours.index, year)
            coverage.append(
                {
                    'year': year,
                    'municipality_code': code,
                    'total_hours': len(hours),
                    'eligible_hours': int(eligible.sum()),
                    'complete_hours': int(hours.loc[eligible].notna().all(axis=1).sum()),
                    'valid_hours': {field: int(hours.loc[eligible, field].notna().sum()) for field in WEATHER_FEATURES},
                }
            )
            h = hours.loc[eligible].dropna().copy()
            d = assigned.loc[assigned.municipality_code.eq(code) & assigned.source_year.eq(year), 'observed_at']
            label, recent = temporal_counts(h.index, d)
            h['as_of'] = h.index
            h['municipality_code'] = code
            h['label'] = label
            h['recent_count'] = recent
            h['month'] = h.index.month
            h['split'] = 'train' if year in (2021, 2022) else 'validation' if year == 2023 else 'test'
            for i, name in enumerate(FEATURE_NAMES):
                if name not in h:
                    if name == 'month_sin':
                        h[name] = np.sin(2 * np.pi * (h.index.month - 1) / 12)
                    elif name == 'month_cos':
                        h[name] = np.cos(2 * np.pi * (h.index.month - 1) / 12)
                    elif name == 'hour_sin':
                        h[name] = np.sin(2 * np.pi * h.index.hour / 24)
                    elif name == 'hour_cos':
                        h[name] = np.cos(2 * np.pi * h.index.hour / 24)
                    elif name == 'recent_detections_log1p':
                        h[name] = np.log1p(recent)
                    else:
                        h[name] = float(name == 'municipality_' + code)
            rows.append(h.reset_index(drop=True))
    frame = pd.concat(rows, ignore_index=True).sort_values(['as_of', 'municipality_code']).reset_index(drop=True)
    train = frame.split.eq('train').to_numpy()
    val = frame.split.eq('validation').to_numpy()
    test = frame.split.eq('test').to_numpy()
    y = frame.label.to_numpy(dtype=int)
    # Persist exact dataset fingerprint, without claiming archived inputs were available at cutoff.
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
    geography = ['municipality_' + c for c in CODES]
    sets = {
        'calendar': BASE_FEATURES + geography,
        'weather': BASE_FEATURES + WEATHER_FEATURES + geography,
        'full': FEATURE_NAMES,
    }
    for name, features in sets.items():
        print(f'Fitting {name} on {int(train.sum())} rows', flush=True)
        x = frame[features].to_numpy(float)
        scaler = StandardScaler().fit(x[train])
        scaled = scaler.transform(x)
        candidates = []
        for c in (0.01, 0.1, 1, 10):
            estimator = LogisticRegression(C=c, max_iter=500, solver='lbfgs', random_state=42).fit(
                scaled[train], y[train]
            )
            p = estimator.predict_proba(scaled)[:, 1]
            candidates.append((float(brier_score_loss(y[val], p[val])), c, estimator, p))
        loss, c, estimator, p = min(candidates, key=lambda item: (item[0], item[1]))
        selection[name] = {
            'C': c,
            'validation_brier': loss,
            'candidates': [{'C': v[1], 'validation_brier': v[0]} for v in candidates],
        }
        predictions[name] = p
        thresholds[name] = _threshold(y[val], p[val])
        fitted[name] = {
            'feature_names': features,
            'scaler': {'mean': scaler.mean_.tolist(), 'scale': scaler.scale_.tolist()},
            'coefficients': estimator.coef_[0].tolist(),
            'intercept': float(estimator.intercept_[0]),
            'threshold': thresholds[name],
            'C': c,
            'training_ranges': {
                f: {'min': float(frame.loc[train, f].min()), 'max': float(frame.loc[train, f].max())} for f in features
            },
        }
    metrics = {
        split: {name: metric(y[mask], p[mask], thresholds[name]) for name, p in predictions.items()}
        for split, mask in [('train', train), ('validation', val), ('test', test)]
    }
    testframe = frame.loc[test].reset_index(drop=True)
    print('Computing paired uncertainty', flush=True)
    intervals = uncertainty(testframe, y[test], {name: p[test] for name, p in predictions.items()})
    errors = []
    testp = predictions['full'][test]
    for field, values in [('municipality_code', list(CODES)), ('month', list(range(1, 13)))]:
        for value in values:
            mask = testframe[field].eq(value).to_numpy()
            if mask.any():
                errors.append(
                    {'group': field, 'value': value, **metric(y[test][mask], testp[mask], thresholds['full'])}
                )
    improvements = {
        name: {
            'ap': (metrics['test'][name]['ap'] > metrics['test']['monthly']['ap'])
            if metrics['test'][name]['ap'] is not None and metrics['test']['monthly']['ap'] is not None
            else None,
            'brier': metrics['test'][name]['brier'] < metrics['test']['monthly']['brier'],
        }
        for name in ('calendar', 'weather', 'full')
    }
    lag_sensitivity = {}
    for lag_hours in (0, 3, 6):
        sensitive = testframe[FEATURE_NAMES].to_numpy(float)
        for code in CODES:
            mask = testframe.municipality_code.eq(code).to_numpy()
            d = assigned.loc[assigned.municipality_code.eq(code) & assigned.source_year.eq(2025), 'observed_at']
            # Shift only the retrospective count's endpoint, preserving identical rows/labels.
            shifted = pd.DatetimeIndex(testframe.loc[mask, 'as_of']) - pd.Timedelta(hours=lag_hours - 3)
            _, counts = temporal_counts(shifted, d)
            sensitive[mask, FEATURE_NAMES.index('recent_detections_log1p')] = np.log1p(counts)
        full = fitted['full']
        score = ((sensitive - np.asarray(full['scaler']['mean'])) / np.asarray(full['scaler']['scale'])) @ np.asarray(
            full['coefficients']
        ) + full['intercept']
        lag_sensitivity[str(lag_hours)] = metric(
            y[test], 1 / (1 + np.exp(-np.clip(score, -700, 700))), thresholds['full']
        )
    model = {
        'schema_version': 'foresttwin.forecast-model.v1',
        'model_version': MODEL_VERSION,
        'kind': 'logistic_regression',
        'generated_at': datetime.now(UTC).isoformat(),
        'data_origin': 'external',
        'status': 'exploratory_retrospective',
        'target': PROTOCOL['target'],
        'horizon_hours': 72,
        'municipality_codes': list(CODES),
        'reference_satellite': 'AQUA_M-T',
        'weather_model': 'gfs_global',
        'recent_detection_lag_hours': 3,
        'recent_detection_window_hours': 24,
        'feature_set': 'utc-calendar-municipality-gfs-current-reference-recent-v1',
        'baseline': {'version': 'train-month-laplace-v1', 'month_probabilities': {str(m): v for m, v in rates.items()}},
        'geometry_version': '2019',
        'geometry_source_sha256': sources[0]['sha256'],
        'geometry_sha256': sources[0]['sha256'],
        'dataset_sha256': dataset_digest,
        'protocol_sha256': canonical_digest(PROTOCOL),
        'source_sha256s': sorted(s['sha256'] for s in sources),
        'code_sha256': sha256(Path(__file__).read_bytes()).hexdigest(),
        'training_period': PROTOCOL['train'],
        'validation_period': PROTOCOL['validation'],
        'historical_availability': 'assumed_not_verified',
        'operationally_validated': False,
        **fitted['full'],
    }
    model['trained_at'] = model['generated_at']
    model['frozen_at'] = model['generated_at']
    model['feature_set_version'] = model['feature_set']
    model['sha256'] = canonical_digest(model)
    evaluation = {
        'schema_version': 'foresttwin.forecast-evaluation.v1',
        'model_version': MODEL_VERSION,
        'model_sha256': model['sha256'],
        'generated_at': datetime.now(UTC).isoformat(),
        'status': 'exploratory_retrospective',
        'data_origin': 'external',
        'dataset_sha256': dataset_digest,
        'protocol': PROTOCOL,
        'sources': sources,
        'coverage': coverage,
        'sample_count': len(frame),
        'metrics': metrics,
        'selection': selection,
        'uncertainty': intervals,
        'error_groups': errors,
        'assumed_publication_lag_sensitivity_hours': lag_sensitivity,
        'models': fitted,
        'monthly_rates': rates,
        'reference_observations_ms_by_year': {
            str(year): int(sum(d.source_year == year for d in observations)) for year in YEARS
        },
        'reference_observations_region_by_year': {
            str(year): int((assigned.source_year.eq(year) & assigned.municipality_code.isin(CODES)).sum())
            for year in YEARS
        },
        'conclusion': {
            'improves_monthly': improvements,
            'operationally_validated': False,
            'independent_test_completed': False,
            'spatial_test_completed': False,
            'text': 'Exploratory hourly municipal orbital-detection probabilities. Annual recent-count availability is assumed, GFS archive issue times unavailable, 2025 already seen. No field or operational validation.',
        },
    }
    out = root / 'public/forecast'
    out.mkdir(parents=True, exist_ok=True)
    # Immutable complete bundle first, mutable publication last.
    versions = root / 'research/data/builds/forecast' / model['sha256']
    versions.mkdir(parents=True, exist_ok=True)
    audit_frame = frame[['as_of', 'municipality_code', 'split', 'label'] + FEATURE_NAMES].copy()
    for name, p in predictions.items():
        audit_frame['probability_' + name] = p
    audit_frame.to_csv(versions / 'retrospective-predictions.csv.gz', index=False, compression='gzip')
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
                'metrics': {
                    n: {k: metrics['test'][n][k] for k in ('ap', 'brier', 'precision', 'recall')}
                    for n in metrics['test']
                },
            }
        ),
        flush=True,
    )
    return model, evaluation


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    build(parser.parse_args().repo_root.resolve())
