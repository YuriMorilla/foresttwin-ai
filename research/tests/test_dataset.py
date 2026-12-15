"""Temporal boundaries and partition controls for the municipal orbital target."""

from datetime import datetime

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import box

from foresttwin_study.contracts import Detection
from foresttwin_study.dataset import build_panel, validate_partitions
from foresttwin_study.geography import assign_detections


def municipalities():
    frame = gpd.GeoDataFrame(
        {
            'CD_MUN': ['5000001', '5000002', '5000003', '5000004'],
            'NM_MUN': ['A', 'B', 'C', 'D'],
            'geometry_version': '2019',
        },
        geometry=[box(-52 + offset, -21, -51 + offset, -20) for offset in range(4)],
        crs=4674,
    )
    frame['area_m2'] = frame.to_crs(6933).area
    frame.attrs['http_metadata'] = {'last-modified': 'Wed, 20 May 2020 13:01:00 GMT'}
    return frame


def assignments(events=()):
    detections = [
        Detection(
            str(i),
            datetime.fromisoformat(time),
            -20.5,
            -51.5 + offset,
            'ABCD'[offset],
            datetime.fromisoformat(time).year,
            'a' * 64,
        )
        for i, (offset, time) in enumerate(events)
    ]
    return assign_detections(detections, municipalities())[0]


def test_label_uses_open_start_closed_72h_end():
    # A detection exactly at t is excluded; one exactly at t+72h is included.
    data = assignments(
        [
            (0, '2021-01-01T00:00:00+00:00'),
            (1, '2021-01-04T00:00:00+00:00'),
            (2, '2021-01-04T00:00:00.000001+00:00'),
            (3, '2021-01-01T00:00:00.000001+00:00'),
        ]
    )
    panel = build_panel(data, municipalities(), [2021], set())
    first_day = panel.loc[panel.as_of == pd.Timestamp('2021-01-01', tz='UTC')]
    assert first_day.sort_values('municipality_code').label_fire_detection_72h.tolist() == [0, 1, 0, 1]
    assert panel.as_of.dt.tz is not None
    assert str(panel.as_of.dt.tz) == 'UTC'
    assert (panel.as_of == panel.as_of.dt.normalize()).all()
    assert not panel.duplicated(['municipality_code', 'as_of']).any()


def test_excludes_final_72h_without_label_coverage():
    panel = build_panel(assignments(), municipalities(), [2021, 2022, 2023, 2025], {'5000004'})
    assert panel.as_of.dt.strftime('%m-%d').max() == '12-28'
    assert panel.groupby(['municipality_code', panel.as_of.dt.year]).size().eq(362).all()
    # Even supplied next-year archives cannot cross the fixed annual partition.
    assert panel.attrs['excluded_end_of_year_days_per_municipality'] == 3


def test_region_never_enters_train_or_validation():
    panel = build_panel(assignments(), municipalities(), [2021, 2022, 2023, 2025], {'5000004'})
    assert set(panel.loc[panel.split.isin(['train', 'validation']), 'municipality_code']) == {
        '5000001',
        '5000002',
        '5000003',
    }
    assert set(panel.loc[panel.split == 'spatial_test', 'municipality_code']) == {'5000004'}
    assert len(panel.loc[panel.split == 'spatial_test']) == 362
    leaked = panel.copy()
    leaked.loc[leaked.split == 'spatial_test', 'split'] = 'train'
    with pytest.raises(ValueError, match='partition|split'):
        validate_partitions(leaked, {'5000004'})


def test_2024_never_fits_and_2025_only_tests():
    panel = build_panel(
        assignments([(0, '2024-01-02T00:00:00+00:00')]), municipalities(), [2021, 2022, 2023, 2024, 2025], {'5000004'}
    )
    assert set(panel.as_of.dt.year) == {2021, 2022, 2023, 2025}
    assert set(panel.loc[panel.as_of.dt.year.isin([2021, 2022]), 'split']) == {'train'}
    assert set(panel.loc[panel.as_of.dt.year == 2023, 'split']) == {'validation'}
    assert set(panel.loc[panel.as_of.dt.year == 2025, 'split']) == {'temporal_test', 'spatial_test'}
    assert panel.label_fire_detection_72h.sum() == 0
    bad = panel.iloc[[0]].copy()
    bad['as_of'] = pd.to_datetime(['2024-01-01'], utc=True)
    with pytest.raises(ValueError, match='partition|split|2024'):
        validate_partitions(bad, {'5000004'})


def test_features_have_no_detection_or_future_columns():
    data = assignments([(0, '2021-01-03T00:00:00+00:00')])
    panel = build_panel(data, municipalities(), [2021], set())
    changed = data.copy()
    changed['observed_at'] = pd.to_datetime(['2021-07-04'], utc=True)
    changed['future_weather'] = 999
    other = build_panel(changed, municipalities(), [2021], set())
    pd.testing.assert_frame_equal(
        panel.drop(columns='label_fire_detection_72h'), other.drop(columns='label_fire_detection_72h')
    )
    assert set(panel.columns) == {
        'municipality_code',
        'as_of',
        'label_fire_detection_72h',
        'split',
        'month',
        'day_of_year',
        'day_of_week',
        'area_m2',
        'centroid_longitude',
        'centroid_latitude',
    }
    assert 11_000_000_000 < panel.area_m2.iloc[0] < 12_000_000_000
    assert -52 < panel.centroid_longitude.iloc[0] < -51
    assert -21 < panel.centroid_latitude.iloc[0] < -20
    assert panel.iloc[0][['month', 'day_of_year', 'day_of_week']].tolist() == [1, 1, 4]
    injected = panel.assign(future_weather=999)
    with pytest.raises(ValueError, match='columns|feature'):
        validate_partitions(injected, set())


@pytest.mark.parametrize(
    'invalid', ['geometry_version', 'assignment_version', 'naive_time', 'source_year', 'unknown_code', 'late_geometry']
)
def test_rejects_incompatible_or_unavailable_inputs(invalid):
    geometry = municipalities()
    data = assignments([(0, '2021-01-01T00:00:00+00:00')])
    if invalid == 'geometry_version':
        geometry['geometry_version'] = '2023'
    elif invalid == 'assignment_version':
        data['geometry_version'] = '2023'
    elif invalid == 'naive_time':
        data['observed_at'] = pd.to_datetime(['2021-01-01'])
    elif invalid == 'source_year':
        data['source_year'] = 2022
    elif invalid == 'unknown_code':
        data['municipality_code'] = '5000999'
    else:
        geometry.attrs['http_metadata']['last-modified'] = 'Sun, 15 Dec 2024 21:17:59 GMT'
    with pytest.raises(ValueError):
        build_panel(data, geometry, [2021], set())


@pytest.mark.parametrize('invalid', ['duplicate', 'not_midnight', 'naive_time', 'end_year', 'label'])
def test_partition_validator_rejects_corrupt_samples(invalid):
    panel = build_panel(assignments(), municipalities(), [2021], set()).iloc[[0]].copy()
    if invalid == 'duplicate':
        panel = pd.concat([panel, panel], ignore_index=True)
    elif invalid == 'not_midnight':
        panel['as_of'] += pd.Timedelta(hours=1)
    elif invalid == 'naive_time':
        panel['as_of'] = panel.as_of.dt.tz_localize(None)
    elif invalid == 'end_year':
        panel['as_of'] = pd.to_datetime(['2021-12-29'], utc=True)
    else:
        panel['label_fire_detection_72h'] = 2
    with pytest.raises(ValueError):
        validate_partitions(panel, set())


def test_unmatched_detections_are_counted_without_municipal_labels():
    data = assignments([(0, '2021-01-02T00:00:00+00:00')])
    data['municipality_code'] = None
    panel = build_panel(data, municipalities(), [2021], set())
    assert panel.label_fire_detection_72h.sum() == 0
    assert panel.attrs['unmatched_assignments_by_year'] == {'2021': 1}


def test_rejects_mixed_annual_revisions_including_corrected_detection():
    # A revised archive moves the same observation to another unit and date.
    data = assignments([(0, '2021-01-02T00:00:00+00:00'), (1, '2021-07-02T00:00:00+00:00')])
    data['id'] = 'same-corrected-focus'
    data.loc[1, 'asset_sha256'] = 'b' * 64
    with pytest.raises(ValueError, match='one.*hash.*year|annual.*version'):
        build_panel(data, municipalities(), [2021], set())


@pytest.mark.parametrize('invalid', ['missing', 'null', 'empty'])
def test_requires_source_hash_for_each_observation(invalid):
    data = assignments([(0, '2021-01-02T00:00:00+00:00')])
    if invalid == 'missing':
        data = data.drop(columns='asset_sha256')
    else:
        data['asset_sha256'] = None if invalid == 'null' else ''
    with pytest.raises(ValueError, match='hash|columns'):
        build_panel(data, municipalities(), [2021], set())


def test_distinct_archive_hashes_across_years_preserve_both_years_labels():
    data = assignments([(0, '2021-01-02T00:00:00+00:00'), (1, '2022-01-02T00:00:00+00:00')])
    data.loc[1, 'asset_sha256'] = 'b' * 64
    panel = build_panel(data, municipalities(), [2021, 2022], set())
    jan_first = panel.loc[panel.as_of.dt.strftime('%m-%d') == '01-01']
    assert jan_first.sort_values(['as_of', 'municipality_code']).label_fire_detection_72h.tolist() == [
        1,
        0,
        0,
        0,
        0,
        1,
        0,
        0,
    ]
    assert panel.attrs['label_source_hashes'] == ['a' * 64, 'b' * 64]
