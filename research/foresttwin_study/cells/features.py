"""Features per plantation cell at an issue time — one function for training and live.

``cell_features(as_of, sources)`` is the only feature code: the trainer calls it
once per day with sources that hold the whole archive, the live worker calls it
once with sources holding only what has been collected. Every input is cut at
its own availability lag before ``as_of``, so data published after the issue
time never enters (tests inject future values to prove it). Missing inputs stay
NaN; the model then abstains for that cell instead of reading NaN as zero.
"""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
import pandas as pd
from scipy.spatial import cKDTree

from ..weather_recent import LOCATIONS

CODES = tuple(item[0] for item in LOCATIONS)
LOCAL_OFFSET = pd.Timedelta(hours=-4)  # America/Campo_Grande, without daylight saving since 2019
ISSUE_HOUR_UTC = 4  # forecasts are issued at local midnight
HORIZON = pd.Timedelta(hours=72)
RAIN_LAG_DAYS = 7  # ERA5 reaches the Open-Meteo archive five to six days late; issue is at local midnight
DRY_DAY_MM = 1.0
DRY_DAYS_CAP = 60
VEGETATION_LAG = pd.Timedelta(hours=24)
VEGETATION_MAX_AGE = pd.Timedelta(days=60)
DETECTION_LAG = pd.Timedelta(hours=3)  # same as the municipal forecast's recent count
NEAREST_CAP_KM = 50.0

GROUPS = {
    'calendar': ['doy_sin', 'doy_cos'],
    'geography': ['municipality_' + c for c in CODES],
    'neighbors': ['detections_5km_24h_log1p', 'detections_10km_72h_log1p', 'nearest_detection_72h_km'],
    'rain': ['rain_7d_log1p', 'rain_30d_log1p', 'dry_days'],
    'vegetation': ['ndvi', 'ndmi', 'vegetation_age_days'],
    'landscape': ['plantation_fraction', 'road_km_log1p', 'urban_km_log1p'],
}
FEATURE_NAMES = [name for names in GROUPS.values() for name in names]
BASELINE = GROUPS['calendar'] + GROUPS['geography']
FEATURE_SETS = {
    'calendar': BASELINE,
    'neighbors': BASELINE + GROUPS['neighbors'],
    'rain': BASELINE + GROUPS['rain'],
    'vegetation': BASELINE + GROUPS['vegetation'],
    'landscape': BASELINE + GROUPS['landscape'],
    'full': FEATURE_NAMES,
}


def issue_times(start: str, end: str) -> pd.DatetimeIndex:
    """Local midnights from ``start`` to ``end`` (local dates, inclusive), as UTC instants."""
    days = pd.date_range(start, end, freq='D')
    return pd.DatetimeIndex(days + pd.Timedelta(hours=ISSUE_HOUR_UTC)).tz_localize('UTC')


def local_day(as_of: pd.Timestamp) -> pd.Timestamp:
    return (as_of.tz_convert('UTC').tz_localize(None) + LOCAL_OFFSET).normalize()


@dataclass
class VegetationLog:
    """Per-cell satellite index observations, each valid until the cell's next one."""

    cell_index: np.ndarray
    acquired: np.ndarray  # datetime64[ns] UTC, sorted
    following: np.ndarray  # next acquisition of the same cell, NaT-free (max when none)
    ndvi: np.ndarray
    ndmi: np.ndarray

    @classmethod
    def build(cls, observations: pd.DataFrame) -> VegetationLog:
        frame = observations[['cell_index', 'acquired_at', 'ndvi', 'ndmi']].copy()
        frame['acquired_at'] = pd.to_datetime(frame['acquired_at'], utc=True, format='ISO8601').dt.tz_localize(None)
        # Two scenes of the same day over one cell (tile overlap): keep their mean.
        frame = frame.groupby(['cell_index', 'acquired_at'], as_index=False)[['ndvi', 'ndmi']].mean()
        frame = frame.sort_values(['cell_index', 'acquired_at'])
        following = frame.groupby('cell_index').acquired_at.shift(-1).fillna(pd.Timestamp.max)
        frame['following'] = following
        frame = frame.sort_values('acquired_at', kind='stable')
        return cls(
            frame.cell_index.to_numpy(np.int64),
            frame.acquired_at.to_numpy('datetime64[ns]'),
            frame.following.to_numpy('datetime64[ns]'),
            frame.ndvi.to_numpy('float64'),
            frame.ndmi.to_numpy('float64'),
        )

    def latest(self, cutoff: pd.Timestamp, n_cells: int):
        cut = np.datetime64(cutoff.tz_convert('UTC').tz_localize(None), 'ns')
        start = np.searchsorted(self.acquired, cut - np.timedelta64(VEGETATION_MAX_AGE), side='left')
        stop = np.searchsorted(self.acquired, cut, side='left')
        part = slice(start, stop)
        current = self.following[part] >= cut
        index = self.cell_index[part][current]
        ndvi = np.full(n_cells, np.nan)
        ndmi = np.full(n_cells, np.nan)
        age = np.full(n_cells, np.nan)
        ndvi[index] = self.ndvi[part][current]
        ndmi[index] = self.ndmi[part][current]
        age[index] = (cut - self.acquired[part][current]) / np.timedelta64(1, 'D')
        return ndvi, ndmi, age


@dataclass
class Sources:
    """Inputs as collected: cells (static), rain, vegetation and detections."""

    # x, y (UTM 22S), municipality_code, rain_node, fraction, road_km, urban_km, and grid_index:
    # the row in the full grid, which is what vegetation observations refer to.
    cells: pd.DataFrame
    rain: pd.DataFrame | None = None  # rows: local days; columns: rain_node index 0..K-1; NaN = missing
    vegetation: VegetationLog | None = None
    detections: pd.DataFrame | None = None  # observed_at (UTC), x, y — reference satellite only
    detection_coverage: tuple[pd.Timestamp, pd.Timestamp] | None = None  # complete from..until (UTC)
    _rain_cache: dict = field(default_factory=dict, repr=False)


def _rain(as_of: pd.Timestamp, sources: Sources, n: int):
    nan = np.full(n, np.nan)
    if sources.rain is None or 'rain_node' not in sources.cells:
        return nan, nan, nan
    if 'array' not in sources._rain_cache:
        days = pd.DatetimeIndex(sources.rain.index).normalize()
        sources._rain_cache['days'] = days
        sources._rain_cache['array'] = sources.rain.to_numpy('float64')
    days, array = sources._rain_cache['days'], sources._rain_cache['array']
    end = local_day(as_of) - pd.Timedelta(days=RAIN_LAG_DAYS)
    wanted = pd.date_range(end - pd.Timedelta(days=DRY_DAYS_CAP + 29), end, freq='D')
    position = days.get_indexer(wanted)
    window = np.full((len(wanted), array.shape[1]), np.nan)
    window[position >= 0] = array[position[position >= 0]]
    node = sources.cells['rain_node'].to_numpy()
    total7 = window[-7:].sum(axis=0)  # NaN propagates: one missing day voids the total
    total30 = window[-30:].sum(axis=0)
    dry = np.full(array.shape[1], np.nan)
    count = np.zeros(array.shape[1])
    open_ = np.ones(array.shape[1], dtype=bool)
    for day in window[::-1][:DRY_DAYS_CAP]:
        unknown = open_ & np.isnan(day)
        wet = open_ & ~np.isnan(day) & (day >= DRY_DAY_MM)
        dry[wet] = count[wet]
        open_ &= ~(unknown | wet)
        count[open_] += 1
    dry[open_] = DRY_DAYS_CAP
    # ``unknown`` leaves dry NaN: the streak cannot be told without that day.
    return np.log1p(total7)[node], np.log1p(total30)[node], dry[node]


def _neighbors(as_of: pd.Timestamp, sources: Sources, n: int):
    nan = np.full(n, np.nan)
    if sources.detections is None or sources.detection_coverage is None:
        return nan, nan, nan
    seen_until = as_of - DETECTION_LAG
    start, until = sources.detection_coverage
    if as_of - HORIZON < start or seen_until > until:
        return nan, nan, nan
    observed = sources.detections['observed_at']
    recent = sources.detections[(observed >= as_of - HORIZON) & (observed < seen_until)]
    cells = sources.cells[['x', 'y']].to_numpy('float64')
    if recent.empty:
        return np.zeros(n), np.zeros(n), np.full(n, NEAREST_CAP_KM)
    last24 = recent[recent['observed_at'] >= as_of - pd.Timedelta(hours=24)]
    tree72 = cKDTree(recent[['x', 'y']].to_numpy('float64'))
    near72 = tree72.query_ball_point(cells, 10_000, return_length=True)
    distance, _ = tree72.query(cells, distance_upper_bound=NEAREST_CAP_KM * 1000)
    nearest = np.minimum(distance / 1000, NEAREST_CAP_KM)
    near24 = (
        cKDTree(last24[['x', 'y']].to_numpy('float64')).query_ball_point(cells, 5_000, return_length=True)
        if len(last24)
        else np.zeros(n)
    )
    return np.log1p(near24), np.log1p(near72), nearest


def cell_features(as_of: pd.Timestamp, sources: Sources) -> pd.DataFrame:
    """Feature matrix (one row per cell in ``sources.cells``) for issue time ``as_of``."""
    cells = sources.cells
    n = len(cells)
    out = {}
    day = local_day(as_of)
    angle = 2 * np.pi * (day.dayofyear - 1) / 365.25
    out['doy_sin'] = np.full(n, np.sin(angle))
    out['doy_cos'] = np.full(n, np.cos(angle))
    code = cells['municipality_code'].astype(str).to_numpy()
    for c in CODES:
        out['municipality_' + c] = (code == c).astype(float)
    out['detections_5km_24h_log1p'], out['detections_10km_72h_log1p'], out['nearest_detection_72h_km'] = _neighbors(
        as_of, sources, n
    )
    out['rain_7d_log1p'], out['rain_30d_log1p'], out['dry_days'] = _rain(as_of, sources, n)
    if sources.vegetation is not None:
        grid_index = (
            cells['grid_index'].to_numpy(np.int64) if 'grid_index' in cells else np.arange(n, dtype=np.int64)
        )
        size = int(max(grid_index.max(initial=-1), sources.vegetation.cell_index.max(initial=-1))) + 1
        ndvi, ndmi, age = sources.vegetation.latest(as_of - VEGETATION_LAG, size)
        out['ndvi'], out['ndmi'], age = ndvi[grid_index], ndmi[grid_index], age[grid_index]
        out['vegetation_age_days'] = age + VEGETATION_LAG / pd.Timedelta(days=1)  # age at issue time
    else:
        out['ndvi'] = out['ndmi'] = out['vegetation_age_days'] = np.full(n, np.nan)
    out['plantation_fraction'] = cells['fraction'].to_numpy('float64') if 'fraction' in cells else np.full(n, np.nan)
    for name in ('road_km', 'urban_km'):
        out[f'{name}_log1p'] = np.log1p(cells[name].to_numpy('float64')) if name in cells else np.full(n, np.nan)
    return pd.DataFrame(out, index=cells.index)[FEATURE_NAMES]


def cell_labels(as_of: pd.Timestamp, detection_cells: np.ndarray, observed_at: pd.Series, n: int) -> np.ndarray:
    """1 where a reference-satellite detection falls in the cell within (as_of, as_of + 72 h]."""
    hit = (observed_at > as_of) & (observed_at <= as_of + HORIZON) & (detection_cells >= 0)
    label = np.zeros(n, dtype=np.int8)
    label[detection_cells[hit.to_numpy()]] = 1
    return label
