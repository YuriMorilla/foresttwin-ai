"""Class-filtered MapBiomas tiles: plantation per year and monthly burned area."""

import io
import json

import numpy as np
import pytest
from PIL import Image

from foresttwin_study.cells.mapbiomas import (
    BURNED_MONTHLY,
    COVERAGE_SILVICULTURE,
    ClassLayer,
    class_mask,
    layer_url,
)


def png(color=(0, 0, 0), pixels=()):
    image = np.zeros((256, 256, 4), dtype='uint8')
    for r, c in pixels:
        image[r, c] = [*color, 255]
    buffer = io.BytesIO()
    Image.fromarray(image).save(buffer, format='PNG')
    return buffer.getvalue()


def test_layer_url_names_subtheme_legend_year_and_pixel_value():
    url = layer_url(BURNED_MONTHLY, 2024, 8)
    assert url.startswith('https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map?')
    assert 'subthemeKey=fogo-copia-1h7mac_monthly-433exq' in url
    assert 'legendKey=monthly-spzgsa' in url and 'year=2024' in url and 'pixelValue=8' in url
    assert 'pixelValue=9' in layer_url(COVERAGE_SILVICULTURE, 2020, 9)


def make_fetch(tiles, template='https://earthengine.googleapis.com/v1/x/tiles/{z}/{x}/{y}'):
    calls = []

    def fetch(url, **kwargs):
        calls.append((url, kwargs['allowed_hosts']))
        if url.startswith('https://prd.plataforma.mapbiomas.org/'):
            return json.dumps({'url': template}).encode()
        z, x, y = url.rsplit('/', 3)[-3:]
        return tiles[(int(x), int(y))]

    return fetch, calls


def test_class_mask_mosaics_tiles_and_caches_by_hash(tmp_path):
    color = (255, 51, 0)
    tiles = {(0, 0): png(color, [(0, 0)]), (1, 0): png(color, [(5, 7)]), (0, 1): png(), (1, 1): png()}
    fetch, calls = make_fetch(tiles)
    mask, affine, manifest = class_mask(tmp_path, BURNED_MONTHLY, 2024, 8, (0, 0, 1, 1), zoom=10, fetch=fetch)
    assert mask.shape == (512, 512)
    assert mask[0, 0] == 1 and mask[5, 256 + 7] == 1 and mask.sum() == 2
    assert affine.a > 0 and affine.e < 0
    assert {c[1] for c in calls} == {
        frozenset({'prd.plataforma.mapbiomas.org'}),
        frozenset({'earthengine.googleapis.com'}),
    }
    assert manifest['tiles'] == 4 and manifest['layer'] == BURNED_MONTHLY.subtheme
    # Second run reads the cache only.
    fetch2, calls2 = make_fetch({})
    again, _, _ = class_mask(tmp_path, BURNED_MONTHLY, 2024, 8, (0, 0, 1, 1), zoom=10, fetch=fetch2)
    assert calls2 == [] and np.array_equal(again, mask)


def test_class_mask_rejects_other_classes(tmp_path):
    tiles = {(0, 0): png((1, 2, 3), [(0, 0)])}
    fetch, _ = make_fetch(tiles)
    with pytest.raises(ValueError, match='other classes'):
        class_mask(tmp_path, COVERAGE_SILVICULTURE, 2021, 9, (0, 0, 0, 0), zoom=10, fetch=fetch)


def test_class_mask_rejects_unexpected_tile_provider(tmp_path):
    fetch, _ = make_fetch({}, template='https://evil.example/{z}/{x}/{y}')
    with pytest.raises(ValueError, match='tile provider'):
        class_mask(tmp_path, COVERAGE_SILVICULTURE, 2021, 9, (0, 0, 0, 0), zoom=10, fetch=fetch)


def test_layers_are_typed():
    assert isinstance(BURNED_MONTHLY, ClassLayer)
    assert COVERAGE_SILVICULTURE.color == (122, 89, 0)


def test_a_layer_without_fixed_colour_still_needs_one_colour_per_request(tmp_path):
    tiles = {(0, 0): png((255, 51, 0), [(0, 0)]), (1, 0): png((10, 10, 10), [(0, 0)])}
    fetch, _ = make_fetch(tiles)
    with pytest.raises(ValueError, match='other classes'):
        class_mask(tmp_path, BURNED_MONTHLY, 2024, 3, (0, 0, 1, 0), zoom=10, fetch=fetch)
