import hashlib
import sqlite3
from datetime import UTC, datetime

import geopandas as gpd
import pytest
from shapely.geometry import box

from foresttwin_study.live import backfill_slots, ingest, initialize, parse, recent_snapshot, slots, snapshot


@pytest.fixture
def region():
    return gpd.GeoDataFrame({'CD_MUN': ['5000203'], 'NM_MUN': ['Água Clara']},
                            geometry=[box(-53, -22, -51, -19)], crs=4326)


def test_duplicates_first_retrieval_and_recovery(region):
    db = sqlite3.connect(':memory:')
    initialize(db)
    now = datetime(2026, 11, 29, 13, tzinfo=UTC)
    window = slots(now, 2)
    payload = b'lat,lon,satelite,data\n-20,-52,AQUA,2026-11-29 12:00:00\n'
    first = '2026-11-29T12:55:00Z'
    ingest(db, window[0], payload, first, None, region)
    ingest(db, window[0], payload, '2026-11-29T12:56:00Z', None, region)
    ingest(db, window[1], None, first, 'HTTP 503', region)
    doc = snapshot(db, window, region, now)
    assert len(doc['detections']) == 1
    assert doc['detections'][0]['available_at'] == first
    assert len(doc['gaps']) == 1
    ingest(db, window[1], payload, '2026-11-29T12:57:00Z', None, region)
    assert snapshot(db, window, region, now)['gaps'] == []
    assert db.execute('select count(*) from blob').fetchone()[0] == 1
    with pytest.raises(sqlite3.IntegrityError):
        db.execute('delete from blob')


def test_bad_data_is_preserved_and_reported_as_gap(region):
    db = sqlite3.connect(':memory:')
    initialize(db)
    now = datetime(2026, 11, 29, 13, tzinfo=UTC)
    window = slots(now, 1)
    payload = b'<html>upstream outage</html>'
    ingest(db, window[0], payload, '2026-11-29T12:55:00Z', None, region)
    doc = snapshot(db, window, region, now)
    assert len(doc['gaps']) == 1
    assert doc['detections'] == []
    assert db.execute('select hash from blob').fetchone()[0] == hashlib.sha256(payload).hexdigest()


def test_rejects_future_and_nonfinite_coordinates(region):
    for row in ['nan,-52,AQUA,2026-11-29 12:00:00', '-20,-52,AQUA,2026-12-01 12:00:00']:
        with pytest.raises(ValueError):
            parse(('lat,lon,satelite,data\n' + row).encode(), '2026-11-29T12:55:00Z', region)


def test_recent_snapshot_deduplicates_and_reports_partial_coverage(region):
    db = sqlite3.connect(':memory:')
    initialize(db)
    now = datetime(2026, 12, 4, 12, tzinfo=UTC)
    window = slots(now, 30 * 24 * 6)
    payload = b'lat,lon,satelite,data\n-20,-52,AQUA_M-T,2026-12-01 12:00:00\n'
    first = '2026-12-04T11:45:00Z'
    second = '2026-12-04T11:46:00Z'
    ingest(db, window[0], payload, first, None, region)
    ingest(db, window[1], payload, second, None, region)

    doc = recent_snapshot(db, region, now)

    assert doc['coverage']['expected_batches'] == 30 * 24 * 6
    assert doc['coverage']['covered_batches'] == 2
    assert doc['coverage']['gaps'] == 30 * 24 * 6 - 2
    assert doc['coverage']['start'] == doc['batches'][1]['slot']
    assert doc['coverage']['end'] == doc['batches'][0]['slot']
    assert len(doc['detections']) == 1
    detection = doc['detections'][0]
    assert detection['id'] == hashlib.sha256(
        b'AQUA_M-T|2026-12-01T12:00:00+00:00|-20.0|-52.0'
    ).hexdigest()
    assert detection['satellite'] == 'AQUA_M-T'
    assert detection['observed_at'] == '2026-12-01T12:00:00Z'
    assert detection['available_at'] == first
    assert detection['first_obtained_at'] == first
    assert len(detection['source_refs']) == 2
    assert {source['slot'] for source in detection['source_refs']} == {
        doc['batches'][0]['slot'], doc['batches'][1]['slot']
    }
    assert doc['generated_at'] == '2026-12-04T12:00:00Z'
    assert doc['last_attempt_at'] == second
    assert doc['last_successful_at'] == second


def test_backfill_slots_are_explicit_bounded_and_skip_known_versions(region):
    db = sqlite3.connect(':memory:')
    initialize(db)
    now = datetime(2026, 12, 4, 12, tzinfo=UTC)
    seven_days = slots(now, 7 * 24 * 6)
    payload = b'lat,lon,satelite,data\n-20,-52,AQUA_M-T,2026-12-01 12:00:00\n'
    ingest(db, seven_days[-1], payload, '2026-12-04T11:45:00Z', None, region)

    pending = backfill_slots(db, now, 7)

    assert len(pending) == len(seven_days) - 1
    assert pending[0] == seven_days[0]
    assert pending[-1] == seven_days[-2]
    assert seven_days[-1] not in pending
    with pytest.raises(ValueError, match="limited to 7 or 30"):
        backfill_slots(db, now, 31)
