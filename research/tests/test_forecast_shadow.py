import hashlib
import json
from datetime import UTC, datetime, timedelta

import numpy as np
import pandas as pd
import pytest

from foresttwin_study import forecast_live as v1
from foresttwin_study import forecast_shadow as shadow
from foresttwin_study.forecast_v2 import FEATURE_NAMES, MODEL_VERSION, live_features
from foresttwin_study.weather_recent import LOCATIONS

NOW = datetime(2026, 8, 20, 14, 7, tzinfo=UTC)


def payload(end=NOW, days=36, *, gap_at=None):
    index = pd.date_range(end=pd.Timestamp(end).floor('h') + pd.Timedelta(hours=10), periods=days * 24, freq='h')
    rng = np.random.default_rng(3)
    precipitation = np.where(rng.random(len(index)) < 0.03, 4.0, 0.0).tolist()
    if gap_at is not None:
        precipitation[index.get_loc(pd.Timestamp(gap_at, tz='UTC'))] = None
    return {
        'utc_offset_seconds': 0,
        'hourly': {
            'time': [t.strftime('%Y-%m-%dT%H:%M') for t in index],
            'temperature_2m': rng.uniform(20, 36, len(index)).round(1).tolist(),
            'relative_humidity_2m': rng.uniform(20, 90, len(index)).round(0).tolist(),
            'wind_speed_10m': rng.uniform(0, 20, len(index)).round(1).tolist(),
            'precipitation': precipitation,
            'vapour_pressure_deficit': [None] * len(index),
        },
        'hourly_units': {
            'temperature_2m': '°C',
            'relative_humidity_2m': '%',
            'wind_speed_10m': 'km/h',
            'precipitation': 'mm',
            'vapour_pressure_deficit': 'kPa',
        },
    }


def fake_fetch(body, calls):
    def fetch(url, **kwargs):
        calls.append((url, kwargs))
        assert kwargs['allowed_hosts'] == frozenset({'api.open-meteo.com'})
        return json.dumps(body).encode()

    return fetch


def model_for(features, **extra):
    names = list(FEATURE_NAMES)
    return {
        'sha256': 'x' * 64,
        'generated_at': '2026-01-01T00:00:00+00:00',
        'frozen_at': '2026-01-01T00:00:00+00:00',
        'feature_names': names,
        'scaler': {'mean': [0.0] * len(names), 'scale': [1.0] * len(names)},
        'coefficients': [0.0] * len(names),
        'intercept': -2.0,
        'threshold': 0.2,
        'training_ranges': {n: {'min': -1e9, 'max': 1e9} for n in names},
        **extra,
    }


def test_acquire_stores_hash_addressed_bytes_and_refetches_at_most_hourly(tmp_path):
    calls = []
    location = LOCATIONS[0]
    first = shadow.acquire(tmp_path, location, NOW, fetch=fake_fetch(payload(), calls))
    assert first['status'] == 'available' and len(calls) == 1
    raw = tmp_path / shadow.RAW / (first['sha256'] + '.json')
    assert hashlib.sha256(raw.read_bytes()).hexdigest() == first['sha256']
    assert 'past_days=35' in calls[0][0] and 'precipitation' in calls[0][0]
    again = shadow.acquire(tmp_path, location, NOW + timedelta(minutes=50), fetch=fake_fetch(payload(), calls))
    assert again == first and len(calls) == 1
    shadow.acquire(tmp_path, location, NOW + timedelta(minutes=70), fetch=fake_fetch(payload(), calls))
    assert len(calls) == 2


def test_failed_acquisition_is_recorded_not_invented(tmp_path):
    def broken(url, **kwargs):
        raise TimeoutError('slow')

    attempt = shadow.acquire(tmp_path, LOCATIONS[0], NOW, fetch=broken)
    assert attempt['status'] == 'unavailable' and 'sha256' not in attempt
    with pytest.raises(ValueError, match='UNAVAILABLE'):
        shadow.weather_history(tmp_path, attempt, NOW)


def test_history_rejects_future_acquisition_stale_data_and_tampering(tmp_path):
    attempt = shadow.acquire(tmp_path, LOCATIONS[0], NOW, fetch=fake_fetch(payload(), []))
    with pytest.raises(ValueError, match='AFTER_AS_OF'):
        shadow.weather_history(tmp_path, attempt, NOW - timedelta(minutes=1))
    with pytest.raises(ValueError, match='OLDER_THAN_3H'):
        shadow.weather_history(tmp_path, attempt, NOW + timedelta(hours=3, minutes=1))
    assert not shadow.weather_history(tmp_path, attempt, NOW + timedelta(minutes=5)).empty
    (tmp_path / shadow.RAW / (attempt['sha256'] + '.json')).write_bytes(b'{}')
    with pytest.raises(ValueError, match='HASH'):
        shadow.weather_history(tmp_path, attempt, NOW + timedelta(minutes=5))


def test_shadow_issue_scores_the_same_features_as_training(tmp_path):
    attempt = shadow.acquire(tmp_path, LOCATIONS[0], NOW, fetch=fake_fetch(payload(), []))
    as_of = NOW + timedelta(minutes=2)
    hours = shadow.weather_history(tmp_path, attempt, as_of)
    row = shadow.issue(model_for(None), None, as_of, LOCATIONS[0][0], LOCATIONS[0][1], attempt, None, hours, 2)
    assert row['status'] == 'issued' and row['role'] == 'shadow'
    assert row['probability'] == pytest.approx(1 / (1 + np.exp(2.0)))
    assert row['features'] == live_features(hours, as_of, LOCATIONS[0][0], 2)
    assert 'SHADOW_MODEL_NOT_PRIMARY' in row['reason_codes']
    assert row['model_version'] == MODEL_VERSION


def test_shadow_abstains_on_missing_rain_hour_and_missing_inpe_coverage(tmp_path):
    as_of = NOW + timedelta(minutes=2)
    gap = pd.Timestamp(NOW).floor('h') - pd.Timedelta(hours=5)
    attempt = shadow.acquire(tmp_path, LOCATIONS[0], NOW, fetch=fake_fetch(payload(gap_at=gap.tz_localize(None)), []))
    hours = shadow.weather_history(tmp_path, attempt, as_of)
    row = shadow.issue(model_for(None), None, as_of, LOCATIONS[0][0], LOCATIONS[0][1], attempt, None, hours, 2)
    assert row['status'] == 'abstained' and row['probability'] is None
    assert any(
        code.startswith('MODEL_INPUT_OR_SCORE_INVALID:INPUT_MISSING:rain_24h_log1p') for code in row['reason_codes']
    )
    full = shadow.acquire(tmp_path / 'b', LOCATIONS[0], NOW, fetch=fake_fetch(payload(), []))
    hours = shadow.weather_history(tmp_path / 'b', full, as_of)
    row = shadow.issue(model_for(None), None, as_of, LOCATIONS[0][0], LOCATIONS[0][1], full, None, hours, None)
    assert row['status'] == 'abstained' and 'INPE_27H_PUBLICATION_COVERAGE_INCOMPLETE' in row['reason_codes']


def test_shadow_rows_record_immutably_in_their_own_cohort(tmp_path):
    import sqlite3

    attempt = shadow.acquire(tmp_path, LOCATIONS[0], NOW, fetch=fake_fetch(payload(), []))
    as_of = NOW + timedelta(minutes=2)
    hours = shadow.weather_history(tmp_path, attempt, as_of)
    model = model_for(None)
    row = shadow.issue(model, None, as_of, LOCATIONS[0][0], LOCATIONS[0][1], attempt, None, hours, 1)
    db = sqlite3.connect(':memory:')
    v1.initialize(db)
    v1.pin_model(db, model['sha256'], as_of)
    saved = v1.record_forecast(db, json.loads(json.dumps(row)), model['sha256'])
    assert saved['id'] == row['id']
    with pytest.raises(ValueError, match='NEW_COHORT'):
        v1.pin_model(db, 'y' * 64, as_of)


def test_load_model_requires_the_v2_shadow_contract_and_frozen_build(tmp_path):
    names = list(FEATURE_NAMES)
    body = {
        **model_for(None),
        'schema_version': 'foresttwin.forecast-model.v2',
        'model_version': MODEL_VERSION,
        'operational_role': 'shadow',
        'reference_satellite': 'AQUA_M-T',
        'horizon_hours': 72,
        'recent_detection_lag_hours': 3,
        'recent_detection_window_hours': 24,
        'feature_names': names,
    }
    body.pop('sha256')
    body['sha256'] = v1.digest(body)
    path = tmp_path / shadow.MODEL_PATH
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(body), encoding='utf8')
    with pytest.raises(OSError):
        shadow.load_model(tmp_path)  # no frozen local build
    frozen = tmp_path / 'research/data/builds/forecast' / body['sha256']
    frozen.mkdir(parents=True)
    (frozen / 'model.json').write_text(json.dumps(body), encoding='utf8')
    manifest = {
        'model_sha256': body['sha256'],
        'artifacts': {'model.json': {'sha256': hashlib.sha256(path.read_bytes()).hexdigest()}},
    }
    (frozen / 'manifest.json').write_text(json.dumps(manifest), encoding='utf8')
    assert shadow.load_model(tmp_path)['sha256'] == body['sha256']
    primary = dict(body, operational_role='primary')
    primary.pop('sha256')
    primary['sha256'] = v1.digest(primary)
    path.write_text(json.dumps(primary), encoding='utf8')
    with pytest.raises(ValueError, match='CONTRACT'):
        shadow.load_model(tmp_path)
