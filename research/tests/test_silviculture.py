"""Regression checks for class masks and geographic tile coordinates."""

import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip('rasterio')
pytest.importorskip('PIL')
from rasterio.transform import from_origin

from foresttwin_study.silviculture import (
    DISPLAY_UNIT_DEG,
    decode_topojson,
    display_artifact,
    mask_geometries,
    tile_position,
    to_topojson,
)


def test_mask_geometry_preserves_holes_and_uses_meters():
    mask = np.ones((3, 3), dtype='uint8')
    mask[1, 1] = 0
    geometries = mask_geometries(mask, from_origin(500000, 7800000, 30, 30))
    assert len(geometries) == 1
    assert len(geometries[0].interiors) == 1
    assert geometries[0].area == 8 * 900


def test_empty_mask_yields_no_forest_geometry():
    assert mask_geometries(np.zeros((2, 2), dtype='uint8'), from_origin(0, 60, 30, 30)) == []


def test_tile_position_handles_hemispheres():
    assert tile_position(0, 0, zoom=1) == (1, 1)
    assert tile_position(-52, -20, zoom=11) == (728, 1140)


def test_published_mask_matches_hash_and_original_detection_ids():
    root = Path(__file__).resolve().parents[2]
    manifest_path = root / 'public/silviculture/manifest.json'
    if not manifest_path.exists():
        pytest.skip('MapBiomas artifact has not been built')
    manifest = json.loads(manifest_path.read_text(encoding='utf8'))
    assert manifest['class_code'] == 9
    display = manifest['display_geometry']
    published = (root / 'public' / display['url'].lstrip('/')).read_bytes()
    assert display['format'] == 'topojson'
    assert hashlib.sha256(published).hexdigest() == display['sha256']
    assert display['derived_from_sha256'] == manifest['geometry_sha256']
    assert len(published) < 5_000_000
    assert not (root / 'public/silviculture/mask.geojson').exists()
    assert (
        hashlib.sha256((root / 'public/silviculture/source-configuration.json').read_bytes()).hexdigest()
        == manifest['configuration_sha256']
    )
    assert hashlib.sha256((root / 'public/study/ms-2025.json').read_bytes()).hexdigest() == manifest['snapshot_sha256']
    config = json.loads((root / 'public/silviculture/source-configuration.json').read_bytes())
    assert config['subtheme']['asset']['assetId'] == manifest['asset']
    original = json.loads((root / 'public/study/ms-2025.json').read_text(encoding='utf8'))
    assert {d['id'] for d in manifest['detections']} == {d['id'] for d in original['detections']}
    assert all(d['distance_m'] is None or d['distance_m'] >= 0 for d in manifest['detections'])


SQUARE_WITH_HOLE = {
    'type': 'FeatureCollection',
    'features': [
        {
            'type': 'Feature',
            'properties': {'class': 9, 'year': 2025},
            'geometry': {
                'type': 'MultiPolygon',
                'coordinates': [
                    [
                        [[-52.0, -20.0], [-51.9, -20.0], [-51.9, -19.9], [-52.0, -19.9], [-52.0, -20.0]],
                        [[-51.98, -19.98], [-51.98, -19.92], [-51.92, -19.92], [-51.92, -19.98], [-51.98, -19.98]],
                    ],
                    [[[-51.5, -20.5], [-51.4123456789, -20.5], [-51.4123456789, -20.4000004], [-51.5, -20.5]]],
                ],
            },
        }
    ],
}


def test_topojson_round_trip_keeps_rings_holes_and_bounded_error():
    content = json.dumps(SQUARE_WITH_HOLE).encode()
    topology = json.loads(to_topojson(content))
    assert topology['type'] == 'Topology'
    assert topology['transform']['scale'] == [DISPLAY_UNIT_DEG, DISPLAY_UNIT_DEG]
    decoded = decode_topojson(topology)
    source = SQUARE_WITH_HOLE['features'][0]['geometry']['coordinates']
    assert decoded['type'] == 'MultiPolygon'
    assert [len(polygon) for polygon in decoded['coordinates']] == [2, 1]
    for polygon, original in zip(decoded['coordinates'], source):
        for ring, original_ring in zip(polygon, original):
            assert ring[0] == ring[-1]
            assert len(ring) == len(original_ring)
            for (x, y), (ox, oy) in zip(ring, original_ring):
                assert abs(x - ox) <= DISPLAY_UNIT_DEG / 2 + 1e-12
                assert abs(y - oy) <= DISPLAY_UNIT_DEG / 2 + 1e-12


def test_topojson_is_deterministic_and_delta_encoded_integers():
    content = json.dumps(SQUARE_WITH_HOLE).encode()
    first, second = to_topojson(content), to_topojson(content)
    assert first == second
    arcs = json.loads(first)['arcs']
    assert all(isinstance(value, int) for arc in arcs for point in arc for value in point)


def test_display_artifact_records_provenance_and_error():
    content = json.dumps(SQUARE_WITH_HOLE).encode()
    data, metadata = display_artifact(content)
    assert metadata == {
        'url': '/silviculture/mask.topojson',
        'format': 'topojson',
        'sha256': hashlib.sha256(data).hexdigest(),
        'derived_from_sha256': hashlib.sha256(content).hexdigest(),
        'quantization_deg': DISPLAY_UNIT_DEG,
        'max_error_m_approx': metadata['max_error_m_approx'],
        'purpose': metadata['purpose'],
    }
    assert 0 < metadata['max_error_m_approx'] <= 0.6
    assert 'exibição' in metadata['purpose']


def test_topojson_refuses_non_polygon_geometry():
    bad = {
        'type': 'FeatureCollection',
        'features': [{'type': 'Feature', 'properties': {}, 'geometry': {'type': 'Point', 'coordinates': [0, 0]}}],
    }
    with pytest.raises(ValueError):
        to_topojson(json.dumps(bad).encode())
