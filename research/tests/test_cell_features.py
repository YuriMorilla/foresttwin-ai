"""One feature function for training and live; nothing after the issue time leaks in."""

import math

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.cells.features import (
    DRY_DAYS_CAP,
    FEATURE_NAMES,
    FEATURE_SETS,
    Sources,
    VegetationLog,
    cell_features,
    cell_labels,
    issue_times,
)

AS_OF = pd.Timestamp('2025-08-20T04:00Z')  # local midnight of 20 Aug
CELLS = pd.DataFrame(
    {
        'x': [0.0, 20_000.0],
        'y': [0.0, 0.0],
        'municipality_code': ['5008305', '5007802'],
        'rain_node': [0, 1],
        'fraction': [0.8, 0.3],
        'road_km': [1.0, 9.0],
        'urban_km': [12.0, 3.0],
    }
)


def rain(values_by_day, nodes=2):
    days = pd.date_range('2025-05-01', '2025-08-31', freq='D')
    frame = pd.DataFrame(0.0, index=days, columns=range(nodes))
    for day, value in values_by_day.items():
        frame.loc[pd.Timestamp(day)] = value
    return frame


def sources(**kwargs):
    base = dict(cells=CELLS.copy())
    base.update(kwargs)
    return Sources(**base)


def test_issue_times_are_local_midnights_in_utc():
    times = issue_times('2025-08-01', '2025-08-02')
    assert [t.isoformat() for t in times] == ['2025-08-01T04:00:00+00:00', '2025-08-02T04:00:00+00:00']


def test_calendar_and_municipality_need_no_source():
    f = cell_features(AS_OF, sources())
    assert list(f.columns) == FEATURE_NAMES
    assert f['municipality_5008305'].tolist() == [1.0, 0.0]
    assert f['doy_sin'].nunique() == 1


def test_rain_uses_days_up_to_the_lag_only():
    # 20 Aug issue, 6-day lag: the last day used is 14 Aug.
    base = cell_features(AS_OF, sources(rain=rain({'2025-08-14': 10.0})))
    assert base['rain_7d_log1p'][0] == pytest.approx(math.log1p(10.0))
    leaked = cell_features(AS_OF, sources(rain=rain({'2025-08-14': 10.0, '2025-08-15': 99.0, '2025-08-19': 99.0})))
    pd.testing.assert_frame_equal(base, leaked)


def test_rain_windows_and_dry_days():
    f = cell_features(AS_OF, sources(rain=rain({'2025-08-01': 5.0, '2025-08-10': 0.9})))
    assert f['rain_7d_log1p'][0] == pytest.approx(math.log1p(0.9))  # 8-14 Aug
    assert f['rain_30d_log1p'][0] == pytest.approx(math.log1p(5.9))  # 16 Jul-14 Aug
    assert f['dry_days'][0] == 13  # 2-14 Aug: 0.9 mm is under the 1 mm threshold


def test_missing_rain_is_nan_never_zero():
    frame = rain({'2025-08-01': 5.0})
    frame.loc[pd.Timestamp('2025-08-12'), 0] = np.nan
    f = cell_features(AS_OF, sources(rain=frame))
    assert math.isnan(f['rain_7d_log1p'][0]) and math.isnan(f['rain_30d_log1p'][0])
    assert math.isnan(f['dry_days'][0])  # the gap comes before any wet day
    assert f['dry_days'][1] == 13  # the other node is complete
    gone = cell_features(AS_OF, sources(rain=frame.drop(pd.Timestamp('2025-08-13'))))
    assert math.isnan(gone['rain_7d_log1p'][1])  # an absent day counts as missing too


def test_dry_days_stop_at_the_cap_and_after_a_gap_behind_a_wet_day():
    f = cell_features(AS_OF, sources(rain=rain({})))
    assert f['dry_days'][0] == DRY_DAYS_CAP
    frame = rain({'2025-08-12': 3.0})
    frame.loc[pd.Timestamp('2025-08-01'), 0] = np.nan  # behind the wet day: irrelevant
    assert cell_features(AS_OF, sources(rain=frame))['dry_days'][0] == 2


def veg(rows):
    return VegetationLog.build(pd.DataFrame(rows, columns=['cell_index', 'acquired_at', 'ndvi', 'ndmi']))


def test_vegetation_takes_the_latest_scene_older_than_one_day():
    log = veg(
        [
            (0, '2025-08-10T13:30Z', 0.70, 0.30),
            (0, '2025-08-15T13:30Z', 0.60, 0.20),
            (0, '2025-08-19T13:30Z', 0.10, 0.00),  # under 24 h before issue: not yet usable
            (1, '2025-06-01T13:30Z', 0.80, 0.40),  # older than 60 days
        ]
    )
    f = cell_features(AS_OF, sources(vegetation=log))
    assert f['ndvi'][0] == pytest.approx(0.60) and f['ndmi'][0] == pytest.approx(0.20)
    assert f['vegetation_age_days'][0] == pytest.approx(
        (AS_OF - pd.Timestamp('2025-08-15T13:30Z')).days + 14.5 / 24, abs=1e-6
    )
    assert math.isnan(f['ndvi'][1]) and math.isnan(f['vegetation_age_days'][1])


def test_vegetation_overlapping_tiles_on_one_day_are_averaged():
    log = veg([(0, '2025-08-15T13:30Z', 0.6, 0.2), (0, '2025-08-15T13:30Z', 0.8, 0.4)])
    assert cell_features(AS_OF, sources(vegetation=log))['ndvi'][0] == pytest.approx(0.7)


def detections(rows):
    return pd.DataFrame(
        {
            'observed_at': pd.to_datetime([r[0] for r in rows], utc=True),
            'x': [r[1] for r in rows],
            'y': [r[2] for r in rows],
        }
    )


COVERAGE = (pd.Timestamp('2025-01-01T00:00Z'), pd.Timestamp('2025-12-31T23:59Z'))


def test_neighbor_detections_respect_radius_window_and_lag():
    d = detections(
        [
            ('2025-08-19T17:00Z', 3_000, 0),  # 24 h window, 3 km from cell 0
            ('2025-08-18T17:00Z', 8_000, 0),  # 72 h window only
            ('2025-08-20T02:00Z', 0, 0),  # inside the 3 h publication lag: unseen
            ('2025-08-10T17:00Z', 0, 0),  # too old
        ]
    )
    f = cell_features(AS_OF, sources(detections=d, detection_coverage=COVERAGE))
    assert f['detections_5km_24h_log1p'][0] == pytest.approx(math.log1p(1))
    assert f['detections_10km_72h_log1p'][0] == pytest.approx(math.log1p(2))
    assert f['nearest_detection_72h_km'][0] == pytest.approx(3.0)
    assert f['detections_10km_72h_log1p'][1] == pytest.approx(0.0)
    assert f['nearest_detection_72h_km'][1] == pytest.approx(12.0)


def test_no_detection_is_zero_but_no_coverage_is_nan():
    empty = detections([])
    f = cell_features(AS_OF, sources(detections=empty, detection_coverage=COVERAGE))
    assert f['detections_10km_72h_log1p'].tolist() == [0.0, 0.0]
    assert f['nearest_detection_72h_km'].tolist() == [50.0, 50.0]
    late = (COVERAGE[0], pd.Timestamp('2025-08-19T00:00Z'))  # collector stopped before the issue
    assert (
        cell_features(AS_OF, sources(detections=empty, detection_coverage=late))['detections_10km_72h_log1p']
        .isna()
        .all()
    )
    assert cell_features(AS_OF, sources())['nearest_detection_72h_km'].isna().all()


def test_missing_landscape_layers_are_nan():
    f = cell_features(AS_OF, sources(cells=CELLS.drop(columns=['road_km'])))
    assert f['road_km_log1p'].isna().all() and f['urban_km_log1p'].notna().all()


def test_training_and_live_sources_give_identical_features():
    """Training holds the whole archive; live holds only what existed at issue time."""
    full_rain = rain({'2025-08-03': 4.0, '2025-08-16': 50.0, '2025-08-25': 80.0})
    full_veg = [
        (0, '2025-08-05T13:30Z', 0.7, 0.3),
        (1, '2025-08-12T13:30Z', 0.5, 0.1),
        (0, '2025-08-22T13:30Z', 0.2, 0.0),
    ]
    full_det = [('2025-08-18T17:00Z', 1_000, 0), ('2025-08-21T17:00Z', 1_000, 0)]
    training = sources(
        rain=full_rain, vegetation=veg(full_veg), detections=detections(full_det), detection_coverage=COVERAGE
    )
    live = sources(
        rain=full_rain.loc[:'2025-08-14'],
        vegetation=veg([r for r in full_veg if pd.Timestamp(r[1]) < AS_OF - pd.Timedelta(hours=24)]),
        detections=detections([r for r in full_det if pd.Timestamp(r[0]) < AS_OF - pd.Timedelta(hours=3)]),
        detection_coverage=(COVERAGE[0], AS_OF - pd.Timedelta(hours=3)),
    )
    pd.testing.assert_frame_equal(cell_features(AS_OF, training), cell_features(AS_OF, live))


def test_labels_count_detections_in_the_next_72_hours_only():
    cells = np.array([0, 1, 1, -1])
    observed = pd.Series(
        pd.to_datetime(['2025-08-20T04:00Z', '2025-08-21T17:00Z', '2025-08-23T05:00Z', '2025-08-21T17:00Z'], utc=True)
    )
    assert cell_labels(AS_OF, cells, observed, 3).tolist() == [0, 1, 0]


def test_feature_sets_share_the_calendar_baseline():
    for name, names in FEATURE_SETS.items():
        assert names[: len(FEATURE_SETS['calendar'])] == FEATURE_SETS['calendar'], name
    assert FEATURE_SETS['full'] == FEATURE_NAMES


def test_vegetation_follows_grid_index_when_only_some_cells_are_eligible():
    log = veg([(0, '2025-08-15T13:30Z', 0.1, 0.0), (7, '2025-08-15T13:30Z', 0.9, 0.5)])
    subset = CELLS.iloc[[1]].assign(grid_index=[7]).reset_index(drop=True)
    f = cell_features(AS_OF, sources(cells=subset, vegetation=log))
    assert f['ndvi'].tolist() == pytest.approx([0.9])
