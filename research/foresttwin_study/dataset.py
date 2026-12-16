"""Retrospective municipality-day labels, with pre-2021 static predictors only.

``years`` declares the complete annual INPE archives supplied by the caller.
An archive may contain no observations for a municipality; that is not missing
coverage. Annual windows never borrow labels from the following year's file.
The target is an unconfirmed orbital detection in (as_of, as_of + 72h].
"""

from collections.abc import Sequence
from email.utils import parsedate_to_datetime

import geopandas as gpd
import numpy as np
import pandas as pd

from .geography import _validate_municipalities, _version

FEATURE_COLUMNS = ('month', 'day_of_year', 'day_of_week', 'area_m2', 'centroid_longitude', 'centroid_latitude')
PANEL_COLUMNS = ('municipality_code', 'as_of', 'label_fire_detection_72h', *FEATURE_COLUMNS, 'split')
HORIZON = pd.Timedelta(hours=72)
SUPPORTED_YEARS = frozenset({2021, 2022, 2023, 2024, 2025})


def _utc_times(values: pd.Series, name: str) -> pd.Series:
    # pd.to_datetime(..., utc=True) would silently interpret naive input as UTC.
    if not values.map(lambda value: pd.notna(value) and pd.Timestamp(value).tzinfo is not None).all():
        raise ValueError(f'{name} requires timezone-aware non-null timestamps')
    return pd.to_datetime(values, utc=True)


def _split(year: int, is_region: bool) -> str | None:
    if year == 2025:
        return 'spatial_test' if is_region else 'temporal_test'
    if is_region or year == 2024:
        return None
    return {2021: 'train', 2022: 'train', 2023: 'validation'}.get(year)


def build_panel(
    assignments_2019: pd.DataFrame, municipalities_2019: gpd.GeoDataFrame, years: Sequence[int], region_ids: set[str]
) -> pd.DataFrame:
    """Build daily UTC samples, omitting held-out fitting rows and uncovered ends.

    Call only after successfully parsing every complete archive in ``years``.
    Null spatial assignments remain in an audit count and cannot label a unit.
    HTTP Last-Modified is publication evidence for the fixed IBGE 2019 asset;
    present-day retrieval is never substituted for historical availability.
    """
    _validate_municipalities(municipalities_2019)
    if _version(municipalities_2019) != '2019':
        raise ValueError('Model features require geometry_version 2019')
    codes = set(municipalities_2019.CD_MUN)
    if not region_ids.issubset(codes):
        raise ValueError('Region contains unknown municipal codes')
    years = list(years)
    if len(set(years)) != len(years) or not set(years).issubset(SUPPORTED_YEARS):
        raise ValueError('Expected distinct archive years from 2021 through 2025')
    headers = {key.lower(): value for key, value in municipalities_2019.attrs.get('http_metadata', {}).items()}
    try:
        published_at = pd.Timestamp(parsedate_to_datetime(headers['last-modified']))
    except (KeyError, TypeError, ValueError) as error:
        raise ValueError('IBGE 2019 requires publication evidence in Last-Modified') from error
    if published_at.tzinfo is None or published_at >= pd.Timestamp('2021-01-01', tz='UTC'):
        raise ValueError('IBGE static features must be published before 2021')

    required = {'municipality_code', 'observed_at', 'source_year', 'geometry_version', 'asset_sha256'}
    if not required.issubset(assignments_2019.columns):
        raise ValueError('Missing assignment columns')
    observations = assignments_2019.copy()
    if observations.geometry_version.isna().any() or not observations.geometry_version.eq('2019').all():
        raise ValueError('Labels require geometry_version 2019 assignments')
    if not set(observations.municipality_code.dropna()).issubset(codes):
        raise ValueError('Assignment contains unknown municipal codes')
    observations['observed_at'] = _utc_times(observations.observed_at, 'observed_at')
    if not observations.observed_at.dt.year.eq(observations.source_year).all():
        raise ValueError('Observation timestamp does not match source_year')
    if not observations.asset_sha256.map(lambda value: isinstance(value, str) and bool(value.strip())).all():
        raise ValueError('Every observation requires a nonempty source hash')
    if not observations.groupby('source_year').asset_sha256.nunique().eq(1).all():
        raise ValueError('Expected exactly one source hash per archive year; select one annual version')
    if 'id' in observations and observations.duplicated(['id', 'asset_sha256']).any():
        raise ValueError('Duplicate observation identity')
    observations = observations.loc[observations.source_year.isin(years)]

    projected = municipalities_2019.to_crs(6933)
    centroids = projected.geometry.centroid.to_crs(4326)
    static = pd.DataFrame(
        {
            'municipality_code': municipalities_2019.CD_MUN.to_numpy(),
            'area_m2': projected.area.to_numpy(),
            'centroid_longitude': centroids.x.to_numpy(),
            'centroid_latitude': centroids.y.to_numpy(),
        }
    )
    blocks = []
    exclusions = []
    for year in sorted(years):
        boundary = pd.Timestamp(f'{year + 1}-01-01', tz='UTC')
        # Strictly before the next annual file: t+72h == Jan 1 is uncovered.
        days = pd.date_range(pd.Timestamp(f'{year}-01-01', tz='UTC'), boundary - HORIZON, freq='D', inclusive='left')
        yearly = observations.loc[observations.source_year == year]
        for row in static.itertuples(index=False):
            split = _split(year, row.municipality_code in region_ids)
            exclusions.append(
                {
                    'municipality_code': row.municipality_code,
                    'year': year,
                    'uncovered_end_days': 3,
                    'held_out_days': len(days) if split is None else 0,
                }
            )
            if split is None:
                continue
            times = pd.DatetimeIndex(
                yearly.loc[yearly.municipality_code == row.municipality_code, 'observed_at']
            ).sort_values()
            labels = (times.searchsorted(days + HORIZON, side='right') > times.searchsorted(days, side='right')).astype(
                'int8'
            )
            blocks.append(
                pd.DataFrame(
                    {
                        'municipality_code': row.municipality_code,
                        'as_of': days,
                        'label_fire_detection_72h': labels,
                        'month': days.month,
                        'day_of_year': days.dayofyear,
                        'day_of_week': days.dayofweek,
                        'area_m2': row.area_m2,
                        'centroid_longitude': row.centroid_longitude,
                        'centroid_latitude': row.centroid_latitude,
                        'split': split,
                    }
                )
            )
    if blocks:
        panel = pd.concat(blocks, ignore_index=True).sort_values(['as_of', 'municipality_code']).reset_index(drop=True)
    else:
        panel = pd.DataFrame(columns=PANEL_COLUMNS)
        panel['as_of'] = pd.to_datetime(panel.as_of, utc=True)
    panel.attrs = {
        'dataset_version': 'municipality-day-72h-v1',
        'horizon_hours': 72,
        'target_interval': '(as_of, as_of+72h]',
        'archive_coverage_years': sorted(years),
        'feature_columns': list(FEATURE_COLUMNS),
        'geometry_version': '2019',
        'area_crs': 'EPSG:6933',
        'centroid_method': 'EPSG:6933 centroid transformed to EPSG:4326',
        'geometry_published_at': published_at.isoformat(),
        'geometry_source': dict(municipalities_2019.attrs),
        'region_ids': sorted(region_ids),
        'excluded_end_of_year_days_per_municipality': 3,
        'exclusions_by_municipality_year': exclusions,
        'unmatched_assignments_by_year': {
            str(year): int(((observations.source_year == year) & observations.municipality_code.isna()).sum())
            for year in sorted(years)
        },
        'label_source_hashes': sorted(observations.asset_sha256.unique()),
    }
    validate_partitions(panel, region_ids)
    return panel


def validate_partitions(panel: pd.DataFrame, region_ids: set[str]) -> None:
    """Reject extra predictors, temporal leakage, spatial leakage and bad labels."""
    if len(panel.columns) != len(PANEL_COLUMNS) or set(panel.columns) != set(PANEL_COLUMNS):
        raise ValueError('Unexpected panel columns; only approved static/calendar features are allowed')
    times = _utc_times(panel.as_of, 'as_of')
    if not times.eq(times.dt.normalize()).all():
        raise ValueError('as_of must be a UTC day boundary')
    if panel.municipality_code.isna().any() or panel.duplicated(['municipality_code', 'as_of']).any():
        raise ValueError('Expected one row per municipality-day')
    if not panel.label_fire_detection_72h.isin([0, 1]).all():
        raise ValueError('Orbital detection label must be binary and non-null')
    if panel.empty:
        return
    expected = [_split(year, code in region_ids) for year, code in zip(times.dt.year, panel.municipality_code)]
    if any(value is None for value in expected) or not panel.split.eq(expected).all():
        raise ValueError('Invalid year/region partition split (2024 is excluded)')
    boundaries = pd.to_datetime((times.dt.year + 1).astype(str) + '-01-01', utc=True)
    if not (times + HORIZON < boundaries).all():
        raise ValueError('Label window exceeds annual archive coverage')
    if not np.isfinite(panel[list(FEATURE_COLUMNS)].to_numpy(dtype=float)).all() or not panel.area_m2.gt(0).all():
        raise ValueError('Static/calendar features must be finite with positive projected area')
    if (
        not panel.month.eq(times.dt.month).all()
        or not panel.day_of_year.eq(times.dt.dayofyear).all()
        or not panel.day_of_week.eq(times.dt.dayofweek).all()
    ):
        raise ValueError('Calendar features must match as_of')
