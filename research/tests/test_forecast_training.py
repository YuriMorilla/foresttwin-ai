"""Temporal boundaries and portable model arithmetic, without network calls."""

import math

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.forecast_training import (
    CODES,
    FEATURE_NAMES,
    canonical_digest,
    eligible_cutoffs,
    make_features,
    metric,
    normalize_weather,
    predict_probability,
    temporal_counts,
    uncertainty,
)


def test_no_cutoff_or_future_detection_can_enter_recent_window():
    t = pd.Timestamp('2023-08-05T12:00Z')
    d = pd.DatetimeIndex(
        [t - pd.Timedelta(hours=h) for h in (28, 27, 26, 3, 2, 0)]
        + [t + pd.Timedelta(hours=72), t + pd.Timedelta(hours=73)]
    )
    label, recent = temporal_counts(pd.DatetimeIndex([t]), d)
    assert label.tolist() == [1]
    assert recent.tolist() == [2]  # -26h and -3h; exclude -27h, -2h and t.
    assert temporal_counts([t], pd.DatetimeIndex([t, t + pd.Timedelta(hours=73)]))[0].tolist() == [0]


def test_full_year_end_purge_and_recent_window_boundary():
    index = pd.DatetimeIndex(['2023-01-02T02:00Z', '2023-01-02T03:00Z', '2023-12-28T23:00Z', '2023-12-29T00:00Z'])
    assert eligible_cutoffs(index, 2023).tolist() == [False, True, True, False]


def test_live_features_have_exact_training_order_utc_and_log_count():
    f = make_features('2023-07-01T03:00:00-03:00', CODES[0], 30.0, 20.0, 15.0, 2)
    assert len(f) == len(FEATURE_NAMES)
    assert f[0] == pytest.approx(0, abs=1e-15)
    assert f[1] == pytest.approx(-1)
    assert f[2] == pytest.approx(1)  # 06h UTC
    assert f[3] == pytest.approx(0, abs=1e-15)
    assert f[4:7] == [30, 20, 15]
    assert f[7] == pytest.approx(math.log(3))
    assert f[8:] == [1, 0, 0, 0, 0]
    with pytest.raises(ValueError):
        make_features('2023-07-01', CODES[0], 30.0, 20.0, 15.0, 2)
    with pytest.raises(ValueError):
        make_features('2023-07-01T00:00Z', CODES[0], 30.0, 20.0, 15.0, -1)


def test_portable_scaler_logistic_probability_and_digest():
    model = {
        'feature_names': ['a', 'b'],
        'scaler': {'mean': [10, 2], 'scale': [2, 4]},
        'coefficients': [0.5, -1],
        'intercept': -0.3,
    }
    assert predict_probability(model, [12, 6]) == pytest.approx(1 / (1 + math.exp(0.8)))
    assert canonical_digest({'a': 1, 'b': 2}) == canonical_digest({'b': 2, 'a': 1})
    with pytest.raises(ValueError):
        predict_probability(model, [1, float('nan')])


def test_missing_weather_is_not_converted_to_zero_and_units_must_match():
    p = {
        'utc_offset_seconds': 0,
        'hourly': {
            'time': ['2023-01-01T00:00'],
            'temperature_2m': [None],
            'relative_humidity_2m': [40],
            'wind_speed_10m': [5],
        },
        'hourly_units': {'temperature_2m': '°C', 'relative_humidity_2m': '%', 'wind_speed_10m': 'km/h'},
    }
    assert np.isnan(normalize_weather(p).iloc[0].temperature_c)
    p['hourly_units']['wind_speed_10m'] = 'm/s'
    with pytest.raises(ValueError):
        normalize_weather(p)


def test_no_positive_group_keeps_undefined_metrics_null():
    result = metric(np.zeros(3, dtype=int), np.array([0.1, 0.2, 0.3]), 0.5)
    assert result['ap'] is None and result['recall'] is None and result['precision'] is None
    assert result['confusion'] == {'tn': 3, 'fp': 0, 'fn': 0, 'tp': 0}


def test_uncertainty_with_no_positive_support_is_null_not_invented():
    frame = pd.DataFrame({'as_of': pd.date_range('2025-01-01', periods=5, tz='UTC')})
    probabilities = {name: np.full(5, 0.05) for name in ('monthly', 'calendar', 'weather', 'full')}
    result = uncertainty(frame, np.zeros(5, dtype=int), probabilities)
    assert result['models']['full'] == {'ap_95': [None, None], 'brier_95': [None, None], 'resamples': 0}
