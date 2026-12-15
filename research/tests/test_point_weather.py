"""Point/time association and preserved evidence for orbital weather context."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from urllib.parse import parse_qs, urlsplit

import pytest

from foresttwin_study import point_weather as weather

DETECTION = {'id': 'point-a', 'latitude': -20.11423, 'longitude': -52.85905, 'observed_at': '2025-01-05T17:49:00Z'}
NOW = datetime(2026, 12, 2, 2, tzinfo=UTC)


def payload():
    times = [(datetime(2025, 1, 4, 17, tzinfo=UTC) + timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(25)]
    return {
        'latitude': -20.125,
        'longitude': -52.875,
        'utc_offset_seconds': 0,
        'hourly_units': {
            'time': 'iso8601',
            'temperature_2m': '°C',
            'relative_humidity_2m': '%',
            'wind_speed_10m': 'km/h',
            'wind_direction_10m': '°',
            'precipitation': 'mm',
        },
        'hourly': {
            'time': times,
            'temperature_2m': [30.0] * 25,
            'relative_humidity_2m': [45.0] * 25,
            'wind_speed_10m': [12.0] * 25,
            'wind_direction_10m': [90.0] * 25,
            'precipitation': [99.0] + [1.0] * 24,
        },
    }


def prepare(root, detections=None):
    path = root / 'public/study/ms-2025.json'
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps({'detections': detections or [DETECTION]}), encoding='utf8')


def test_hour_floor_and_rain_endpoints_exclude_the_extra_first_reading():
    result = weather.normalize(payload(), DETECTION)
    assert result['hour_at'] == '2025-01-05T17:00:00Z'
    assert result['status'] == 'available'
    assert len(result['series']) == 25
    assert result['series'][0]['at'] == '2025-01-04T17:00:00Z'
    assert result['series'][-1]['at'] == '2025-01-05T17:00:00Z'
    assert sum(row['precipitation_mm'] for row in result['series'][1:]) == 24
    assert result['grid_latitude'] == -20.125


def test_missing_hours_and_nulls_are_retained_without_interpolation():
    data = payload()
    for values in data['hourly'].values():
        values.pop(3)
    data['hourly']['temperature_2m'][0] = None
    result = weather.normalize(data, DETECTION)
    assert result['status'] == 'partial'
    assert result['series'][0]['temperature_c'] is None
    assert result['series'][3] == {
        'at': '2025-01-04T20:00:00Z',
        'temperature_c': None,
        'humidity_pct': None,
        'wind_kmh': None,
        'wind_direction_deg': None,
        'precipitation_mm': None,
    }


@pytest.mark.parametrize('mutation', ['units', 'duplicate', 'grid', 'offset', 'length', 'minute', 'nonfinite'])
def test_rejects_ambiguous_time_units_location_and_values(mutation):
    data = payload()
    if mutation == 'units':
        data['hourly_units']['wind_speed_10m'] = 'm/s'
    elif mutation == 'duplicate':
        data['hourly']['time'][1] = data['hourly']['time'][0]
    elif mutation == 'grid':
        data['latitude'] = -24
    elif mutation == 'offset':
        data['utc_offset_seconds'] = -10800
    elif mutation == 'length':
        data['hourly']['precipitation'].pop()
    elif mutation == 'minute':
        data['hourly']['time'][0] = '2025-01-04T17:10'
    elif mutation == 'nonfinite':
        data['hourly']['temperature_2m'][0] = float('nan')
    with pytest.raises(ValueError):
        weather.normalize(data, DETECTION)


def test_all_nulls_are_unavailable_and_outside_hours_never_enter_series():
    data = payload()
    for key in data['hourly']:
        if key != 'time':
            data['hourly'][key] = [None] * 25
    result = weather.normalize(data, DETECTION)
    assert result['status'] == 'unavailable'
    assert len(result['series']) == 25
    data['hourly']['time'] = ['2025-01-06T%02d:00' % i for i in range(24)] + ['2025-01-07T00:00']
    data['hourly']['temperature_2m'][0] = 50
    assert weather.normalize(data, DETECTION)['status'] == 'unavailable'


def test_request_uses_point_coordinates_model_and_passage_dates():
    url = weather.source_url(DETECTION, NOW)
    parsed, query = urlsplit(url), parse_qs(urlsplit(url).query)
    assert parsed.hostname == 'historical-forecast-api.open-meteo.com'
    assert query['latitude'] == ['-20.11423']
    assert query['longitude'] == ['-52.85905']
    assert query['start_date'] == ['2025-01-04']
    assert query['end_date'] == ['2025-01-05']
    assert query['models'] == ['gfs_global']
    assert 'current' not in query
    recent = dict(DETECTION, observed_at='2026-12-01T23:59:00Z')
    assert urlsplit(weather.source_url(recent, NOW)).hostname == 'api.open-meteo.com'
    boundary = dict(DETECTION, observed_at='2026-11-27T02:59:00Z')
    assert urlsplit(weather.source_url(boundary, NOW + timedelta(minutes=58))).hostname == 'api.open-meteo.com'


def test_collect_preserves_raw_and_first_retrieval_and_refuses_corrupt_cache(tmp_path):
    prepare(tmp_path)
    raw = json.dumps(payload()).encode()
    first = weather.collect(tmp_path, now=NOW, fetch=lambda url: raw)
    record = first['records'][0]
    assert first['kind'] == 'model_estimate'
    assert record['sha256'] == hashlib.sha256(raw).hexdigest()
    raw_path = tmp_path / 'research/data/detection-weather/raw' / (record['sha256'] + '.json')
    assert raw_path.read_bytes() == raw

    def no_network(url):
        pytest.fail('The verified immutable request cache must be reused')

    second = weather.collect(tmp_path, now=NOW + timedelta(minutes=10), fetch=no_network)
    assert second['records'][0] == record
    raw_path.write_bytes(b'corrupted')
    third = weather.collect(tmp_path, now=NOW + timedelta(minutes=20), fetch=no_network)
    assert third['records'][0]['status'] == 'unavailable'
    assert third['records'][0]['error']


def test_failures_are_visible_and_not_retried_every_watch_iteration(tmp_path):
    prepare(tmp_path)

    def unavailable(url):
        raise OSError('HTTP 503')

    first = weather.collect(tmp_path, now=NOW, fetch=unavailable)
    record = first['records'][0]
    assert record['status'] == 'unavailable'
    assert record['sha256'] is None
    assert record['series'] == []
    assert '503' in record['error']
    second = weather.collect(
        tmp_path, now=NOW + timedelta(minutes=2), fetch=lambda url: pytest.fail('Failed records need a retry cooldown')
    )
    assert second['records'] == first['records']
    third = weather.collect(tmp_path, now=NOW + timedelta(hours=7), fetch=lambda url: json.dumps(payload()).encode())
    assert third['records'][0]['status'] == 'available'


def test_watch_adds_live_identity_and_prunes_expired_live_only(tmp_path):
    prepare(tmp_path)
    weather.collect(tmp_path, now=NOW, fetch=lambda url: json.dumps(payload()).encode())
    path = tmp_path / 'public/runtime/inpe.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({'detections': [dict(DETECTION, id='live-b')]}), encoding='utf8')
    second = weather.collect(tmp_path, now=NOW + timedelta(minutes=2), fetch=lambda url: json.dumps(payload()).encode())
    assert [r['detection_id'] for r in second['records']] == ['live-b', 'point-a']
    historical = json.loads((tmp_path / 'public/weather/detections.json').read_text(encoding='utf8'))
    runtime = json.loads((tmp_path / 'public/runtime/detection-weather.json').read_text(encoding='utf8'))
    assert [r['detection_id'] for r in historical['records']] == ['point-a']
    assert [r['detection_id'] for r in runtime['records']] == ['live-b']
    path.write_text('{"detections": []}', encoding='utf8')
    third = weather.collect(tmp_path, now=NOW + timedelta(minutes=4), fetch=lambda url: json.dumps(payload()).encode())
    assert [r['detection_id'] for r in third['records']] == ['point-a']
    assert len(list((tmp_path / 'research/data/detection-weather/raw').glob('*.json'))) == 1


def test_partial_response_is_retried_after_cooldown_and_raw_versions_survive(tmp_path):
    prepare(tmp_path)
    partial = payload()
    partial['hourly']['temperature_2m'][0] = None
    first_raw = json.dumps(partial).encode()
    first = weather.collect(tmp_path, now=NOW, fetch=lambda url: first_raw)
    assert first['records'][0]['status'] == 'partial'
    second = weather.collect(
        tmp_path,
        now=NOW + timedelta(minutes=2),
        fetch=lambda url: pytest.fail('Partial data needs the same retry cooldown'),
    )
    assert second['records'] == first['records']
    third = weather.collect(tmp_path, now=NOW + timedelta(hours=7), fetch=lambda url: json.dumps(payload()).encode())
    assert third['records'][0]['status'] == 'available'
    assert third['records'][0]['sha256'] != first['records'][0]['sha256']
    directory = tmp_path / 'research/data/detection-weather'
    assert (directory / 'raw' / (first['records'][0]['sha256'] + '.json')).read_bytes() == first_raw
    assert len(list((directory / 'responses').rglob('*.json'))) == 2


def test_repeated_partial_bytes_keep_first_metadata_and_latest_attempt_cooldown(tmp_path):
    prepare(tmp_path)
    partial = payload()
    partial['hourly']['temperature_2m'][0] = None
    raw = json.dumps(partial).encode()
    first = weather.collect(tmp_path, now=NOW, fetch=lambda url: raw)
    second = weather.collect(tmp_path, now=NOW + timedelta(hours=7), fetch=lambda url: raw)
    assert second['records'][0]['retrieved_at'] == first['records'][0]['retrieved_at']
    third = weather.collect(
        tmp_path,
        now=NOW + timedelta(hours=7, minutes=2),
        fetch=lambda url: pytest.fail('The latest attempt must control cooldown'),
    )
    assert third['records'] == second['records']


def test_first_retrieval_clock_is_after_response_completes(tmp_path):
    result, metadata = weather.acquire(
        tmp_path,
        weather.source_url(DETECTION, NOW),
        DETECTION,
        NOW,
        lambda url: json.dumps(payload()).encode(),
        clock=lambda: NOW + timedelta(seconds=8),
    )
    assert metadata['retrieved_at'] == '2026-12-02T02:00:08Z'
    assert result['status'] == 'available'


def test_invalid_received_payload_keeps_hash_and_attempt_evidence(tmp_path):
    prepare(tmp_path)
    raw = b'{"unexpected": "payload"}'
    snapshot = weather.collect(tmp_path, now=NOW, fetch=lambda url: raw)
    assert snapshot['records'][0]['sha256'] == hashlib.sha256(raw).hexdigest()
    assert snapshot['records'][0]['status'] == 'unavailable'
    audit = tmp_path / 'research/data/detection-weather/attempts.jsonl'
    assert json.loads(audit.read_text())['status'] == 'unavailable'


def test_invalid_payload_carries_complete_retrieval_time_and_hash(tmp_path):
    raw = b'{"unexpected":"invalid"}'
    with pytest.raises(ValueError) as error:
        weather.acquire(
            tmp_path,
            weather.source_url(DETECTION, NOW),
            DETECTION,
            NOW,
            lambda url: raw,
            clock=lambda: NOW + timedelta(seconds=10),
        )
    assert error.value.weather_sha256 == hashlib.sha256(raw).hexdigest()
    assert error.value.weather_retrieved_at == '2026-12-02T02:00:10Z'


@pytest.mark.parametrize(
    'url',
    [
        'http://api.open-meteo.com/v1/forecast',
        'https://evil.example/v1/forecast',
        'https://user@api.open-meteo.com/v1/forecast',
        'https://api.open-meteo.com:444/v1/forecast',
        'https://api.open-meteo.com/other',
    ],
)
def test_transport_refuses_unapproved_urls_before_network(url):
    with pytest.raises(ValueError):
        weather.get_url(url)


def test_versioned_historical_snapshot_is_not_rewritten_when_records_are_unchanged(tmp_path):
    prepare(tmp_path)
    weather.collect(tmp_path, now=NOW, fetch=lambda url: json.dumps(payload()).encode())
    historical = tmp_path / 'public/weather/detections.json'
    before = historical.read_bytes()
    weather.collect(
        tmp_path, now=NOW + timedelta(minutes=2), fetch=lambda url: pytest.fail('available records are cached')
    )
    assert historical.read_bytes() == before
    runtime = json.loads((tmp_path / 'public/runtime/detection-weather.json').read_text(encoding='utf8'))
    assert runtime['records'] == []
    assert runtime['generated_at'] == '2026-12-02T02:02:00Z'


def test_live_records_left_in_an_old_combined_snapshot_move_to_runtime(tmp_path):
    prepare(tmp_path)
    first = weather.collect(tmp_path, now=NOW, fetch=lambda url: json.dumps(payload()).encode())
    old_live = dict(first['records'][0], detection_id='live-b')
    historical = tmp_path / 'public/weather/detections.json'
    combined = json.loads(historical.read_text(encoding='utf8'))
    combined['records'].append(old_live)
    historical.write_text(json.dumps(combined), encoding='utf8')
    live = tmp_path / 'public/runtime/inpe.json'
    live.parent.mkdir(parents=True, exist_ok=True)
    live.write_text(json.dumps({'detections': [dict(DETECTION, id='live-b')]}), encoding='utf8')
    weather.collect(
        tmp_path,
        now=NOW + timedelta(minutes=2),
        fetch=lambda url: pytest.fail('the migrated live record is reused, not refetched'),
    )
    assert [r['detection_id'] for r in json.loads(historical.read_text(encoding='utf8'))['records']] == ['point-a']
    runtime = json.loads((tmp_path / 'public/runtime/detection-weather.json').read_text(encoding='utf8'))
    assert [r['detection_id'] for r in runtime['records']] == ['live-b']
