import numpy as np
import pytest
from sklearn.metrics import average_precision_score

from foresttwin_study.cells.evaluate import Ranked, block_ids, calibration_quantiles, judge, paired_bootstrap


def test_ap_matches_sklearn_with_and_without_ties():
    rng = np.random.default_rng(0)
    y = (rng.random(5000) < 0.02).astype(int)
    p = rng.random(5000)
    assert Ranked(y, p).ap() == pytest.approx(average_precision_score(y, p))
    tied = np.round(p, 1)
    assert Ranked(y, tied).ap() == pytest.approx(average_precision_score(y, tied))


def test_weights_equal_duplicated_rows():
    y = np.array([1, 0, 0, 1, 0])
    p = np.array([0.9, 0.8, 0.8, 0.3, 0.1])
    w = np.array([2, 1, 3, 1, 2], dtype=float)
    dup_y, dup_p = np.repeat(y, w.astype(int)), np.repeat(p, w.astype(int))
    r = Ranked(y, p)
    assert r.ap(w) == pytest.approx(average_precision_score(dup_y, dup_p))
    assert r.brier(w) == pytest.approx(np.mean((dup_y - dup_p) ** 2))


def test_block_ids_group_fourteen_days():
    days = np.array(['2025-01-01', '2025-01-14', '2025-01-15'], dtype='datetime64[D]')
    assert block_ids(days).tolist() == [0, 0, 1]


def test_bootstrap_intervals_and_judge():
    rng = np.random.default_rng(1)
    y = (rng.random(20000) < 0.05).astype(int)
    good = np.clip(y * 0.5 + rng.random(20000) * 0.3, 0, 1)
    base = rng.random(20000) * 0.1
    blocks = np.repeat(np.arange(40), 500)
    out = paired_bootstrap(y, {'calendar': base, 'full': good}, blocks, [('full', 'calendar')], reps=50)
    d = out['deltas']['full_vs_calendar']
    assert d['ap_95'][0] > 0 and d['resamples'] == 50
    verdicts, winners = judge(out['deltas'], {'full': {'ap': 0.9, 'brier': 0.1}}, ['full'])
    assert winners == ['full'] and verdicts['full']['verdict'] == 'beats_calendar'


def test_calibration_quantiles_have_equal_counts():
    p = np.linspace(0, 1, 100)
    y = (p > 0.5).astype(int)
    rows = calibration_quantiles(y, p, bins=4)
    assert [r['samples'] for r in rows] == [25, 25, 25, 25]
    assert rows[-1]['observed_rate'] == 1.0
