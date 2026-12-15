"""OpenStreetMap distances and the optional NASA FIRMS VIIRS source."""

import json

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.cells.firms import FIRMS_HOST, FirmsUnavailable, fetch_firms, firms_url, parse_firms
from foresttwin_study.cells.osm import OVERPASS_HOST, distances_km, overpass_url, parse_overpass


def test_overpass_url_queries_main_roads_and_urban_areas_in_the_bbox():
    roads = overpass_url('roads', (-21.0, -53.0, -20.0, -52.0))
    assert roads.startswith(f'https://{OVERPASS_HOST}/api/interpreter?data=')
    assert 'motorway' in roads and 'tertiary' in roads and 'out+geom' in roads.replace('%20', '+')
    urban = overpass_url('urban', (-21.0, -53.0, -20.0, -52.0))
    assert 'residential' in urban and 'village' in urban


def test_distances_from_cell_centres_to_parsed_features():
    lonlat = lambda x: (x, -20.0)  # noqa: E731
    body = {
        'elements': [
            {'type': 'way', 'geometry': [{'lon': -52.0, 'lat': -20.0}, {'lon': -52.0, 'lat': -20.1}]},
            {'type': 'node', 'lon': -51.5, 'lat': -20.0},
        ]
    }
    geometries = parse_overpass(json.dumps(body).encode())
    assert len(geometries) == 2
    cells = pd.DataFrame({'lon': [-52.0, -51.9], 'lat': [-20.05, -20.05]})
    km = distances_km(cells, geometries)
    assert km[0] == pytest.approx(0.0, abs=0.01)
    assert km[1] == pytest.approx(10.45, abs=0.2)
    assert lonlat(1)


def test_distances_are_nan_without_features():
    cells = pd.DataFrame({'lon': [-52.0], 'lat': [-20.0]})
    assert np.isnan(distances_km(cells, [])[0])


def test_firms_needs_a_key_and_never_puts_it_in_errors(monkeypatch):
    monkeypatch.delenv('FIRMS_MAP_KEY', raising=False)
    with pytest.raises(FirmsUnavailable, match='FIRMS_MAP_KEY'):
        fetch_firms((-53, -21, -52, -20), '2025-08-01', days=1)

    def fetch(url, **kwargs):
        assert kwargs['allowed_hosts'] == frozenset({FIRMS_HOST})
        raise OSError(f'boom {url}')

    monkeypatch.setenv('FIRMS_MAP_KEY', 'secret-key-123')
    with pytest.raises(FirmsUnavailable) as error:
        fetch_firms((-53, -21, -52, -20), '2025-08-01', days=1, fetch=fetch)
    assert 'secret-key-123' not in str(error.value)


def test_firms_url_uses_the_area_api_for_viirs():
    url = firms_url('k', 'VIIRS_SNPP_NRT', (-53, -21, -52, -20), 2, '2025-08-01')
    assert url == f'https://{FIRMS_HOST}/api/area/csv/k/VIIRS_SNPP_NRT/-53,-21,-52,-20/2/2025-08-01'


def test_parse_firms_keeps_a_separate_source_and_unconfirmed_kind():
    csv = (
        'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,'
        'bright_ti5,frp,daynight\n'
        '-20.5,-52.1,330.1,0.4,0.37,2025-08-01,0412,N,VIIRS,n,2.0NRT,290.0,3.2,N\n'
    ).encode()
    rows = parse_firms(csv, 'VIIRS_SNPP_NRT')
    assert rows == [
        {
            'source_id': 'firms-viirs-snpp-375m',
            'kind': 'orbital_unconfirmed',
            'observed_at': '2025-08-01T04:12:00Z',
            'latitude': -20.5,
            'longitude': -52.1,
            'confidence': 'n',
            'frp_mw': 3.2,
        }
    ]


def test_firms_rejects_more_than_five_days_before_calling(monkeypatch):
    # The area API answers "Invalid day range. Expects [1..5]." for 6 or more days.
    monkeypatch.setenv('FIRMS_MAP_KEY', 'k')

    def fetch(url, **kwargs):
        raise AssertionError('must not call FIRMS with an invalid range')

    with pytest.raises(ValueError, match='1 to 5'):
        fetch_firms((-53, -21, -52, -20), '2025-08-01', days=6, fetch=fetch)
