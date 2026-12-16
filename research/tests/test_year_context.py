"""Weather and silviculture context for the detections of 2021-2024 and 2026 (ADR0017)."""

import hashlib
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from shapely.geometry import Point, box

from foresttwin_study import year_context as context

NOW = datetime(2026, 12, 16, 12, tzinfo=UTC)
OLD = {'id': 'a-2024', 'latitude': -20.75, 'longitude': -51.7, 'observed_at': '2024-08-10T03:59:00Z'}
RECENT = {'id': 'b-2026', 'latitude': -20.4, 'longitude': -52.1, 'observed_at': '2026-12-14T17:05:00Z'}


def payload(detection, *, precipitation=None, drop_last=False):
    hour = datetime.fromisoformat(detection['observed_at'].replace('Z', '+00:00')).replace(minute=0, second=0)
    count = 24 if drop_last else 25
    times = [(hour - timedelta(hours=24 - i)).strftime('%Y-%m-%dT%H:%M') for i in range(count)]
    # Hours after the passage hour come back from the API too and must never enter the series.
    times += [(hour + timedelta(hours=i)).strftime('%Y-%m-%dT%H:%M') for i in range(1, 4)]
    n = len(times)
    return {
        'latitude': detection['latitude'] - 0.05,
        'longitude': detection['longitude'] + 0.05,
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
            'temperature_2m': [31.0] * n,
            'relative_humidity_2m': [28.0] * n,
            'wind_speed_10m': [14.0] * n,
            'wind_direction_10m': [80.0] * n,
            'precipitation': precipitation if precipitation is not None else [0.2] * n,
        },
    }


def test_mask_is_the_year_before():
    assert context.mask_year(2021) == 2020
    assert context.mask_year(2026) == 2025


def test_closed_periods_use_era5_and_the_last_days_use_gfs():
    old = urlsplit(context.weather_url(OLD, NOW))
    assert old.hostname == 'archive-api.open-meteo.com' and old.path == '/v1/archive'
    assert parse_qs(old.query)['models'] == ['era5']
    recent = urlsplit(context.weather_url(RECENT, NOW))
    assert recent.hostname == 'api.open-meteo.com' and recent.path == '/v1/forecast'
    assert parse_qs(recent.query)['models'] == ['gfs_global']
    assert context.weather_model(context.weather_url(OLD, NOW)) == 'era5'
    assert context.weather_model(context.weather_url(RECENT, NOW)) == 'gfs_global'


def test_window_is_cut_at_the_utc_passage_hour():
    query = parse_qs(urlsplit(context.weather_url(OLD, NOW)).query)
    assert query['start_date'] == ['2024-08-09'] and query['end_date'] == ['2024-08-10']
    assert query['timezone'] == ['UTC']
    record = context.weather_record(
        Path('unused'), OLD, NOW, fetch=lambda url: json.dumps(payload(OLD)).encode(), cache=False
    )
    times = [sample['at'] for sample in record['series']]
    assert times[0] == '2024-08-09T03:00:00Z' and times[-1] == '2024-08-10T03:00:00Z'
    assert len(times) == 25 and record['status'] == 'available' and record['model'] == 'era5'


def test_missing_values_stay_null_never_zero():
    rain = [None] * 28
    record = context.weather_record(
        Path('unused'), OLD, NOW, fetch=lambda url: json.dumps(payload(OLD, precipitation=rain)).encode(), cache=False
    )
    assert record['status'] == 'partial'
    assert all(sample['precipitation_mm'] is None for sample in record['series'])
    short = context.weather_record(
        Path('unused'), OLD, NOW, fetch=lambda url: json.dumps(payload(OLD, drop_last=True)).encode(), cache=False
    )
    assert short['status'] == 'partial' and short['series'][-1]['temperature_c'] is None


def test_failed_request_is_unavailable_with_reason_and_no_values():
    def down(url):
        raise OSError('HTTP 503')

    record = context.weather_record(Path('unused'), OLD, NOW, fetch=down, cache=False)
    assert record['status'] == 'unavailable' and 'HTTP 503' in record['error']
    assert record['series'] == [] and record['sha256'] is None and record['grid_latitude'] is None


def test_silviculture_distance_or_reason():
    mask = context.Mask(
        year=2023,
        geometry_utm=box(0, 0, 100, 100),
        extent_utm=box(-10_000, -10_000, 10_000, 10_000),
        meta={'status': 'available'},
        to_utm=lambda lon, lat: (lon, lat),
    )
    inside = context.silviculture_record(mask, {'longitude': 50, 'latitude': 50})
    assert inside == {'distance_m': 0.0, 'inside_sampled_mask': True, 'reason': None}
    near = context.silviculture_record(mask, {'longitude': 300, 'latitude': 50})
    assert near['distance_m'] == 200.0 and near['inside_sampled_mask'] is False
    edge = context.silviculture_record(mask, {'longitude': 9_990, 'latitude': 50})
    assert edge['distance_m'] is None and 'borda' in edge['reason']
    missing = context.silviculture_record(None, {'longitude': 50, 'latitude': 50})
    assert missing['distance_m'] is None and missing['inside_sampled_mask'] is None and missing['reason']


def slice_doc(year, detections):
    doc = {'schema_version': 'foresttwin.study-year.v1', 'year': year, 'detections': detections}
    doc['sha256'] = hashlib.sha256(json.dumps(doc, sort_keys=True).encode()).hexdigest()
    return doc


def test_build_publishes_file_and_manifest_hash(tmp_path):
    years = tmp_path / 'public/study/years'
    years.mkdir(parents=True)
    detection = {**OLD, 'municipality_code': '5008305'}
    (years / 'ms-2024.json').write_text(json.dumps(slice_doc(2024, [detection])), encoding='utf8')
    mask = context.Mask(
        year=2023,
        geometry_utm=Point(0, 0).buffer(1),
        extent_utm=box(-1e7, -1e7, 1e7, 1e7),
        meta={'status': 'available', 'year': 2023},
        to_utm=lambda lon, lat: (0, 0),
    )
    doc = context.build_year(
        tmp_path,
        2024,
        now=NOW,
        fetch=lambda url: json.dumps(payload(OLD)).encode(),
        load_mask=lambda root, year: mask,
    )
    published = years / 'weather-2024.json'
    manifest = json.loads((years / 'weather-manifest.json').read_text(encoding='utf8'))
    entry = manifest['years']['2024']
    assert entry['url'] == '/study/years/weather-2024.json'
    assert entry['sha256'] == hashlib.sha256(published.read_bytes()).hexdigest()
    assert doc['slice_sha256'] == entry['slice_sha256'] == slice_doc(2024, [detection])['sha256']
    assert doc['comparable_across_years'] is False and doc['model_input'] is False
    assert doc['silviculture']['mask_year'] == 2023
    assert [r['detection_id'] for r in doc['records']] == ['a-2024']
    assert context.digest_ok(doc)


def test_current_year_goes_to_runtime(tmp_path):
    runtime = tmp_path / 'public/runtime'
    runtime.mkdir(parents=True)
    (runtime / 'inpe-2026.json').write_text(json.dumps(slice_doc(2026, [RECENT])), encoding='utf8')
    context.build_year(
        tmp_path,
        2026,
        now=NOW,
        fetch=lambda url: json.dumps(payload(RECENT)).encode(),
        load_mask=lambda root, year: None,
    )
    manifest = json.loads((runtime / 'weather-manifest.json').read_text(encoding='utf8'))
    assert manifest['years']['2026']['url'] == '/runtime/weather-2026.json'
    doc = json.loads((runtime / 'weather-2026.json').read_text(encoding='utf8'))
    assert doc['records'][0]['weather']['model'] == 'gfs_global'
    assert doc['silviculture']['status'] == 'unavailable'
    assert doc['records'][0]['silviculture']['distance_m'] is None
    assert not (tmp_path / 'public/study/years/weather-manifest.json').exists()


ROOT = Path(__file__).resolve().parents[2]


@pytest.mark.parametrize('year', context.CLOSED_YEARS)
def test_published_closed_years_match_their_slices(year):
    years = ROOT / 'public/study/years'
    manifest = json.loads((years / 'weather-manifest.json').read_text(encoding='utf8'))
    entry = manifest['years'][str(year)]
    raw = (ROOT / 'public' / entry['url'].lstrip('/')).read_bytes()
    assert hashlib.sha256(raw).hexdigest() == entry['sha256']
    doc = json.loads(raw)
    assert context.digest_ok(doc)
    slice_ = json.loads((years / f'ms-{year}.json').read_text(encoding='utf8'))
    assert doc['slice_sha256'] == slice_['sha256']
    assert sorted(r['detection_id'] for r in doc['records']) == sorted(d['id'] for d in slice_['detections'])
    assert doc['silviculture']['mask_year'] == year - 1
    for record in doc['records']:
        weather = record['weather']
        assert weather['model'] == 'era5'
        if weather['status'] == 'unavailable':
            assert weather['series'] == [] and weather['error']
