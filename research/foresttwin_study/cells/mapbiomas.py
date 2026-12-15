"""Class-filtered MapBiomas platform tiles, cached by content hash.

Two layers feed the cell study (ADR0011):
* coverage class 9 per year, so a cell is eligible in year Y only if it was
  plantation in the Y-1 map (the 2025 grid alone would look back with hindsight);
* MapBiomas Fogo monthly burned area (collection 5.1), a *secondary* label:
  "área queimada mapeada", never "incêndio confirmado", and never mixed with the
  orbital-detection target.
The tiles are rendered masks sampled at the chosen zoom (z10 ≈ 143 m here), not
the 30 m rasters themselves.
"""

from __future__ import annotations

import hashlib
import io
import json
import math
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
from PIL import Image
from rasterio.transform import from_origin

from ..http import fetch_bytes

API_HOST = 'prd.plataforma.mapbiomas.org'
TILE_HOST = 'earthengine.googleapis.com'
WORLD = 20037508.342789244
DEFAULT_ZOOM = 10


@dataclass(frozen=True)
class ClassLayer:
    subtheme: str
    legend: str
    color: tuple[int, int, int] | None  # None: one colour per request, whatever the legend uses
    description: str


COVERAGE_SILVICULTURE = ClassLayer(
    'coverage_coverage-30m-droufo',
    'coverage-bypu14',
    (122, 89, 0),
    'MapBiomas Coleção 11, cobertura, classe 9 (silvicultura)',
)
BURNED_MONTHLY = ClassLayer(
    'fogo-copia-1h7mac_monthly-433exq',
    'monthly-spzgsa',
    None,
    'MapBiomas Fogo Coleção 5.1, área queimada mensal (valor do pixel = mês)',
)


def layer_url(layer: ClassLayer, year: int, pixel_value: int) -> str:
    query = urlencode(
        {
            'subthemeKey': layer.subtheme,
            'legendKey': layer.legend,
            'year': year,
            'pixelValue': pixel_value,
            'tenantId': 'mapbiomas',
        }
    )
    return f'https://{API_HOST}/api/v1/brazil/maps/map?{query}'


def tile_position(lon: float, lat: float, zoom: int) -> tuple[int, int]:
    n = 2**zoom
    return (int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))


def tile_range(bounds_lonlat: tuple[float, float, float, float], zoom: int) -> tuple[int, int, int, int]:
    west, south, east, north = bounds_lonlat
    xmin, ymin = tile_position(west, north, zoom)
    xmax, ymax = tile_position(east, south, zoom)
    return xmin, ymin, xmax, ymax


def class_mask(
    cache: Path,
    layer: ClassLayer,
    year: int,
    pixel_value: int,
    tiles: tuple[int, int, int, int],
    *,
    zoom: int = DEFAULT_ZOOM,
    fetch: Callable[..., bytes] = fetch_bytes,
    workers: int = 8,
):
    """Mosaic of tiles (xmin, ymin, xmax, ymax inclusive) as a 0/1 mask in Web Mercator."""
    cache = Path(cache)
    key = hashlib.sha256(f'{layer.subtheme}|{layer.legend}|{year}|{pixel_value}|{zoom}|{tiles}'.encode()).hexdigest()
    index_path = cache / 'index' / f'{key}.json'
    blobs = cache / 'blobs'
    blobs.mkdir(parents=True, exist_ok=True)
    index_path.parent.mkdir(parents=True, exist_ok=True)
    index = json.loads(index_path.read_text(encoding='utf8')) if index_path.exists() else None
    template = None
    if index is None:
        reply = fetch(
            layer_url(layer, year, pixel_value),
            allowed_hosts=frozenset({API_HOST}),
            max_bytes=200_000,
            timeout=(15.0, 90.0),
            retries=2,
        )
        template = json.loads(reply)['url']
        if not template.startswith(f'https://{TILE_HOST}/'):
            raise ValueError('Unexpected tile provider')
    xmin, ymin, xmax, ymax = tiles

    def one(coordinate):
        x, y = coordinate
        if index is not None:
            digest = index['tiles'][f'{x}-{y}']
            data = (blobs / f'{digest}.png').read_bytes()
        else:
            data = fetch(
                template.format(z=zoom, x=x, y=y),
                allowed_hosts=frozenset({TILE_HOST}),
                max_bytes=2_000_000,
                timeout=(15.0, 90.0),
                retries=3,
            )
            digest = hashlib.sha256(data).hexdigest()
            path = blobs / f'{digest}.png'
            if not path.exists():
                path.write_bytes(data)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError('Cached tile hash mismatch')
        pixels = np.asarray(Image.open(io.BytesIO(data)).convert('RGBA'))
        if pixels.shape != (256, 256, 4):
            raise ValueError('Invalid tile dimensions')
        valid = pixels[:, :, 3] > 0
        colours = {tuple(int(v) for v in c) for c in np.unique(pixels[valid, :3], axis=0)}
        expected = {layer.color} if layer.color is not None else None
        if (expected is not None and colours - expected) or len(colours) > 1:
            raise ValueError('Tile contains other classes than the requested one')
        return x, y, valid.astype('uint8'), digest, colours

    coordinates = [(x, y) for x in range(xmin, xmax + 1) for y in range(ymin, ymax + 1)]
    mask = np.zeros(((ymax - ymin + 1) * 256, (xmax - xmin + 1) * 256), dtype='uint8')
    digests, seen = {}, set()
    with ThreadPoolExecutor(max_workers=workers) as pool:
        for x, y, pixels, digest, colours in pool.map(one, coordinates):
            seen |= colours
            mask[(y - ymin) * 256 : (y - ymin + 1) * 256, (x - xmin) * 256 : (x - xmin + 1) * 256] = pixels
            digests[f'{x}-{y}'] = digest
    if len(seen) > 1:
        raise ValueError('Tile contains other classes than the requested one (colours differ across tiles)')
    if index is None:
        index = {
            'layer': layer.subtheme,
            'legend': layer.legend,
            'year': year,
            'pixel_value': pixel_value,
            'zoom': zoom,
            'tile_range': list(tiles),
            'retrieved_at': datetime.now(UTC).isoformat(),
            'tiles': digests,
        }
        index_path.write_text(json.dumps(index), encoding='utf8')
    pixel = 2 * WORLD / (2**zoom * 256)
    affine = from_origin(-WORLD + xmin * 256 * pixel, WORLD - ymin * 256 * pixel, pixel, pixel)
    manifest = {
        'layer': layer.subtheme,
        'description': layer.description,
        'year': year,
        'pixel_value': pixel_value,
        'zoom': zoom,
        'tiles': len(coordinates),
        'index_sha256': hashlib.sha256(json.dumps(index['tiles'], sort_keys=True).encode()).hexdigest(),
        'retrieved_at': index['retrieved_at'],
    }
    return mask, affine, manifest
