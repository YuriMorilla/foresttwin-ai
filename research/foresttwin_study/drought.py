"""Drought and rain features from an hourly GFS series, shared by v2 training and live.

Leakage rule: a feature at cutoff ``t`` only uses hourly values whose interval
ended strictly before ``t``. Open-Meteo stamps an hourly accumulation at the
end of its interval, so the value stamped ``h`` covers ``(h-1h, h]`` and is
usable only when ``h < t``. The last usable stamp is ``ceil_hour(t) - 1h``.

Missing hours stay missing: any absent or invalid hour inside a window makes
the feature unknown (NaN), never zero rain.

Monte Alegre index (FMA, Soares 1972): FMA_d = sum of 100/H_i, with H the
relative humidity at 13h local. Before adding day d, the running sum is
reduced by day d's rain: < 2.5 mm keeps it, 2.5-4.9 mm keeps 70%, 5.0-9.9 mm
keeps 40%, 10.0-12.9 mm keeps 20%, and more than 12.9 mm sets FMA_d to zero
(the sum restarts the next day). Here a day is the 24 h ending at 13h local
time (17 UTC, America/Campo_Grande has been UTC-4 without daylight saving since
2019), and day d's rain is the accumulation over that same 24 h. The running sum
starts at zero LOOKBACK_DAYS days back so training (yearly archives) and live
(provider ``past_days``) compute the same value; the official index has no
such cap.
"""

import math

import numpy as np
import pandas as pd

LOOKBACK_DAYS = 30
DRY_DAY_MM = 1.0  # a day with less than 1 mm accumulated is dry
LOCAL_13H_UTC_HOUR = 17  # 13h in America/Campo_Grande (UTC-4)
HOURLY_COLUMNS = ('precipitation_mm', 'temperature_c', 'humidity_pct', 'vpd_kpa')
RAW_FEATURES = (
    'rain_24h_mm',
    'rain_72h_mm',
    'rain_7d_mm',
    'rain_30d_mm',
    'dry_days',
    'fma',
    'vpd_max_24h_kpa',
    'humidity_min_24h_pct',
    'temperature_max_24h_c',
)
RAIN_WINDOWS_HOURS = {'rain_24h_mm': 24, 'rain_72h_mm': 72, 'rain_7d_mm': 168, 'rain_30d_mm': 720}


def vapour_pressure_deficit_kpa(temperature_c, humidity_pct):
    """Tetens saturation vapour pressure times the unsaturated fraction."""
    saturation = 0.6108 * np.exp(17.27 * np.asarray(temperature_c) / (np.asarray(temperature_c) + 237.3))
    return saturation * (1 - np.asarray(humidity_pct) / 100)


def _kept_fraction(rain_mm):
    if rain_mm < 2.5:
        return 1.0
    if rain_mm < 5.0:
        return 0.7
    if rain_mm < 10.0:
        return 0.4
    if rain_mm <= 12.9:
        return 0.2
    return 0.0


def _known(value):
    return value is not None and math.isfinite(value)


def fma_series(humidity_13h, rain_mm):
    """Running FMA per day; ``None`` from an unknown day until a reset by heavy rain."""
    values, current = [], 0.0
    for humidity, rain in zip(humidity_13h, rain_mm, strict=True):
        if _known(rain) and rain > 12.9:
            current = 0.0
        elif current is None or not _known(rain) or not _known(humidity) or humidity <= 0:
            current = None
        else:
            current = current * _kept_fraction(rain) + 100 / humidity
        values.append(current)
    return values


def _days(series_end, rain24, humidity):
    """Daily (24 h ending 13h local) rain, RH at 13h local, FMA and dry-day count."""
    ends = series_end[series_end.hour == LOCAL_13H_UTC_HOUR]
    rain = rain24.reindex(ends).to_numpy(float)
    rh = humidity.reindex(ends).to_numpy(float)
    fma = np.full(len(ends), np.nan)
    dry = np.full(len(ends), np.nan)
    for i in range(len(ends)):
        if i >= LOOKBACK_DAYS - 1:
            window = fma_series(
                rh[i - LOOKBACK_DAYS + 1 : i + 1].tolist(), rain[i - LOOKBACK_DAYS + 1 : i + 1].tolist()
            )
            fma[i] = np.nan if window[-1] is None else window[-1]
        count = 0
        for j in range(i, -1, -1):
            if count == LOOKBACK_DAYS:
                break
            if not math.isfinite(rain[j]):
                count = None
                break
            if rain[j] >= DRY_DAY_MM:
                break
            count += 1
        else:
            if count < LOOKBACK_DAYS:
                count = None  # ran out of history before finding a wet day
        dry[i] = np.nan if count is None else count
    return pd.DataFrame({'fma': fma, 'dry_days': dry}, index=ends)


def drought_frame(hours, cutoffs):
    """Raw drought features for each cutoff, NaN where any needed hour is unknown."""
    cutoffs = pd.DatetimeIndex(cutoffs)
    if cutoffs.tz is None:
        raise ValueError('UTC-aware cutoffs required')
    cutoffs = cutoffs.tz_convert('UTC')
    frame = hours.copy()
    if frame.index.tz is None:
        raise ValueError('UTC-aware hourly index required')
    frame.index = frame.index.tz_convert('UTC')
    for column in HOURLY_COLUMNS:
        if column not in frame:
            frame[column] = np.nan
    grid = pd.date_range(frame.index.min(), frame.index.max(), freq='h')
    frame = frame.reindex(grid)
    derived = vapour_pressure_deficit_kpa(frame.temperature_c, frame.humidity_pct)
    vpd = frame.vpd_kpa.where(frame.vpd_kpa.notna(), derived)
    rolled = {name: frame.precipitation_mm.rolling(n, min_periods=n).sum() for name, n in RAIN_WINDOWS_HOURS.items()}
    rolled['vpd_max_24h_kpa'] = vpd.rolling(24, min_periods=24).max()
    rolled['humidity_min_24h_pct'] = frame.humidity_pct.rolling(24, min_periods=24).min()
    rolled['temperature_max_24h_c'] = frame.temperature_c.rolling(24, min_periods=24).max()
    hourly = pd.DataFrame(rolled, index=grid)
    days = _days(grid, rolled['rain_24h_mm'], frame.humidity_pct)

    last = cutoffs.ceil('h') - pd.Timedelta(hours=1)
    result = hourly.reindex(last)
    # Latest daily value whose 24 h ended at or before the last usable stamp.
    position = days.index.searchsorted(last, side='right') - 1
    for name in ('fma', 'dry_days'):
        values = days[name].to_numpy()
        result[name] = np.where(position >= 0, values[np.clip(position, 0, None)] if len(values) else np.nan, np.nan)
    result.loc[(last < grid[0]) | (last > grid[-1])] = np.nan
    result.index = cutoffs
    return result[list(RAW_FEATURES)]
