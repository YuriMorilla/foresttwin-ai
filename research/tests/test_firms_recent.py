"""VIIRS (NASA FIRMS) map layer, ADR 0015: a separate source, never a model input."""

import json
from datetime import UTC, datetime

import pytest

from foresttwin_study import firms_recent
from foresttwin_study.cells.firms import FirmsUnavailable

HEADER = (
    'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,'
    'bright_ti5,frp,daynight\n'
)
NOW = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
REGION = {'5008305'}


def csv(*rows: str) -> bytes:
    return (HEADER + ''.join(rows)).encode()


def fake_assign(points):
    """Points west of -53 fall outside the region in these tests."""
    return ['5008305' if lon > -53 else '5002704' for _, lon in points]


def test_document_keeps_region_points_per_source_with_provenance():
    payloads = {
        'VIIRS_SNPP_NRT': csv(
            '-20.5,-52.1,330.1,0.4,0.37,2026-12-14,0412,N,VIIRS,n,2.0NRT,290.0,3.2,N\n',
            '-20.6,-54.1,330.1,0.4,0.37,2026-12-14,0412,N,VIIRS,n,2.0NRT,290.0,3.2,N\n',
        ),
        'VIIRS_NOAA20_NRT': csv('-20.7,-51.9,340.0,0.4,0.37,2026-12-13,1630,N20,VIIRS,h,2.0NRT,295.0,8.0,D\n'),
    }
    doc = firms_recent.firms_document(
        payloads, {}, assign=fake_assign, region_ids=REGION, bbox=(-54.5, -21.5, -51.0, -18.5), now=NOW
    )
    assert doc['schema_version'] == 'foresttwin.firms-viirs.v1'
    assert doc['model_input'] is False
    assert doc['window'] == {'days': 5, 'from': '2026-12-11', 'through': '2026-12-15'}
    assert [s['id'] for s in doc['sources']] == ['firms-viirs-snpp-375m', 'firms-viirs-noaa20-375m']
    assert all(s['status'] == 'ok' and len(s['sha256']) == 64 for s in doc['sources'])
    assert all('<MAP_KEY>' in s['url'] for s in doc['sources'])
    points = doc['detections']
    assert [p['source_id'] for p in points] == ['firms-viirs-noaa20-375m', 'firms-viirs-snpp-375m']
    first = points[0]
    assert first['kind'] == 'orbital_unconfirmed'
    assert first['observed_at'] == '2026-12-13T16:30:00Z'
    assert first['available_at'] == '2026-12-15T12:00:00Z'
    assert first['municipality_code'] == '5008305'
    assert first['confidence'] == 'h'
    assert len({p['id'] for p in points}) == 2
    assert firms_recent.digest_ok(doc)


def test_missing_key_or_failure_marks_the_source_without_inventing_points():
    doc = firms_recent.firms_document(
        {'VIIRS_NOAA20_NRT': csv()},
        {'VIIRS_SNPP_NRT': 'FIRMS request failed (HTTPStatusError)'},
        assign=fake_assign,
        region_ids=REGION,
        bbox=(-54.5, -21.5, -51.0, -18.5),
        now=NOW,
    )
    by_id = {s['id']: s for s in doc['sources']}
    assert by_id['firms-viirs-snpp-375m']['status'] == 'unavailable'
    assert by_id['firms-viirs-snpp-375m']['sha256'] is None
    assert by_id['firms-viirs-noaa20-375m']['status'] == 'ok'
    assert doc['detections'] == []


def test_collect_never_writes_the_key(monkeypatch, tmp_path):
    monkeypatch.setenv('FIRMS_MAP_KEY', 'secret-key-123')

    def fetch(url, **kwargs):
        raise OSError(f'boom {url}')

    doc = firms_recent.collect(fetch=fetch, assign=fake_assign, region_ids=REGION, bbox=(-54, -21, -51, -18), now=NOW)
    text = json.dumps(doc)
    assert 'secret-key-123' not in text
    assert all(s['status'] == 'unavailable' for s in doc['sources'])

    monkeypatch.delenv('FIRMS_MAP_KEY')
    doc = firms_recent.collect(fetch=fetch, assign=fake_assign, region_ids=REGION, bbox=(-54, -21, -51, -18), now=NOW)
    assert 'FIRMS_MAP_KEY' in doc['sources'][0]['reason']


def test_window_is_the_api_maximum():
    assert firms_recent.DAYS == 5
    with pytest.raises(ValueError):
        firms_recent.window_start(NOW, days=6)


def test_unavailable_error_type_is_the_firms_one():
    assert issubclass(FirmsUnavailable, RuntimeError)
