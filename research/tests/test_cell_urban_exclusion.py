import hashlib
import json

import pandas as pd
import pytest
from shapely.geometry import box, mapping

from foresttwin_study import urban
from foresttwin_study.cells import collect


def _urban_doc(root, geometry_utm):
    doc = {
        'schema_version': urban.SCHEMA,
        'model_input': False,
        'sources': [],
        'seats': [],
    }
    content = json.dumps({'type': 'Feature', 'geometry': mapping(urban.to_wgs(geometry_utm))}).encode()
    doc['geometry_sha256'] = hashlib.sha256(content).hexdigest()
    doc['sha256'] = urban.digest(doc)
    path = root / 'public/study/urban.json'
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(doc), encoding='utf8')
    (root / 'public/study/urban.geojson').write_bytes(content)
    return doc


def _workdir(root):
    work = collect.workdir(root, 1000)
    grid = pd.DataFrame(
        {
            'cell_id': ['a', 'b', 'c'],
            'x': [400500.0, 401500.0, 402500.0],
            'y': [7700500.0, 7700500.0, 7700500.0],
            'rain_node': [0, 0, 1],
        }
    )
    grid.to_csv(work / 'grid.csv', index=False)
    pd.DataFrame(
        {
            'cell_index': [0, 1, 2, 2],
            'acquired_at': ['t1', 't1', 't1', 't2'],
            'ndvi': [0.1, 0.2, 0.3, 0.4],
            'ndmi': [0.0] * 4,
        }
    ).to_csv(work / 'vegetation.csv', index=False)
    pd.DataFrame({'cell_index': [1, 2], 'year': [2021, 2021], 'month': [8, 9], 'burned_share': [0.5, 0.25]}).to_csv(
        work / 'burned.csv', index=False
    )
    (work / 'sources.json').write_text(json.dumps({'grid': {'cells': 3}}), encoding='utf8')
    return work


def test_exclusion_drops_urban_cells_and_remaps_indices(tmp_path):
    doc = _urban_doc(tmp_path, box(401000, 7700000, 402000, 7701000))  # all of cell b
    work = _workdir(tmp_path)
    report = collect.exclude_urban_cells(tmp_path, 1000)
    grid = pd.read_csv(work / 'grid.csv')
    assert grid['cell_id'].tolist() == ['a', 'c']
    veg = pd.read_csv(work / 'vegetation.csv')
    assert veg['cell_index'].tolist() == [0, 1, 1] and veg['ndvi'].tolist() == [0.1, 0.3, 0.4]
    burned = pd.read_csv(work / 'burned.csv')
    assert burned['cell_index'].tolist() == [1] and burned['burned_share'].tolist() == [0.25]
    sources = json.loads((work / 'sources.json').read_text(encoding='utf8'))
    assert sources['grid']['cells'] == 2
    assert sources['grid']['urban_sha256'] == doc['sha256']
    assert sources['grid']['urban_excluded'] == [{'cell_id': 'b', 'urban_share': 1.0}]
    assert report['dropped'] == 1
    backup = tmp_path / report['previous']
    assert pd.read_csv(backup / 'grid.csv')['cell_id'].tolist() == ['a', 'b', 'c']


def test_exclusion_is_idempotent(tmp_path):
    _urban_doc(tmp_path, box(401000, 7700000, 402000, 7701000))
    work = _workdir(tmp_path)
    collect.exclude_urban_cells(tmp_path, 1000)
    before = (work / 'grid.csv').read_bytes()
    assert collect.exclude_urban_cells(tmp_path, 1000)['dropped'] == 0
    assert (work / 'grid.csv').read_bytes() == before


def test_exclusion_refuses_a_tampered_urban_layer(tmp_path):
    doc = _urban_doc(tmp_path, box(401000, 7700000, 402000, 7701000))
    doc['seats'] = [{'name': 'x'}]
    (tmp_path / 'public/study/urban.json').write_text(json.dumps(doc), encoding='utf8')
    _workdir(tmp_path)
    with pytest.raises(ValueError, match='urban'):
        collect.exclude_urban_cells(tmp_path, 1000)


def test_exclusion_refuses_a_swapped_geometry(tmp_path):
    _urban_doc(tmp_path, box(401000, 7700000, 402000, 7701000))
    (tmp_path / 'public/study/urban.geojson').write_bytes(b'{"type":"Feature","geometry":null}')
    _workdir(tmp_path)
    with pytest.raises(ValueError, match='urban'):
        collect.exclude_urban_cells(tmp_path, 1000)
