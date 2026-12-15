"""Frozen retrospective estimates of future *orbital detections*.

Fit uses 2021–2022 only. C and experimental F1 thresholds use 2023 only;
2025 never enters fitting, scaling, selection or threshold choice. The fixed
five-municipality/day research budget is statewide, then measured separately
on the temporal and spatial test subsets. It does not create operational alerts.
"""

import json
import platform
from collections.abc import Mapping
from dataclasses import asdict, dataclass
from hashlib import sha256
from importlib.metadata import version

import numpy as np
import pandas as pd
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, precision_recall_curve
from sklearn.preprocessing import StandardScaler

from .dataset import FEATURE_COLUMNS, validate_partitions

MODEL_VERSION = 'calendar-geography-logistic-v1'
POLICY_VERSION = 'validation-f1-statewide-top5-research-v1'
TRANSFORMED_FEATURES = [
    'sin_day_of_year',
    'cos_day_of_year',
    'sin_day_of_week',
    'cos_day_of_week',
    'log_area_m2',
    'centroid_longitude',
    'centroid_latitude',
]
C_GRID = (0.01, 0.1, 1.0, 10.0)
TEST_SPLITS = ('temporal_test', 'spatial_test')


@dataclass(frozen=True)
class EvaluationReport:
    metadata: dict
    model: dict
    baseline: dict
    validation: dict
    metrics: dict
    predictions: list[dict]
    errors: dict

    def to_dict(self) -> dict[str, object]:
        return asdict(self)


def _hash(value: object) -> str:
    return sha256(
        json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False, allow_nan=False).encode()
    ).hexdigest()


def _features(frame: pd.DataFrame) -> np.ndarray:
    return np.column_stack(
        [
            np.sin(2 * np.pi * frame.day_of_year / 365.25),
            np.cos(2 * np.pi * frame.day_of_year / 365.25),
            np.sin(2 * np.pi * frame.day_of_week / 7),
            np.cos(2 * np.pi * frame.day_of_week / 7),
            np.log(frame.area_m2),
            frame.centroid_longitude,
            frame.centroid_latitude,
        ]
    )


def top_five_budget(frame: pd.DataFrame) -> pd.Series:
    """Five highest scores per UTC day, stable IBGE-code ascending ties.

    Caller supplies the complete test population, never individual regions.
    No label enters this research ranking; fewer than five units selects all.
    The returned mask aligns to the caller's index, including shuffled indices.
    """
    ordered = frame.sort_values(
        ['as_of', 'probability', 'municipality_code'], ascending=[True, False, True], kind='stable'
    )
    selected = ordered.groupby('as_of', sort=False).head(5).index
    return pd.Series(frame.index.isin(selected), index=frame.index)


def _threshold(labels: np.ndarray, probabilities: np.ndarray) -> float:
    if not labels.any():
        return 1.0  # No positive validation support; all finite logistic scores < 1.
    precision, recall, thresholds = precision_recall_curve(labels, probabilities)
    f1 = 2 * precision[:-1] * recall[:-1] / np.maximum(precision[:-1] + recall[:-1], 1e-15)
    # Conservative deterministic tie: highest probability among equal F1 values.
    return float(thresholds[np.flatnonzero(f1 == f1.max())[-1]])


def _ratio(numerator: int, denominator: int) -> float | None:
    return float(numerator / denominator) if denominator else None


def _confusion(y: np.ndarray, selected: np.ndarray) -> dict[str, int]:
    return {
        'tn': int(((y == 0) & ~selected).sum()),
        'fp': int(((y == 0) & selected).sum()),
        'fn': int(((y == 1) & ~selected).sum()),
        'tp': int(((y == 1) & selected).sum()),
    }


def _uncertainty(frame: pd.DataFrame, probability: np.ndarray, seed: int) -> dict:
    """Percentile intervals over fixed 14-day blocks, with all units per day.

    This preserves within-block temporal and spatial dependence, rather than
    treating overlapping 72h labels as independent trials. Longer dependencies
    and model-selection uncertainty are not covered. Fixed bins may share
    dependence across boundaries; the interval is descriptive, not a guarantee.
    """
    result = {
        'status': 'unavailable',
        'method': '14-day temporal block bootstrap',
        'block_days': 14,
        'block_count': 0,
        'resamples': 200,
        'valid_resamples': 0,
        'pr_auc_95': None,
        'brier_95': None,
        'reason': 'empty_or_single_class_test',
    }
    if frame.empty or frame.label_fire_detection_72h.nunique() < 2:
        return result
    y = frame.label_fire_detection_72h.to_numpy(dtype=int)
    block_ids = ((frame.as_of - pd.Timestamp('2025-01-01', tz='UTC')).dt.days // 14).to_numpy()
    blocks = [np.flatnonzero(block_ids == block) for block in np.unique(block_ids)]
    result['block_count'] = len(blocks)
    if len(blocks) < 8:
        result['reason'] = 'fewer_than_eight_temporal_blocks'
        return result
    generator = np.random.default_rng(seed)
    ap, brier = [], []
    for _ in range(result['resamples']):
        indices = np.concatenate([blocks[i] for i in generator.integers(0, len(blocks), len(blocks))])
        if len(np.unique(y[indices])) < 2:
            continue
        ap.append(float(average_precision_score(y[indices], probability[indices])))
        brier.append(float(np.mean((y[indices] - probability[indices]) ** 2)))
    result['valid_resamples'] = len(ap)
    if len(ap) < 100:
        result['reason'] = 'fewer_than_100_two_class_resamples'
        return result
    result.update(
        status='estimated',
        reason=None,
        pr_auc_95=np.quantile(ap, [0.025, 0.975]).tolist(),
        brier_95=np.quantile(brier, [0.025, 0.975]).tolist(),
    )
    return result


def _metrics(frame: pd.DataFrame, probability: np.ndarray, threshold: float, budget: np.ndarray, seed: int) -> dict:
    y = frame.label_fire_detection_72h.to_numpy(dtype=int)
    n = len(y)
    positives = int(y.sum())
    matrix = _confusion(y, probability >= threshold)
    budget_matrix = _confusion(y, budget)
    status = 'empty_test' if not n else ('single_class' if len(np.unique(y)) < 2 else 'evaluated')
    bins = []
    edges = np.linspace(0, 1, 11)
    for lower, upper in zip(edges[:-1], edges[1:]):
        inside = (probability >= lower) & ((probability < upper) if upper < 1 else (probability <= upper))
        if inside.any():
            bins.append(
                {
                    'lower': float(lower),
                    'upper': upper,
                    'sample_count': int(inside.sum()),
                    'mean_probability': float(probability[inside].mean()),
                    'observed_frequency': float(y[inside].mean()),
                }
            )
    return {
        'status': status,
        'sample_count': n,
        'positive_count': positives,
        'prevalence': _ratio(positives, n),
        'pr_auc': float(average_precision_score(y, probability)) if status == 'evaluated' else None,
        'pr_auc_method': 'average_precision (step integral)',
        'brier': float(brier_score_loss(y, probability)) if n else None,
        'experimental_threshold': threshold,
        'confusion_matrix': matrix,
        'threshold_precision': _ratio(matrix['tp'], matrix['tp'] + matrix['fp']),
        'threshold_recall': _ratio(matrix['tp'], positives),
        'calibration': bins,
        'calibration_ece': sum(
            bin['sample_count'] * abs(bin['mean_probability'] - bin['observed_frequency']) for bin in bins
        )
        / n
        if n
        else None,
        'budget': {
            'scope': 'statewide_test_population_then_split',
            'municipalities_per_day': 5,
            'selected_count': int(budget.sum()),
            'precision': _ratio(budget_matrix['tp'], int(budget.sum())),
            'recall': _ratio(budget_matrix['tp'], positives),
            'confusion_matrix': budget_matrix,
        },
        'uncertainty': _uncertainty(frame, probability, seed),
    }


def _errors(frame: pd.DataFrame, probability: np.ndarray, threshold: float) -> dict:
    scored = frame.assign(probability=probability)
    tables = {}
    for column, name in [('month', 'by_month'), ('municipality_code', 'by_municipality')]:
        records = []
        for key, group in scored.groupby(column, sort=True):
            y = group.label_fire_detection_72h.to_numpy(dtype=int)
            p = group.probability.to_numpy()
            records.append(
                {
                    column: int(key) if column == 'month' else str(key),
                    'sample_count': len(group),
                    'positive_count': int(y.sum()),
                    'prevalence': float(y.mean()),
                    'mean_probability': float(p.mean()),
                    'mean_error': float((p - y).mean()),
                    'brier': float(np.mean((p - y) ** 2)),
                    'pr_auc': float(average_precision_score(y, p)) if len(np.unique(y)) == 2 else None,
                    'confusion_matrix': _confusion(y, p >= threshold),
                }
            )
        tables[name] = records
    return tables


def evaluate(panel: pd.DataFrame, source_hashes: Mapping[str, str], seed: int = 42) -> EvaluationReport:
    """Fit once on train, choose on validation, then score two held-out tests.

    Scaler and coefficients are never refit on validation. Settings are fixed
    before touching any test labels. Missing/single-class tests yield explicit
    unavailable discrimination evidence; single-class train is a fatal error.
    """
    region_ids = set(panel.attrs.get('region_ids', panel.loc[panel.split == 'spatial_test', 'municipality_code']))
    validate_partitions(panel, region_ids)
    if not source_hashes or any(
        not isinstance(key, str)
        or not key
        or not isinstance(value, str)
        or len(value) != 64
        or any(char not in '0123456789abcdef' for char in value)
        for key, value in source_hashes.items()
    ):
        raise ValueError('Source provenance requires named SHA-256 hashes')
    data = panel.sort_values(['as_of', 'municipality_code']).reset_index(drop=True).copy()
    train = data.loc[data.split == 'train']
    validation = data.loc[data.split == 'validation']
    if train.empty or train.label_fire_detection_72h.nunique() != 2:
        raise ValueError('train requires both classes to fit logistic regression')
    if validation.empty:
        raise ValueError('2023 validation rows are required to choose settings')
    baseline = {
        'version': 'train-month-laplace-v1',
        'alpha': 1.0,
        'month_probabilities': {
            str(month): (int(train.loc[train.month == month, 'label_fire_detection_72h'].sum()) + 1)
            / (int(train.month.eq(month).sum()) + 2)
            for month in range(1, 13)
        },
    }
    scaler = StandardScaler().fit(_features(train))
    x_train = scaler.transform(_features(train))
    x_validation = scaler.transform(_features(validation))
    y_train = train.label_fire_detection_72h.to_numpy(dtype=int)
    y_validation = validation.label_fire_detection_72h.to_numpy(dtype=int)
    candidates = []
    fitted = []
    for c in C_GRID:
        candidate = LogisticRegression(C=c, solver='lbfgs', max_iter=2000, random_state=seed, tol=1e-8)
        candidate.fit(x_train, y_train)
        if candidate.n_iter_[0] >= candidate.max_iter:
            raise ValueError('Logistic regression failed to converge; no report published')
        p = candidate.predict_proba(x_validation)[:, 1]
        candidates.append({'C': c, 'validation_brier': float(brier_score_loss(y_validation, p))})
        fitted.append(candidate)
    best = min(range(len(candidates)), key=lambda i: (candidates[i]['validation_brier'], candidates[i]['C']))
    classifier = fitted[best]
    model = {
        'version': MODEL_VERSION,
        'C': candidates[best]['C'],
        'penalty': 'l2',
        'solver': 'lbfgs',
        'feature_names': TRANSFORMED_FEATURES.copy(),
        'day_of_year_period': 365.25,
        'day_of_week_period': 7,
        'area_transform': 'natural_log',
        'coefficients': classifier.coef_[0].tolist(),
        'intercept': float(classifier.intercept_[0]),
        'scaler_mean': scaler.mean_.tolist(),
        'scaler_scale': scaler.scale_.tolist(),
        'fit_split': 'train',
        'fit_years': [2021, 2022],
    }
    val_model = classifier.predict_proba(x_validation)[:, 1]
    val_baseline = validation.month.map(lambda month: baseline['month_probabilities'][str(month)]).to_numpy()
    model_threshold = _threshold(y_validation, val_model)
    baseline_threshold = _threshold(y_validation, val_baseline)
    selection = {
        'selection_split': 'validation',
        'selection_year': 2023,
        'criterion': 'minimum_brier_then_smallest_C',
        'candidates': candidates,
        'model_threshold': model_threshold,
        'baseline_threshold': baseline_threshold,
        'threshold_criterion': 'maximum_validation_F1_then_highest_threshold',
        'validation_classes': sorted(validation.label_fire_detection_72h.unique().tolist()),
        'policy_version': POLICY_VERSION,
    }
    # All fitted choices are now frozen; no test label has been consulted above.
    model_hash = _hash({'model': model, 'baseline': baseline, 'selection': selection, 'seed': seed})
    inputs = data.copy()
    inputs['as_of'] = inputs.as_of.map(lambda value: value.isoformat())
    dataset_hash = _hash(inputs.to_dict(orient='records'))
    source_manifest_hash = _hash(dict(source_hashes))
    tests = data.loc[data.split.isin(TEST_SPLITS)].copy()
    probabilities = (
        classifier.predict_proba(scaler.transform(_features(tests)))[:, 1]
        if not tests.empty
        else np.array([], dtype=float)
    )
    tests['model_probability'] = probabilities
    tests['baseline_probability'] = tests.month.map(lambda month: baseline['month_probabilities'][str(month)])
    for kind in ('model', 'baseline'):
        tests[f'{kind}_budget'] = top_five_budget(tests.assign(probability=tests[f'{kind}_probability']))
    metrics, errors = {}, {}
    for split in TEST_SPLITS:
        subset = tests.loc[tests.split == split]
        metrics[split], errors[split] = {}, {}
        for kind, threshold in [('model', model_threshold), ('baseline', baseline_threshold)]:
            p = subset[f'{kind}_probability'].to_numpy(dtype=float)
            metrics[split][kind] = _metrics(subset, p, threshold, subset[f'{kind}_budget'].to_numpy(dtype=bool), seed)
            errors[split][kind] = _errors(subset, p, threshold)
    predictions = []
    for row in tests.itertuples(index=False):
        predictions.append(
            {
                'kind': 'prediction',
                'municipality_code': row.municipality_code,
                'as_of': row.as_of.isoformat(),
                'split': row.split,
                'horizon_hours': 72,
                'model_probability': row.model_probability,
                'baseline_probability': row.baseline_probability,
                'experimental_threshold': model_threshold,
                'baseline_experimental_threshold': baseline_threshold,
                'model_budget_selected': bool(row.model_budget),
                'baseline_budget_selected': bool(row.baseline_budget),
                'model_version': MODEL_VERSION,
                'model_sha256': model_hash,
                'dataset_sha256': dataset_hash,
                'source_manifest_sha256': source_manifest_hash,
                'quality': 'retrospective_orbital_target_no_field_ground_truth',
                'uncertainty': 'per_prediction_interval_not_estimated',
                'policy_version': POLICY_VERSION,
                'reason_codes': [
                    'CALENDAR_STATIC_GEOGRAPHY_ONLY',
                    'ORBITAL_TARGET_NOT_FIELD_FIRE',
                    'REGION_HELD_OUT' if row.split == 'spatial_test' else 'YEAR_HELD_OUT',
                ],
            }
        )
    metadata = {
        'report_version': 'inpe-ms-evaluation-v1',
        'model_version': MODEL_VERSION,
        'dataset_version': panel.attrs.get('dataset_version', 'municipality-day-72h-v1'),
        'dataset_sha256': dataset_hash,
        'model_sha256': model_hash,
        'source_hashes': dict(source_hashes),
        'source_manifest_sha256': source_manifest_hash,
        'seed': seed,
        'horizon_hours': 72,
        'target': 'label_fire_detection_72h',
        'target_interval': '(as_of, as_of+72h]',
        'region_ids': sorted(region_ids),
        'feature_columns': list(FEATURE_COLUMNS),
        'policy_version': POLICY_VERSION,
        'dependency_versions': {package: version(package) for package in ('scikit-learn', 'numpy', 'pandas')},
        'python_version': platform.python_version(),
        'quality': {
            'field_validated': False,
            'historical_replay': False,
            'threshold_operational': False,
            'data_origin': 'external',
            'limitations': [
                'Annual archives supply retrospective orbital labels only.',
                'Only calendar and pre-2021 static geometry features.',
                'Overlapping 72h labels are dependent.',
                'Bootstrap preserves dependence within 14-day blocks only; model fixed.',
                'No confirmed-fire, burned-area, plantation or loss inference.',
                'Five daily research selections are statewide, then split for evaluation.',
            ],
        },
        'fit_sample_count': len(train),
        'validation_sample_count': len(validation),
        'test_as_of_range': [tests.as_of.min().isoformat(), tests.as_of.max().isoformat()] if not tests.empty else None,
    }
    return EvaluationReport(metadata, model, baseline, selection, metrics, predictions, errors)


def serialize_model_coefficients(report: EvaluationReport) -> dict[str, object]:
    """JSON primitives for the exact scaler, transforms and logistic coefficients.

    No pickle/joblib load path is provided. Consumers should check model_sha256
    against the report's model+baseline+selection+seed manifest before scoring.
    """
    return json.loads(json.dumps(report.model, allow_nan=False))
