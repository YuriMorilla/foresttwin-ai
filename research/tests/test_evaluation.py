"""Behavioral guards for retrospective evaluation, never field validation."""

import json

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.evaluation import evaluate, serialize_model_coefficients, top_five_budget


@pytest.fixture
def panel():
    rows = []
    for year in (2021, 2022, 2023, 2025):
        for month in (1, 7, 11):
            for day in (1, 2, 3):
                instant = pd.Timestamp(year=year, month=month, day=day, tz='UTC')
                for i in range(8):
                    region = i >= 6
                    if region and year != 2025:
                        continue
                    split = (
                        ('spatial_test' if region else 'temporal_test')
                        if year == 2025
                        else ('validation' if year == 2023 else 'train')
                    )
                    rows.append(
                        {
                            'municipality_code': str(5000000 + i),
                            'as_of': instant,
                            'label_fire_detection_72h': int((i + day + month) % 4 == 0),
                            'month': month,
                            'day_of_year': instant.dayofyear,
                            'day_of_week': instant.dayofweek,
                            'area_m2': (i + 1) * 1e8,
                            'centroid_longitude': -55 + i * 0.4,
                            'centroid_latitude': -23 + i * 0.3,
                            'split': split,
                        }
                    )
    result = pd.DataFrame(rows)
    result.attrs = {'region_ids': ['5000006', '5000007'], 'dataset_version': 'fixture-v1'}
    return result


HASHES = {'inpe-ref-2021': 'a' * 64, 'ibge-ms-2019': 'b' * 64}


def test_baseline_uses_train_only(panel):
    # A validation/test label must never move the Laplace-smoothed baseline.
    report = evaluate(panel, HASHES)
    altered = panel.copy()
    altered.loc[altered.split != 'train', 'label_fire_detection_72h'] = 1
    changed = evaluate(altered, HASHES)
    assert changed.baseline == report.baseline
    january = panel.loc[(panel.split == 'train') & (panel.month == 1)]
    expected = (int(january.label_fire_detection_72h.sum()) + 1) / (len(january) + 2)
    assert report.baseline['month_probabilities']['1'] == pytest.approx(expected)
    assert report.baseline['month_probabilities']['2'] == 0.5


def test_validation_selects_setting_without_test_labels(panel):
    report = evaluate(panel, HASHES)
    altered = panel.copy()
    testing = altered.split.str.endswith('_test')
    altered.loc[testing, 'label_fire_detection_72h'] = 1 - altered.loc[testing, 'label_fire_detection_72h']
    changed = evaluate(altered, HASHES)
    assert report.model == changed.model
    assert report.validation == changed.validation
    assert serialize_model_coefficients(report) == serialize_model_coefficients(changed)
    for before, after in zip(report.predictions, changed.predictions):
        assert before['model_probability'] == after['model_probability']
        assert before['baseline_probability'] == after['baseline_probability']
        assert before['experimental_threshold'] == after['experimental_threshold']
    assert report.metrics != changed.metrics


def test_temporal_and_spatial_metrics_are_separate(panel):
    report = evaluate(panel, HASHES)
    assert set(report.metrics) == {'temporal_test', 'spatial_test'}
    assert report.metrics['temporal_test']['model']['sample_count'] == 54
    assert report.metrics['spatial_test']['model']['sample_count'] == 18
    for split in report.metrics:
        for kind in ('model', 'baseline'):
            metrics = report.metrics[split][kind]
            assert sum(metrics['confusion_matrix'].values()) == metrics['sample_count']
            assert sum(bin['sample_count'] for bin in metrics['calibration']) == metrics['sample_count']
            assert sum(r['sample_count'] for r in report.errors[split][kind]['by_month']) == metrics['sample_count']
            assert (
                sum(r['sample_count'] for r in report.errors[split][kind]['by_municipality']) == metrics['sample_count']
            )


@pytest.mark.parametrize('empty', [False, True])
def test_single_class_reports_unavailable_metric(panel, empty):
    if empty:
        panel = panel.loc[panel.split != 'spatial_test'].copy()
    else:
        panel.loc[panel.split == 'spatial_test', 'label_fire_detection_72h'] = 0
    report = evaluate(panel, HASHES)
    metric = report.metrics['spatial_test']['model']
    assert metric['pr_auc'] is None
    assert metric['status'] == ('empty_test' if empty else 'single_class')
    assert metric['uncertainty']['status'] == 'unavailable'
    json.dumps(report.to_dict(), allow_nan=False)


def test_top_five_budget_is_stable():
    # Equal scores must use a reproducible code tie-break, independent of row order.
    frame = pd.DataFrame(
        {
            'municipality_code': ['h', 'f', 'b', 'g', 'd', 'e', 'a', 'c'] * 2,
            'as_of': [pd.Timestamp('2025-01-01', tz='UTC')] * 8 + [pd.Timestamp('2025-01-02', tz='UTC')] * 8,
            'probability': [0.5] * 16,
        }
    )
    chosen = top_five_budget(frame)
    assert frame.loc[chosen, 'municipality_code'].tolist() == ['b', 'd', 'e', 'a', 'c'] * 2
    shuffled = frame.sample(frac=1, random_state=9)
    assert set(shuffled.loc[top_five_budget(shuffled)].index) == set(frame.loc[chosen].index)
    frame.loc[frame.municipality_code == 'h', 'probability'] = 0.9
    assert set(frame.loc[top_five_budget(frame), 'municipality_code']) == {'a', 'b', 'c', 'd', 'h'}


def test_budget_is_statewide_then_separate_by_split(panel):
    report = evaluate(panel, HASHES)
    for kind in ('model', 'baseline'):
        selected = [row for row in report.predictions if row[f'{kind}_budget_selected']]
        by_day = pd.DataFrame(selected).groupby('as_of').size()
        assert by_day.tolist() == [5] * 9
        assert (
            sum(report.metrics[split][kind]['budget']['selected_count'] for split in ('temporal_test', 'spatial_test'))
            == 45
        )


def test_baseline_metrics_match_hand_checked_probabilities(panel):
    # Train has 36 rows/month: Jan=10 positives, Jul/Nov=8 each.
    # Spatial test has Jan=1/6 positive, Jul/Nov=2/6 each; p=11/38 or 9/38.
    report = evaluate(panel, HASHES)
    metric = report.metrics['spatial_test']['baseline']
    assert metric['sample_count'] == 18
    assert metric['positive_count'] == 5
    assert metric['pr_auc'] == pytest.approx((1 / 5) * (1 / 6) + (4 / 5) * (5 / 18))
    assert metric['brier'] == pytest.approx(
        ((1 - 11 / 38) ** 2 + 5 * (11 / 38) ** 2 + 4 * (1 - 9 / 38) ** 2 + 8 * (9 / 38) ** 2) / 18
    )
    assert metric['confusion_matrix'] == {'tn': 0, 'fp': 13, 'fn': 0, 'tp': 5}


def test_report_has_versions_quality_reason_codes(panel):
    report = evaluate(panel, HASHES)
    assert report.metadata['source_hashes'] == HASHES
    assert report.metadata['horizon_hours'] == 72
    assert report.metadata['model_sha256']
    assert report.metadata['dataset_sha256']
    assert report.metadata['seed'] == 42
    assert report.metadata['dependency_versions']['scikit-learn']
    assert report.metadata['quality']['field_validated'] is False
    assert report.metadata['quality']['historical_replay'] is False
    for row in report.predictions:
        assert row['kind'] == 'prediction'
        assert row['as_of'].endswith('+00:00')
        assert row['reason_codes']
        assert row['horizon_hours'] == 72
        assert row['policy_version']
    exported = serialize_model_coefficients(report)
    assert exported['coefficients'] and exported['scaler_scale']
    json.dumps(report.to_dict(), allow_nan=False)


def test_rejects_leaked_partition_and_missing_fit_classes(panel):
    leaked = panel.copy()
    leaked.loc[leaked.split == 'spatial_test', 'split'] = 'train'
    with pytest.raises(ValueError, match='partition'):
        evaluate(leaked, HASHES)
    panel.loc[panel.split == 'train', 'label_fire_detection_72h'] = 0
    with pytest.raises(ValueError, match='train.*both classes'):
        evaluate(panel, HASHES)


def test_coefficient_export_reproduces_probabilities(panel):
    # Export must encode the exact preprocessing, not only opaque coefficients.
    report = evaluate(panel, HASHES)
    model = serialize_model_coefficients(report)
    first = report.predictions[0]
    row = panel.loc[
        (panel.municipality_code == first['municipality_code']) & (panel.as_of == pd.Timestamp(first['as_of']))
    ].iloc[0]
    x = np.array(
        [
            np.sin(2 * np.pi * row.day_of_year / 365.25),
            np.cos(2 * np.pi * row.day_of_year / 365.25),
            np.sin(2 * np.pi * row.day_of_week / 7),
            np.cos(2 * np.pi * row.day_of_week / 7),
            np.log(row.area_m2),
            row.centroid_longitude,
            row.centroid_latitude,
        ]
    )
    z = (x - np.array(model['scaler_mean'])) / np.array(model['scaler_scale'])
    score = model['intercept'] + z @ np.array(model['coefficients'])
    assert 1 / (1 + np.exp(-score)) == pytest.approx(first['model_probability'])


def test_uncertainty_uses_time_blocks_when_estimable(panel):
    # Enough independent calendar blocks, unlike repeated copies of the same days.
    train = panel.loc[~panel.split.str.endswith('_test')]
    test = panel.loc[panel.as_of == pd.Timestamp('2025-01-01', tz='UTC')]
    blocks = []
    for week in range(12):
        copy = test.copy()
        copy['as_of'] = pd.Timestamp('2025-01-01', tz='UTC') + pd.Timedelta(days=14 * week)
        copy['month'] = copy.as_of.dt.month
        copy['day_of_year'] = copy.as_of.dt.dayofyear
        copy['day_of_week'] = copy.as_of.dt.dayofweek
        blocks.append(copy)
    expanded = pd.concat([train, *blocks], ignore_index=True)
    expanded.attrs = panel.attrs
    report = evaluate(expanded, HASHES)
    interval = report.metrics['temporal_test']['model']['uncertainty']
    assert interval['status'] == 'estimated'
    assert interval['block_days'] == 14
    assert interval['block_count'] == 12
    assert interval['pr_auc_95'][0] <= interval['pr_auc_95'][1]
