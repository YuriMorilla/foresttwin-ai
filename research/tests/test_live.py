import hashlib
import sqlite3
from datetime import UTC, datetime

import geopandas as gpd
import pytest
from shapely.geometry import box

from foresttwin_study.live import ingest, initialize, parse, slots, snapshot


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
