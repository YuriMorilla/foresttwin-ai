"""Live cell risk: same features, abstention on missing inputs, coverage of INPE batches."""

import math

import numpy as np
import pandas as pd

from foresttwin_study.cells.live import detections_from_snapshot, probability

AS_OF = pd.Timestamp('2025-08-20T04:00Z')


def test_probability_is_logistic_and_abstains_on_missing_features():
    model = {
        'feature_names': ['a', 'b'],
        'scaler': {'mean': [0, 0], 'scale': [1, 1]},
        'coefficients': [1.0, 0.0],
        'intercept': 0.0,
    }
    features = pd.DataFrame({'a': [0.0, np.nan], 'b': [5.0, 1.0]})
    p = probability(model, features)
    assert p[0] == 0.5 and math.isnan(p[1])


def snapshot(slots, detections=()):
    return {'batches': [{'slot': s.isoformat()} for s in slots], 'detections': list(detections)}


def test_detection_window_needs_every_ten_minute_batch():
    slots = pd.date_range(AS_OF - pd.Timedelta(hours=72), AS_OF - pd.Timedelta(hours=3), freq='10min')
    det = {'satellite': 'AQUA_M-T', 'observed_at': '2025-08-19T17:00:00Z', 'latitude': -20.5, 'longitude': -52.0}
    other = det | {'satellite': 'NOAA-20'}
    frame, coverage, detail = detections_from_snapshot(snapshot(slots, [det, other]), AS_OF)
    assert coverage is not None and detail['missing_batches'] == 0
    assert len(frame) == 1  # reference satellite only, as in training
    _, gap, detail = detections_from_snapshot(snapshot(slots.delete(5)), AS_OF)
    assert gap is None and detail['missing_batches'] == 1
