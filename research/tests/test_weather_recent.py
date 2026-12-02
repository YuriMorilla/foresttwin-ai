from datetime import UTC, datetime
import hashlib
import json
import pytest
from foresttwin_study import weather_recent
from foresttwin_study.weather_recent import normalize


def test_missing_measurement_is_not_dry_weather_and_future_is_excluded():
    rows = [{'CD_ESTACAO': 'A704', 'DT_MEDICAO': '2026-11-29', 'HR_MEDICAO': '1200',
             'CHUVA': '-9999', 'TEM_INS': '33.1', 'UMD_INS': '22', 'VEN_VEL': None},
            {'CD_ESTACAO': 'A704', 'DT_MEDICAO': '2026-11-30', 'HR_MEDICAO': '1200'}]
    result = normalize(rows, 'A704', datetime(2026, 11, 29, 13, tzinfo=UTC))
    assert len(result) == 1
    assert result[0]['rain_mm'] is None
    assert result[0]['temperature_c'] == 33.1


def test_wrong_station_rejected():
    with pytest.raises(ValueError):
        normalize([{'CD_ESTACAO': 'A710'}], 'A704', datetime.now(UTC))


NOW = datetime(2026, 12, 1, 12, tzinfo=UTC)


def model_response():
    return {'latitude': -20.75, 'longitude': -51.68, 'utc_offset_seconds': 0,
            'current_units': {'time': 'iso8601', 'interval': 'seconds', 'temperature_2m': '°C',
                              'relative_humidity_2m': '%', 'precipitation': 'mm',
                              'wind_speed_10m': 'km/h', 'wind_direction_10m': '°'},
            'current': {'time': '2026-12-01T12:00', 'interval': 900,
                        'temperature_2m': 31.2, 'relative_humidity_2m': 52,
                        'precipitation': 0, 'wind_speed_10m': 14.2, 'wind_direction_10m': 220}}


def test_model_current_keeps_units_and_validity_separate_from_retrieval():
    result = weather_recent.normalize_model(model_response(), NOW)
    assert result == {'valid_at': NOW.isoformat(), 'temperature_c': 31.2, 'humidity_pct': 52,
                      'precipitation_mm': 0, 'precipitation_interval_s': 900,
                      'wind_kmh': 14.2, 'wind_direction_deg': 220}


@pytest.mark.parametrize('change', ['missing_current', 'empty', 'null', 'unit', 'stale', 'future',
                                   'missing_field', 'boolean', 'nan', 'bad_interval'])
def test_model_current_rejects_unusable_or_mislabelled_values(change):
    payload = model_response()
    if change == 'missing_current':
        del payload['current']
    elif change == 'empty':
        payload['current'] = {}
    elif change == 'null':
        payload['current']['temperature_2m'] = None
    elif change == 'unit':
        payload['current_units']['wind_speed_10m'] = 'm/s'
    elif change == 'stale':
        payload['current']['time'] = '2026-12-01T08:59'
    elif change == 'future':
        payload['current']['time'] = '2026-12-01T13:01'
    elif change == 'missing_field':
        del payload['current']['precipitation']
    elif change == 'boolean':
        payload['current']['temperature_2m'] = True
    elif change == 'nan':
        payload['current']['temperature_2m'] = float('nan')
    elif change == 'bad_interval':
        payload['current']['interval'] = 0
    with pytest.raises(ValueError):
        weather_recent.normalize_model(payload, NOW)


def test_collection_preserves_raw_provenance_and_keeps_inmet_failure_visible(tmp_path, monkeypatch):
    raw = json.dumps(model_response(), ensure_ascii=False).encode()
    monkeypatch.setattr(weather_recent, 'get', lambda path: b'')
    monkeypatch.setattr(weather_recent, 'get_url', lambda url: raw)
    result = weather_recent.collect(tmp_path, now=NOW)
    assert all(station['status'] == 'unavailable' for station in result['stations'])
    assert len(result['model_locations']) == 5
    entry = result['model_locations'][-1]
    assert entry['status'] == 'available'
    assert entry['kind'] == 'model_estimate'
    assert entry['model'] == 'gfs_global'
    assert entry['retrieved_at'] == NOW.isoformat()
    assert entry['sha256'] == hashlib.sha256(raw).hexdigest()
    assert 'models=gfs_global' in entry['source_url']
    assert 'wind_speed_unit=kmh' in entry['source_url']
    assert (tmp_path / 'research/data/open-meteo-recent' / (entry['sha256'] + '.json')).read_bytes() == raw
    assert (tmp_path / 'research/data/open-meteo-recent/attempts.jsonl').exists()


def test_failed_refresh_preserves_last_known_without_resetting_retrieval_clock(tmp_path, monkeypatch):
    raw = json.dumps(model_response(), ensure_ascii=False).encode()
    monkeypatch.setattr(weather_recent, 'get', lambda path: b'')
    monkeypatch.setattr(weather_recent, 'get_url', lambda url: raw)
    initial = weather_recent.collect(tmp_path, now=NOW)
    def failed(url):
        raise OSError('source unavailable')
    monkeypatch.setattr(weather_recent, 'get_url', failed)
    later = datetime(2026, 12, 1, 16, tzinfo=UTC)
    snapshot = weather_recent.collect(tmp_path, now=later)
    old, new = initial['model_locations'][-1], snapshot['model_locations'][-1]
    assert new['status'] == 'stale'
    assert new['temperature_c'] == old['temperature_c']
    assert new['valid_at'] == old['valid_at']
    assert new['retrieved_at'] == old['retrieved_at']
    assert new['sha256'] == old['sha256']
    assert new['checked_at'] == later.isoformat()
    assert 'source unavailable' in new['reason']


def test_failed_refresh_does_not_trust_an_unverifiable_previous_value(tmp_path, monkeypatch):
    raw = json.dumps(model_response(), ensure_ascii=False).encode()
    monkeypatch.setattr(weather_recent, 'get', lambda path: b'')
    monkeypatch.setattr(weather_recent, 'get_url', lambda url: raw)
    initial = weather_recent.collect(tmp_path, now=NOW)
    initial['model_locations'][-1]['temperature_c'] = 99
    output = tmp_path / 'public/live/weather.json'
    output.write_text(json.dumps(initial), encoding='utf8')
    def failed(url):
        raise OSError('source unavailable')
    monkeypatch.setattr(weather_recent, 'get_url', failed)
    entry = weather_recent.collect(tmp_path, now=NOW)['model_locations'][-1]
    assert entry['status'] == 'unavailable'
    assert entry['temperature_c'] is None


@pytest.mark.parametrize('prior', [[], {'model_locations': None}])
def test_invalid_previous_snapshot_cannot_prevent_explicit_failure(tmp_path, monkeypatch, prior):
    output = tmp_path / 'public/live/weather.json'
    output.parent.mkdir(parents=True)
    output.write_text(json.dumps(prior), encoding='utf8')
    monkeypatch.setattr(weather_recent, 'get', lambda path: b'[]')
    monkeypatch.setattr(weather_recent, 'get_url', lambda url: b'{}')
    snapshot = weather_recent.collect(tmp_path, now=NOW)
    assert all(entry['status'] == 'unavailable' for entry in snapshot['model_locations'])


def test_malformed_station_response_does_not_hide_model_alternative(tmp_path, monkeypatch):
    monkeypatch.setattr(weather_recent, 'get', lambda path: b'[null]')
    monkeypatch.setattr(weather_recent, 'get_url', lambda url: json.dumps(model_response()).encode())
    snapshot = weather_recent.collect(tmp_path, now=NOW)
    assert all(entry['status'] == 'unavailable' for entry in snapshot['stations'])
    assert all(entry['status'] == 'available' for entry in snapshot['model_locations'])


@pytest.mark.parametrize('url', ['http://api.open-meteo.com/v1/forecast',
                               'https://evil.invalid/v1/forecast',
                               'https://api.open-meteo.com@evil.invalid/v1/forecast',
                               'https://api.open-meteo.com:444/v1/forecast'])
def test_network_rejects_untrusted_urls_before_fetch(url):
    with pytest.raises(ValueError):
        weather_recent.get_url(url)
def test_timestamp_without_any_measurement_is_not_station_availability():
    from datetime import UTC, datetime
    from foresttwin_study.weather_recent import normalize
    assert normalize([{'CD_ESTACAO': 'A704', 'DT_MEDICAO': '2026-12-01',
                       'HR_MEDICAO': '1200'}], 'A704', datetime(2026, 12, 1, 13, tzinfo=UTC)) == []

