"""Sentinel-2 L2A NDVI/NDMI per cell from public COGs (Earth Search STAC)."""

import json

import numpy as np
import pandas as pd
import pytest
from rasterio.transform import from_origin

from foresttwin_study.cells.sentinel2 import (
    COG_HOST,
    STAC_HOST,
    cell_indices,
    process_item,
    search,
    search_url,
)

GRID = pd.DataFrame({'col': [0, 1], 'row': [0, 0]})
BANDS = {'scale': 0.0001, 'offset': -0.1}


def test_search_url_filters_collection_cloud_and_fields():
    url = search_url((-53.0, -21.0, -52.0, -20.0), '2025-08-01T00:00:00Z', '2025-08-31T23:59:59Z', 10)
    assert url.startswith(f'https://{STAC_HOST}/v1/search?')
    assert 'collections=sentinel-2-l2a' in url and 'filter=eo%3Acloud_cover%3C10' in url


def test_search_follows_next_pages_on_the_same_host_only(tmp_path):
    pages = {
        1: {'features': [{'id': 'a'}], 'links': [{'rel': 'next', 'href': f'https://{STAC_HOST}/v1/search?next=2'}]},
        2: {'features': [{'id': 'b'}], 'links': []},
    }
    calls = []

    def fetch(url, **kwargs):
        calls.append(url)
        assert kwargs['allowed_hosts'] == frozenset({STAC_HOST})
        return json.dumps(pages[2 if 'next=2' in url else 1]).encode()

    items = search(tmp_path, (-53, -21, -52, -20), '2025-08-01T00:00:00Z', '2025-08-31T23:59:59Z', 10, fetch=fetch)
    assert [i['id'] for i in items] == ['a', 'b'] and len(calls) == 2
    assert [
        i['id']
        for i in search(
            tmp_path,
            (-53, -21, -52, -20),
            '2025-08-01T00:00:00Z',
            '2025-08-31T23:59:59Z',
            10,
            fetch=lambda *a, **k: 1 / 0,
        )
    ] == ['a', 'b']


def reflectance(value):
    """DN for a reflectance under scale 1e-4 and offset -0.1."""
    return int(round((value + 0.1) / 0.0001))


def bands(scl_left=4, scl_right=4):
    shape = (4, 8)  # 250 m pixels: two 1 km cells side by side
    red = np.full(shape, reflectance(0.05), dtype='uint16')
    nir = np.full(shape, reflectance(0.35), dtype='uint16')
    swir = np.full(shape, reflectance(0.15), dtype='uint16')
    scl = np.full(shape, scl_left, dtype='uint8')
    scl[:, 4:] = scl_right
    return red, nir, swir, scl


def test_indices_apply_scale_offset_and_average_valid_pixels():
    red, nir, swir, scl = bands()
    out = cell_indices(
        red,
        nir,
        swir,
        scl,
        from_origin(0, 1000, 250, 250),
        GRID,
        1000,
        {'red': BANDS, 'nir': BANDS, 'swir16': BANDS},
        project=lambda x, y: (x, y),
    )
    assert out.cell_index.tolist() == [0, 1]
    assert out.ndvi.tolist() == pytest.approx([0.75, 0.75], abs=1e-3)
    assert out.ndmi.tolist() == pytest.approx([0.4, 0.4], abs=1e-3)
    assert out.valid_fraction.tolist() == [1.0, 1.0]


def test_clouds_and_nodata_leave_a_cell_without_value():
    red, nir, swir, scl = bands(scl_right=9)  # high-probability cloud on the right cell
    red[0, 0] = 0  # nodata pixel in the left cell: 15 of 16 still valid
    out = cell_indices(
        red,
        nir,
        swir,
        scl,
        from_origin(0, 1000, 250, 250),
        GRID,
        1000,
        {'red': BANDS, 'nir': BANDS, 'swir16': BANDS},
        project=lambda x, y: (x, y),
    )
    assert out.cell_index.tolist() == [0]
    assert out.valid_fraction.tolist() == pytest.approx([15 / 16])


def item(href=f'https://{COG_HOST}/x/B04.tif'):
    asset = {'href': href, 'raster:bands': [BANDS]}
    return {
        'id': 'S2A_22KDE_20250801_0_L2A',
        'properties': {'datetime': '2025-08-01T13:37:00Z', 'proj:epsg': 32722},
        'assets': {'red': asset, 'nir': asset, 'swir16': asset, 'scl': {'href': href}},
    }


def test_process_item_reads_only_the_public_cog_bucket_and_caches(tmp_path):
    red, nir, swir, scl = bands()
    arrays = {'red': red, 'nir': nir, 'swir16': swir, 'scl': scl}
    reads = []

    def reader(href, band):
        reads.append(band)
        return arrays[band], from_origin(0, 1000, 250, 250), 32722

    out = process_item(tmp_path, item(), GRID, 1000, reader=reader, project_from=lambda epsg: (lambda x, y: (x, y)))
    assert sorted(reads) == ['nir', 'red', 'scl', 'swir16'] and len(out) == 2
    again = process_item(
        tmp_path, item(), GRID, 1000, reader=lambda *a: 1 / 0, project_from=lambda epsg: (lambda x, y: (x, y))
    )
    assert again.equals(out)
    with pytest.raises(ValueError, match='host'):
        process_item(tmp_path, item('https://evil.example/B04.tif') | {'id': 'other'}, GRID, 1000, reader=reader)
