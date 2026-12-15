"""Cell training helpers: eligibility by the prior-year map, budgets, secondary label."""

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.cells.training import burned_eval, f1_threshold, top_k, year_sources

GRID = pd.DataFrame(
    {
        'x': [500.0, 1500.0, 2500.0],
        'y': [500.0, 500.0, 500.0],
        'municipality_code': ['5008305'] * 3,
        'rain_node': [0, 0, 0],
        'road_km': [1.0, 2.0, 3.0],
        'urban_km': [1.0, 2.0, 3.0],
        'fraction_2024': [0.5, 0.05, np.nan],
        'fraction_2025': [0.5, 0.5, 0.5],
    }
)


def test_a_cell_counts_in_a_year_only_if_it_was_plantation_the_year_before():
    detections = pd.DataFrame({'observed_at': pd.to_datetime([], utc=True), 'x': [], 'y': [], 'year': []})
    sources, eligible = year_sources(GRID, 2025, None, None, detections)
    assert eligible.tolist() == [0]
    assert sources.cells['fraction'].tolist() == [0.5]
    assert sources.detection_coverage[0] == pd.Timestamp('2025-01-01T00:00Z')


def test_top_k_counts_precision_recall_and_false_positives_per_day():
    y = np.array([1, 0, 0, 0, 1, 0])
    p = np.array([0.9, 0.8, 0.1, 0.7, 0.2, 0.6])
    day = np.array(['2025-01-01'] * 3 + ['2025-01-02'] * 3, dtype='datetime64[D]')
    out = top_k(y, p, day, 1)
    assert out['true_positives'] == 1 and out['selected'] == 2
    assert out['precision'] == 0.5 and out['recall'] == 0.5 and out['false_positives_per_day'] == 0.5


def test_f1_threshold_is_taken_from_the_ranking():
    y = np.array([1, 1, 0, 0])
    p = np.array([0.9, 0.8, 0.3, 0.1])
    assert f1_threshold(y, p) == pytest.approx(0.8)


def test_burned_area_uses_the_first_issue_of_the_month_only():
    cell = np.array([0, 0, 1, 1])
    day = np.array(['2025-08-01', '2025-08-20', '2025-08-01', '2025-09-01'], dtype='datetime64[D]')
    mask = np.ones(4, dtype=bool)
    burned = pd.DataFrame({'cell_index': [0], 'year': [2025], 'month': [8], 'burned_share': [0.3]})
    # Cell 0 only looks risky on the 20th, after its burn: that hindsight must not count.
    out = burned_eval({'calendar': np.array([0.1, 0.9, 0.5, 0.1])}, cell, day, mask, burned)
    assert out['samples'] == 3 and out['positives'] == 1
    assert out['ap']['calendar'] == pytest.approx(1 / 3)  # tied with a negative, behind another
    assert 'não é incêndio confirmado' in out['label']
