"""Regression checks for class masks and geographic tile coordinates."""
import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

pytest.importorskip('rasterio')
pytest.importorskip('PIL')
from rasterio.transform import from_origin
from foresttwin_study.silviculture import mask_geometries, tile_position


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
    assert hashlib.sha256((root / 'public/silviculture/mask.geojson').read_bytes()).hexdigest() == manifest['geometry_sha256']
    assert hashlib.sha256((root / 'public/silviculture/source-configuration.json').read_bytes()).hexdigest() == manifest['configuration_sha256']
    assert hashlib.sha256((root / 'public/study/ms-2025.json').read_bytes()).hexdigest() == manifest['snapshot_sha256']
    config = json.loads((root / 'public/silviculture/source-configuration.json').read_bytes())
    assert config['subtheme']['asset']['assetId'] == manifest['asset']
    original = json.loads((root / 'public/study/ms-2025.json').read_text(encoding='utf8'))
    assert {d['id'] for d in manifest['detections']} == {d['id'] for d in original['detections']}
    assert all(d['distance_m'] is None or d['distance_m'] >= 0 for d in manifest['detections'])
