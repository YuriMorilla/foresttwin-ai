import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest
from shapely.geometry import Point, box

from foresttwin_study import urban

ROOT = Path(__file__).resolve().parents[2]


def test_urban_share_measures_each_cell_box():
    grid = pd.DataFrame({'x': [500.0, 1500.0, 2500.0], 'y': [500.0, 500.0, 500.0]})
    town = box(1000, 0, 1500, 1000)  # half of the second cell
    share = urban.urban_share(grid, town, size_m=1000)
    assert share == pytest.approx([0.0, 0.5, 0.0])


def test_urban_share_without_urban_area_is_zero_not_missing():
    grid = pd.DataFrame({'x': [500.0], 'y': [500.0]})
    assert urban.urban_share(grid, None, size_m=1000).tolist() == [0.0]


def test_exclude_urban_drops_cells_above_threshold_and_reports_them():
    grid = pd.DataFrame({'cell_id': ['a', 'b', 'c'], 'x': [0.0, 1.0, 2.0], 'y': [0.0, 0.0, 0.0]})
    kept, dropped = urban.exclude_urban(grid, np.array([0.0, 0.05, 0.051]), max_share=0.05)
    assert kept['cell_id'].tolist() == ['a', 'b']
    assert dropped == [{'cell_id': 'c', 'urban_share': 0.051}]
    assert kept.index.tolist() == [0, 1]


def test_merge_keeps_only_polygons_and_unions_sources():
    ibge = [box(0, 0, 10, 10)]
    osm = [box(5, 0, 15, 10), Point(100, 100)]
    merged = urban.merge_urban(ibge, osm)
    assert merged.area == pytest.approx(150)


def _published():
    path = ROOT / 'public/study/urban.json'
    if not path.exists():
        pytest.skip('urban layer not published')
    return json.loads(path.read_text(encoding='utf8'))


def test_published_urban_layer_hash_and_sources():
    doc = _published()
    assert urban.digest_ok(doc)
    assert doc['geometry_url'] == '/study/urban.geojson'
    urban.load_geometry(ROOT, doc)
    assert {s['id'] for s in doc['sources']} == {'ibge-areas-urbanizadas-2019', 'osm-landuse-residential'}
    assert all(len(s['sha256']) == 64 for s in doc['sources'])
    assert doc['model_input'] is False
    assert {s['name'] for s in doc['seats']} >= {'Três Lagoas', 'Água Clara', 'Brasilândia', 'Selvíria', 'Inocência'}


def test_tres_lagoas_centre_is_urban_and_has_no_cell():
    doc = _published()
    area = urban.load_geometry(ROOT, doc)
    centre = next(s for s in doc['seats'] if s['name'] == 'Três Lagoas')
    assert area.contains(Point(centre['longitude'], centre['latitude']))
    grid = json.loads((ROOT / 'public/cells/grid.json').read_text(encoding='utf8'))
    half = grid['cell_size_m'] / 2
    to_utm = urban.TO_UTM.transform
    cx, cy = to_utm(centre['longitude'], centre['latitude'])
    xs, ys = to_utm(np.array(grid['lon']), np.array(grid['lat']))
    inside = (np.abs(xs - cx) <= half) & (np.abs(ys - cy) <= half)
    assert not inside.any()


def test_no_published_cell_is_more_than_five_percent_urban():
    doc = _published()
    grid = json.loads((ROOT / 'public/cells/grid.json').read_text(encoding='utf8'))
    xs, ys = urban.TO_UTM.transform(np.array(grid['lon']), np.array(grid['lat']))
    # The grid publishes rounded WGS84 centres; snap back to the UTM lattice.
    size = grid['cell_size_m']
    frame = pd.DataFrame({'x': (np.floor(xs / size) + 0.5) * size, 'y': (np.floor(ys / size) + 0.5) * size})
    share = urban.urban_share(frame, urban.to_utm(urban.load_geometry(ROOT, doc)), size_m=size)
    assert share.max() <= urban.MAX_URBAN_SHARE + 1e-6
