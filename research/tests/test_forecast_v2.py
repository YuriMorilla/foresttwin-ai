import math

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.forecast_training import CODES
from foresttwin_study.forecast_v2 import (
    FEATURE_NAMES,
    FEATURE_SETS,
    complete,
    daily_frame,
    judge,
    live_features,
    make_features,
    normalize_hourly,
    top_k,
    training_features,
)


def series(start='2023-06-01T00:00Z', days=70, seed=1):
    rng = np.random.default_rng(seed)
    index = pd.date_range(start, periods=days * 24, freq='h', tz='UTC')
    return pd.DataFrame(
        {
            'temperature_c': rng.uniform(15, 38, len(index)),
            'humidity_pct': rng.uniform(15, 95, len(index)),
            'wind_kmh': rng.uniform(0, 30, len(index)),
            'precipitation_mm': np.where(rng.random(len(index)) < 0.05, rng.uniform(0, 8, len(index)), 0.0),
            'vpd_kpa': np.nan,
        },
        index=index,
    )


def test_feature_sets_share_the_complete_case_columns():
    assert set(FEATURE_SETS['full']) == set(FEATURE_NAMES)
    for names in FEATURE_SETS.values():
        assert set(names) <= set(FEATURE_NAMES)
    assert set(FEATURE_SETS['drought']) - set(FEATURE_SETS['calendar']) == {
        n for n in FEATURE_NAMES if n.startswith(('rain_', 'dry_', 'fma', 'vpd_', 'humidity_min', 'temperature_max'))
    }


def test_training_and_live_features_are_identical():
    hours = series()
    cutoffs = pd.date_range('2023-07-10T00:00Z', periods=100, freq='7h', tz='UTC')
    counts = np.arange(len(cutoffs)) % 4
    trained = training_features(hours, cutoffs, CODES[2], counts)
    for t, count, row in zip(cutoffs, counts, trained, strict=True):
        assert live_features(hours, t, CODES[2], int(count)) == row
        assert complete(row)


def test_live_off_hour_cutoff_matches_training_contract():
    hours = series()
    row = live_features(hours, pd.Timestamp('2023-07-20T14:37Z'), CODES[0], 1)
    assert complete(row)
    assert row['temperature_c'] == hours.loc[pd.Timestamp('2023-07-20T14:00Z'), 'temperature_c']


def test_missing_inputs_abstain_instead_of_inventing_values():
    hours = series()
    t = pd.Timestamp('2023-07-20T12:00Z')
    hours.loc[t - pd.Timedelta(hours=3), 'precipitation_mm'] = np.nan
    row = live_features(hours, t, CODES[0], 0)
    assert row['rain_24h_log1p'] is None and not complete(row)
    hours = series()
    hours.loc[t, 'temperature_c'] = np.nan
    assert live_features(hours, t, CODES[0], 0)['temperature_c'] is None
    # No history at all: every drought feature is unknown, calendar stays.
    short = series('2023-07-20T00:00Z', 1)
    row = live_features(short, pd.Timestamp('2023-07-20T12:00Z'), CODES[0], 0)
    assert row['rain_30d_log1p'] is None and row['fma_log1p'] is None
    assert row['month_sin'] is not None
    assert live_features(series(), t, CODES[0], None)['recent_detections_log1p'] is None


def test_make_features_requires_aware_time_and_known_municipality():
    with pytest.raises(ValueError):
        make_features('2023-07-01T00:00', CODES[0], {}, {}, 0)
    with pytest.raises(ValueError):
        make_features('2023-07-01T00:00Z', '0000000', {}, {}, 0)


def test_normalize_keeps_missing_provider_fields_missing():
    payload = {
        'utc_offset_seconds': 0,
        'hourly': {
            'time': ['2023-07-01T00:00', '2023-07-01T01:00'],
            'temperature_2m': [20.0, None],
            'relative_humidity_2m': [50, 60],
            'wind_speed_10m': [5, 6],
            'precipitation': [0.0, 900.0],
        },
        'hourly_units': {
            'temperature_2m': '°C',
            'relative_humidity_2m': '%',
            'wind_speed_10m': 'km/h',
            'precipitation': 'mm',
        },
    }
    frame = normalize_hourly(payload)
    assert math.isnan(frame.temperature_c.iloc[1])
    assert math.isnan(frame.precipitation_mm.iloc[1])  # out of range
    assert frame.vpd_kpa.isna().all()
    payload['hourly_units']['precipitation'] = 'inch'
    with pytest.raises(ValueError):
        normalize_hourly(payload)


def test_top_k_selects_per_day_across_municipalities():
    as_of = pd.DatetimeIndex(
        ['2025-07-01T01:00Z', '2025-07-01T02:00Z', '2025-07-01T02:00Z', '2025-07-02T05:00Z', '2025-07-02T06:00Z'],
    )
    frame = pd.DataFrame({'as_of': as_of, 'municipality_code': ['a', 'a', 'b', 'a', 'b']})
    y = np.array([1, 0, 1, 0, 0])
    p = np.array([0.9, 0.8, 0.1, 0.5, 0.4])
    one = top_k(frame, y, p, 1)
    assert one['selected'] == 2 and one['true_positives'] == 1 and one['false_positives'] == 1
    assert one['precision'] == 0.5 and one['recall_positive_municipality_hours'] == 0.5
    assert one['false_positives_per_day'] == 0.5
    two = top_k(frame, y, p, 2)
    assert two['selected'] == 4 and two['false_positives'] == 3


def test_daily_label_starts_after_the_last_issuance_of_the_day():
    day = pd.date_range('2025-07-01T00:00Z', periods=24, freq='h')
    frame = pd.DataFrame({'as_of': day, 'municipality_code': CODES[0], 'split': 'test'})
    p = np.linspace(0, 0.5, 24)
    same_day = {CODES[0]: pd.DatetimeIndex(['2025-07-01T20:00Z'])}
    daily = daily_frame(frame, {'m': p}, same_day)
    assert daily.label.tolist() == [0] and daily.m.tolist() == [0.5]
    later = {CODES[0]: pd.DatetimeIndex(['2025-07-04T23:59Z'])}
    assert daily_frame(frame, {'m': p}, later).label.tolist() == [1]
    beyond = {CODES[0]: pd.DatetimeIndex(['2025-07-05T00:01Z'])}
    assert daily_frame(frame, {'m': p}, beyond).label.tolist() == [0]
    # Partial days are left out.
    assert daily_frame(frame.iloc[:23], {'m': p[:23]}, later).empty


def _delta(ap, brier):
    return {'ap_95': list(ap), 'brier_95': list(brier), 'resamples': 200}


def test_criterion_needs_both_intervals_to_exclude_zero():
    metrics = {n: {'ap': 0.2, 'brier': 0.05} for n in ('drought', 'weather', 'full')}
    deltas = {
        'drought_vs_calendar': _delta((0.01, 0.03), (-0.002, -0.001)),
        'weather_vs_calendar': _delta((-0.01, 0.02), (-0.002, -0.001)),
        'full_vs_calendar': _delta((-0.02, 0.01), (-0.001, 0.002)),
    }
    verdicts, winners, text = judge(deltas, metrics)
    assert winners == ['drought']
    assert verdicts['weather']['verdict'] == 'partial'
    assert verdicts['full']['verdict'] == 'not_distinguishable_from_calendar'
    assert 'drought' in text
    deltas['drought_vs_calendar'] = _delta((-0.01, 0.03), (-0.002, 0.001))
    _, winners, text = judge(deltas, metrics)
    assert winners == [] and text.startswith('Nenhum conjunto')


def test_numpy_scalars_are_valid_inputs_and_booleans_are_not():
    row = live_features(series(), pd.Timestamp('2023-07-20T12:00Z'), CODES[0], np.int64(2))
    assert row['recent_detections_log1p'] == pytest.approx(math.log1p(2))
    assert live_features(series(), pd.Timestamp('2023-07-20T12:00Z'), CODES[0], True)['recent_detections_log1p'] is None


def test_published_v2_artifacts_are_shadow_and_match_their_manifest():
    import hashlib
    import json
    from pathlib import Path

    from foresttwin_study.forecast_live import digest

    root = Path(__file__).resolve().parents[2] / 'public/forecast/v2'
    manifest = json.loads((root / 'manifest.json').read_text(encoding='utf8'))
    for name, entry in manifest['artifacts'].items():
        assert hashlib.sha256((root / name).read_bytes()).hexdigest() == entry['sha256']
    model = json.loads((root / 'model.json').read_text(encoding='utf8'))
    assert model['operational_role'] == 'shadow' and model['operationally_validated'] is False
    assert digest({k: v for k, v in model.items() if k != 'sha256'}) == model['sha256'] == manifest['model_sha256']
    assert model['feature_names'] == FEATURE_SETS['full']
    evaluation = json.loads((root / 'evaluation.json').read_text(encoding='utf8'))
    assert evaluation['conclusion']['test_already_examined'] is True
    assert model['beats_calendar_on_test'] == bool(evaluation['conclusion']['beats_calendar'])
    # v1 stays primary and untouched.
    v1 = json.loads((root.parent / 'model.json').read_text(encoding='utf8'))
    assert v1['model_version'] == 'gfs-reference-72h-v1'
