"""Fast weighted metrics for millions of cell-days: AP with ties, Brier, block bootstrap.

Cell-day rows number in the millions while positives number in the hundreds, so
the paired bootstrap resamples 14-day blocks through per-row weights instead of
copying rows. Average precision handles tied scores the way scikit-learn does
(one threshold per distinct score); the calendar baseline gives every cell of a
municipality the same score on a day, so ties are the rule there, not the edge.
"""

from __future__ import annotations

import numpy as np


class Ranked:
    """One model's scores sorted once; AP and Brier then take any row weights."""

    def __init__(self, y: np.ndarray, p: np.ndarray):
        order = np.argsort(-p, kind='stable')
        self.order = order
        self.y = y[order].astype(np.float64)
        self.p = p[order].astype(np.float64)
        sp = self.p
        self.group_end = np.flatnonzero(np.r_[sp[1:] != sp[:-1], True])

    def ap(self, weights: np.ndarray | None = None) -> float | None:
        w = np.ones_like(self.y) if weights is None else weights[self.order]
        tp = np.cumsum(w * self.y)[self.group_end]
        seen = np.cumsum(w)[self.group_end]
        positives = tp[-1]
        if positives <= 0:
            return None
        gained = np.diff(np.r_[0.0, tp])
        with np.errstate(invalid='ignore', divide='ignore'):
            precision = np.where(seen > 0, tp / seen, 0.0)
        return float(np.sum(gained * precision) / positives)

    def brier(self, weights: np.ndarray | None = None) -> float:
        w = np.ones_like(self.y) if weights is None else weights[self.order]
        return float(np.sum(w * (self.y - self.p) ** 2) / np.sum(w))


def block_ids(days: np.ndarray, block_days: int = 14) -> np.ndarray:
    """Block index of each row from its local day (datetime64)."""
    origin = days.min()
    return ((days - origin) / np.timedelta64(1, 'D')).astype(np.int64) // block_days


def paired_bootstrap(y, probabilities: dict, blocks: np.ndarray, pairs, reps: int = 200, seed: int = 42):
    unique, inverse = np.unique(blocks, return_inverse=True)
    ranked = {name: Ranked(y, p) for name, p in probabilities.items()}
    rng = np.random.default_rng(seed)
    samples = {name: [] for name in probabilities}
    deltas = {f'{a}_vs_{b}': [] for a, b in pairs}
    for _ in range(reps):
        multiplicity = np.bincount(rng.integers(0, len(unique), len(unique)), minlength=len(unique)).astype(float)
        weights = multiplicity[inverse]
        if not np.any(weights * y):
            continue
        scores = {name: (r.ap(weights), r.brier(weights)) for name, r in ranked.items()}
        for name, score in scores.items():
            samples[name].append(score)
        for a, b in pairs:
            deltas[f'{a}_vs_{b}'].append((scores[a][0] - scores[b][0], scores[a][1] - scores[b][1]))

    def interval(rows):
        if not rows:
            return {'ap_95': [None, None], 'brier_95': [None, None], 'resamples': 0}
        q = np.quantile(np.array(rows, dtype=float), [0.025, 0.975], axis=0)
        return {'ap_95': q[:, 0].tolist(), 'brier_95': q[:, 1].tolist(), 'resamples': len(rows)}

    return {
        'method': f'paired 14-day blocks, {reps} resamples, seed {seed}; fixed fitted models',
        'models': {name: interval(rows) for name, rows in samples.items()},
        'deltas': {name: interval(rows) for name, rows in deltas.items()},
    }


def calibration_quantiles(y: np.ndarray, p: np.ndarray, bins: int = 10) -> list[dict]:
    """Reliability by equal-count bins of predicted probability (rare events need them)."""
    order = np.argsort(p, kind='stable')
    rows = []
    for part in np.array_split(order, bins):
        if len(part):
            rows.append(
                {
                    'samples': int(len(part)),
                    'mean_probability': float(p[part].mean()),
                    'observed_rate': float(y[part].mean()),
                    'positives': int(y[part].sum()),
                }
            )
    return rows


def judge(deltas: dict, test_metrics: dict, candidates) -> tuple[dict, list[str]]:
    """Pre-registered rule: beats calendar only if both 95% intervals exclude zero."""
    verdicts = {}
    for name in candidates:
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
    return verdicts, [n for n, v in verdicts.items() if v['verdict'] == 'beats_calendar']
