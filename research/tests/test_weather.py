import numpy as np
import pandas as pd
import pytest

from foresttwin_study.weather import lagged_weather, metric, read_station


def test_lagged_features_exclude_current_and_future_hours():
    index = pd.date_range('2025-01-01', '2025-01-10', freq='h', tz='UTC')
    hours = pd.DataFrame({'rain': 1.0, 'humidity': 50.0, 'wind': 2.0}, index=index)
    cutoff = pd.Timestamp('2025-01-09', tz='UTC')
    before = lagged_weather(hours, 2025).loc[cutoff]
    hours.loc[cutoff:, :] = 99.0
    after = lagged_weather(hours, 2025).loc[cutoff]
    pd.testing.assert_series_equal(before, after)
    assert before['rain_7d_mm'] == 168
    assert before['humidity_min_24h'] == 50


def test_insufficient_weather_is_missing_and_not_zero_rain():
    index = pd.date_range('2025-01-01', periods=24, freq='h', tz='UTC')
    hours = pd.DataFrame({'rain': np.nan, 'humidity': np.nan, 'wind': np.nan}, index=index)
    features = lagged_weather(hours, 2025)
    assert features.isna().all().all()


def test_all_negative_prediction_keeps_precision_undefined():
    result = metric(np.array([0, 1]), np.array([0.1, 0.2]), 0.5)
    assert result['precision'] is None
    assert result['recall'] == 0
    assert result['confusion']['fn'] == 1


def test_station_csv_missing_sentinel_and_coordinates():
    csv = (
        'ESTACAO:;TRES LAGOAS\nCODIGO (WMO):;A704\nLATITUDE:;-20,78\nLONGITUDE:;-51,70\n'
        'Data;Hora UTC;PRECIPITACAO TOTAL, HORARIO (mm);UMIDADE RELATIVA DO AR, HORARIA (%);VENTO, VELOCIDADE HORARIA (m/s);\n'
        '2025/01/01;0000 UTC;-9999;75;1,5;\n'
    ).encode('latin1')
    metadata, hours = read_station(csv)
    assert metadata['latitude'] == -20.78
    assert hours.rain.isna().all()
    assert hours.wind.iloc[0] == 1.5
    assert str(hours.index.tz) == 'UTC'


def test_station_rejects_non_hourly_time():
    csv = (
        'ESTACAO:;TRES LAGOAS\nCODIGO (WMO):;A704\nLATITUDE:;-20,78\nLONGITUDE:;-51,70\n'
        'Data;Hora UTC;PRECIPITACAO TOTAL, HORARIO (mm);UMIDADE RELATIVA DO AR, HORARIA (%);VENTO, VELOCIDADE HORARIA (m/s);\n'
        '2025/01/01;0030 UTC;0;75;1,5;\n'
    ).encode('latin1')
    with pytest.raises(ValueError, match='HH00'):
        read_station(csv)
