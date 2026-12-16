"""ERA5-Land daily rain from the Open-Meteo archive, by coarse node."""

import json
import math

import numpy as np
import pandas as pd
import pytest

from foresttwin_study.cells.rain import archive_url, fetch_rain, normalize, rain_nodes


def test_nodes_round_cell_centres_to_the_spacing():
    grid = pd.DataFrame({'lat': [-20.74, -20.76, -21.3], 'lon': [-51.69, -51.71, -52.2]})
    nodes, assignment = rain_nodes(grid, 0.5)
    assert sorted(nodes.node_id.tolist()) == ['-20.50,-51.50', '-21.00,-51.50', '-21.50,-52.00']
    assert [nodes.node_id[i] for i in assignment] == ['-20.50,-51.50', '-21.00,-51.50', '-21.50,-52.00']


def test_archive_url_requests_era5_daily_rain_in_local_time():
    url = archive_url([(-20.5, -51.5), (-21.0, -52.0)], '2025-01-01', '2025-01-31')
    assert url.startswith('https://archive-api.open-meteo.com/v1/archive?')
    assert 'models=era5&' in url and 'daily=precipitation_sum' in url
    assert 'latitude=-20.5%2C-21.0' in url and 'timezone=America%2FCampo_Grande' in url


def payload(days, values):
    return {'daily': {'time': days, 'precipitation_sum': values}, 'daily_units': {'precipitation_sum': 'mm'}}


def test_normalize_keeps_missing_as_nan_never_zero():
    frame = normalize([payload(['2025-01-01', '2025-01-02'], [1.5, None])], ['n1'])
    assert frame.loc[pd.Timestamp('2025-01-01'), 'n1'] == 1.5
    assert math.isnan(frame.loc[pd.Timestamp('2025-01-02'), 'n1'])


def test_normalize_rejects_impossible_values_and_wrong_units():
    with pytest.raises(ValueError, match='range'):
        normalize([payload(['2025-01-01'], [-1.0])], ['n1'])
    bad = payload(['2025-01-01'], [1.0])
    bad['daily_units']['precipitation_sum'] = 'inch'
    with pytest.raises(ValueError, match='unit'):
        normalize([bad], ['n1'])


def test_fetch_rain_batches_nodes_and_caches(tmp_path):
    nodes = pd.DataFrame({'node_id': ['a', 'b', 'c'], 'lat': [-20.0, -20.5, -21.0], 'lon': [-52.0, -52.0, -52.0]})
    calls = []

    def fetch(url, **kwargs):
        calls.append(url)
        assert kwargs['allowed_hosts'] == frozenset({'archive-api.open-meteo.com'})
        n = url.split('latitude=')[1].split('&')[0].count('%2C') + 1
        body = [payload(['2025-01-01'], [2.0])] * n
        return json.dumps(body if n > 1 else body[0]).encode()

    frame, sources = fetch_rain(tmp_path, nodes, '2025-01-01', '2025-01-01', batch=2, fetch=fetch)
    assert len(calls) == 2
    assert frame.columns.tolist() == ['a', 'b', 'c'] and np.all(frame.to_numpy() == 2.0)
    assert len(sources) == 2 and all(len(s['sha256']) == 64 for s in sources)
    again, _ = fetch_rain(tmp_path, nodes, '2025-01-01', '2025-01-01', batch=2, fetch=lambda *a, **k: 1 / 0)
    assert again.equals(frame)


def test_a_node_that_comes_back_empty_is_an_error_not_a_dry_spell():
    days = [f'2025-01-{d:02d}' for d in range(1, 32)]
    with pytest.raises(ValueError, match='mostly empty'):
        normalize([payload(days, [None] * 31)], ['n1'])
