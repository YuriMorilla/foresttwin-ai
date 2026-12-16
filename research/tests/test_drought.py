import math

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.drought import (
    DRY_DAY_MM,
    LOOKBACK_DAYS,
    drought_frame,
    fma_series,
    vapour_pressure_deficit_kpa,
)


def hourly(start, days, *, rain=0.0, temperature=30.0, humidity=50.0, vpd=np.nan):
    index = pd.date_range(start, periods=days * 24, freq='h', tz='UTC')
    return pd.DataFrame(
        {
            'precipitation_mm': rain,
            'temperature_c': temperature,
            'humidity_pct': humidity,
            'vpd_kpa': vpd,
        },
        index=index,
    )


def test_fma_matches_hand_computed_monte_alegre_values():
    # Day: (RH at 13h local, rain in the 24h ending at 13h local).
    days = [(50, 0), (40, 0), (25, 3.0), (50, 6.0), (20, 11.0), (40, 13.0), (50, 0)]
    values = fma_series([d[0] for d in days], [d[1] for d in days])
    expected = [2.0, 4.5, 4.5 * 0.7 + 4, (4.5 * 0.7 + 4) * 0.4 + 2]
    expected.append(expected[-1] * 0.2 + 5)
    expected += [0.0, 2.0]
    assert values == pytest.approx(expected)


@pytest.mark.parametrize(
    ('rain', 'kept'),
    [(2.4, 1.0), (2.5, 0.7), (4.9, 0.7), (5.0, 0.4), (9.9, 0.4), (10.0, 0.2), (12.9, 0.2)],
)
def test_fma_rain_restriction_bands(rain, kept):
    assert fma_series([50, 50], [0, rain]) == pytest.approx([2.0, 2.0 * kept + 2.0])


def test_fma_rain_above_12_9_resets_and_restarts_next_day():
    assert fma_series([50, 50, 25], [0, 13.0, 0]) == pytest.approx([2.0, 0.0, 4.0])


def test_fma_unknown_day_makes_the_chain_unknown():
    assert fma_series([50, None, 50], [0, 0, 0])[1:] == [None, None]
    assert fma_series([50, 50], [0, float('nan')])[1] is None


def test_vpd_is_computed_from_temperature_and_humidity():
    # Tetens: es(30 °C) = 4.2431 kPa; 50% RH leaves half as deficit.
    assert vapour_pressure_deficit_kpa(30.0, 50.0) == pytest.approx(2.1216, abs=1e-3)
    assert vapour_pressure_deficit_kpa(30.0, 100.0) == pytest.approx(0.0)


def test_rain_windows_use_only_hours_that_ended_before_the_cutoff():
    hours = hourly('2023-07-01T00:00Z', 40)
    cutoff = pd.Timestamp('2023-08-05T12:00Z')
    base = drought_frame(hours, pd.DatetimeIndex([cutoff])).iloc[0]
    # The accumulation stamped at the cutoff covers (t-1h, t]: it ends at t, so excluded.
    later = hours.copy()
    later.loc[later.index >= cutoff, ['precipitation_mm', 'temperature_c']] = [50.0, 45.0]
    later.loc[later.index >= cutoff, 'humidity_pct'] = 5.0
    assert drought_frame(later, pd.DatetimeIndex([cutoff])).iloc[0].equals(base)
    # The last hour before the cutoff is included in every window.
    earlier = hours.copy()
    earlier.loc[cutoff - pd.Timedelta(hours=1), 'precipitation_mm'] = 4.0
    row = drought_frame(earlier, pd.DatetimeIndex([cutoff])).iloc[0]
    for name in ('rain_24h_mm', 'rain_72h_mm', 'rain_7d_mm', 'rain_30d_mm'):
        assert row[name] == pytest.approx(4.0)


def test_rain_window_boundaries():
    hours = hourly('2023-07-01T00:00Z', 40)
    cutoff = pd.Timestamp('2023-08-05T12:00Z')
    hours.loc[cutoff - pd.Timedelta(hours=24), 'precipitation_mm'] = 1.0  # inside 24h
    hours.loc[cutoff - pd.Timedelta(hours=25), 'precipitation_mm'] = 2.0  # outside 24h
    row = drought_frame(hours, pd.DatetimeIndex([cutoff])).iloc[0]
    assert row.rain_24h_mm == pytest.approx(1.0)
    assert row.rain_72h_mm == pytest.approx(3.0)


def test_off_hour_cutoff_uses_the_last_completed_hour():
    hours = hourly('2023-07-01T00:00Z', 40)
    hours.loc[pd.Timestamp('2023-08-05T14:00Z'), 'precipitation_mm'] = 3.0
    on = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T14:00Z')])).iloc[0]
    off = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T14:07Z')])).iloc[0]
    assert on.rain_24h_mm == 0
    assert off.rain_24h_mm == pytest.approx(3.0)


def test_missing_hour_in_a_window_is_unknown_never_zero_rain():
    hours = hourly('2023-07-01T00:00Z', 40)
    cutoff = pd.Timestamp('2023-08-05T12:00Z')
    hours.loc[cutoff - pd.Timedelta(hours=100), 'precipitation_mm'] = np.nan
    row = drought_frame(hours, pd.DatetimeIndex([cutoff])).iloc[0]
    assert row.rain_24h_mm == 0 and row.rain_72h_mm == 0
    assert math.isnan(row.rain_7d_mm) and math.isnan(row.rain_30d_mm)
    # Absent hours (a gap in the index) are missing too.
    gap = hourly('2023-07-01T00:00Z', 40).drop(index=cutoff - pd.Timedelta(hours=2))
    assert math.isnan(drought_frame(gap, pd.DatetimeIndex([cutoff])).iloc[0].rain_24h_mm)


def test_dry_days_count_back_to_the_last_wet_day():
    hours = hourly('2023-07-01T00:00Z', 40)
    # FMA day D is the 24h ending at 13h local (17 UTC) of D.
    hours.loc[pd.Timestamp('2023-08-01T10:00Z'), 'precipitation_mm'] = DRY_DAY_MM  # wet day ends 08-01 17Z
    hours.loc[pd.Timestamp('2023-08-03T10:00Z'), 'precipitation_mm'] = DRY_DAY_MM - 0.1  # still dry
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T18:00Z')])).iloc[0]
    assert row.dry_days == 4  # 08-02, 08-03, 08-04, 08-05
    before = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T17:00Z')])).iloc[0]
    assert before.dry_days == 3  # 08-05 ends at 17Z and is not complete before a 17Z cutoff


def test_dry_days_with_a_gap_before_any_wet_day_is_unknown():
    hours = hourly('2023-07-01T00:00Z', 40)
    hours.loc[pd.Timestamp('2023-08-01T10:00Z'), 'precipitation_mm'] = 5.0
    hours.loc[pd.Timestamp('2023-08-03T10:00Z'), 'precipitation_mm'] = np.nan
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T18:00Z')])).iloc[0]
    assert math.isnan(row.dry_days)
    # A gap older than the last wet day does not matter.
    hours.loc[pd.Timestamp('2023-08-03T10:00Z'), 'precipitation_mm'] = 0.0
    hours.loc[pd.Timestamp('2023-07-25T10:00Z'), 'precipitation_mm'] = np.nan
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T18:00Z')])).iloc[0]
    assert row.dry_days == 4


def test_dry_days_and_fma_are_capped_by_the_lookback():
    hours = hourly('2023-06-01T00:00Z', 70, humidity=50.0)
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T18:00Z')])).iloc[0]
    assert row.dry_days == LOOKBACK_DAYS
    assert row.fma == pytest.approx(2.0 * LOOKBACK_DAYS)


def test_fma_uses_relative_humidity_at_13h_local():
    hours = hourly('2023-07-01T00:00Z', 40, humidity=80.0)
    hours.loc[hours.index.hour == 17, 'humidity_pct'] = 25.0
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T18:00Z')])).iloc[0]
    assert row.fma == pytest.approx(4.0 * LOOKBACK_DAYS)


def test_short_history_is_unknown():
    hours = hourly('2023-07-25T00:00Z', 12)
    row = drought_frame(hours, pd.DatetimeIndex([pd.Timestamp('2023-08-05T12:00Z')])).iloc[0]
    assert not math.isnan(row.rain_7d_mm)
    assert math.isnan(row.rain_30d_mm) and math.isnan(row.fma)


def test_24h_extremes_and_vpd_fallback():
    hours = hourly('2023-07-01T00:00Z', 40)
    cutoff = pd.Timestamp('2023-08-05T12:00Z')
    hours.loc[cutoff - pd.Timedelta(hours=5), ['temperature_c', 'humidity_pct']] = [38.0, 15.0]
    hours.loc[cutoff - pd.Timedelta(hours=30), ['temperature_c', 'humidity_pct']] = [41.0, 8.0]  # outside
    row = drought_frame(hours, pd.DatetimeIndex([cutoff])).iloc[0]
    assert row.temperature_max_24h_c == 38.0
    assert row.humidity_min_24h_pct == 15.0
    assert row.vpd_max_24h_kpa == pytest.approx(vapour_pressure_deficit_kpa(38.0, 15.0))
    # A provider VPD value wins over the derived one.
    hours.loc[cutoff - pd.Timedelta(hours=2), 'vpd_kpa'] = 9.5
    assert drought_frame(hours, pd.DatetimeIndex([cutoff])).iloc[0].vpd_max_24h_kpa == 9.5
