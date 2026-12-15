"""NDVI and NDMI per cell from Sentinel-2 L2A public COGs (no key, Earth Search STAC).

Bands are read at a decimated overview (~160 m) and averaged per cell over pixels
that the scene classification marks as vegetation or bare soil (SCL 4 or 5).
A cell gets a value only when at least half of its sampled pixels are valid.
These are satellite observations of the canopy, used as features; they say
nothing about fire by themselves.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlencode, urlsplit

import numpy as np
import pandas as pd
from pyproj import Transformer

from ..http import fetch_bytes
from .grid import lookup

STAC_HOST = 'earth-search.aws.element84.com'
COG_HOST = 'sentinel-cogs.s3.us-west-2.amazonaws.com'
COLLECTION = 'sentinel-2-l2a'
VALID_SCL = (4, 5)  # vegetation, not vegetated
MIN_VALID_FRACTION = 0.5
DEFAULT_MAX_CLOUD = 20
DECIMATION = {'red': 16, 'nir': 16, 'swir16': 8, 'scl': 8}  # ~160 m for 10 m and 20 m bands
FIELDS = 'id,properties.datetime,properties.eo:cloud_cover,properties.grid:code,properties.proj:epsg,' + ','.join(
    f'assets.{b}' for b in DECIMATION
)


def search_url(bbox, start: str, end: str, max_cloud: int) -> str:
    query = urlencode(
        {
            'collections': COLLECTION,
            'bbox': ','.join(f'{v:.4f}' for v in bbox),
            'datetime': f'{start}/{end}',
            'limit': 100,
            'filter': f'eo:cloud_cover<{max_cloud}',
            'filter-lang': 'cql2-text',
            'fields': FIELDS,
        }
    )
    return f'https://{STAC_HOST}/v1/search?{query}'


def search(cache: Path, bbox, start: str, end: str, max_cloud: int = DEFAULT_MAX_CLOUD, *, fetch=fetch_bytes):
    """All items of one search, following ``next`` links; cached per query."""
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    url = search_url(bbox, start, end, max_cloud)
    path = cache / f'search-{hashlib.sha256(url.encode()).hexdigest()}.json'
    if path.exists():
        return json.loads(path.read_text(encoding='utf8'))['features']
    features = []
    while url:
        page = json.loads(
            fetch(url, allowed_hosts=frozenset({STAC_HOST}), max_bytes=50_000_000, timeout=(15.0, 120.0), retries=3)
        )
        features.extend(page['features'])
        url = next((link['href'] for link in page.get('links', []) if link.get('rel') == 'next'), None)
    path.write_text(
        json.dumps(
            {
                'url': search_url(bbox, start, end, max_cloud),
                'features': features,
                'retrieved_at': datetime.now(UTC).isoformat(),
            }
        ),
        encoding='utf8',
    )
    return features


def _reflectance(dn: np.ndarray, meta: dict) -> np.ndarray:
    value = dn.astype('float64') * float(meta.get('scale', 1.0)) + float(meta.get('offset', 0.0))
    return np.where(dn == 0, np.nan, value)


def cell_indices(red, nir, swir, scl, affine, grid, size_m, band_meta, project) -> pd.DataFrame:
    """Mean NDVI/NDMI per cell over valid pixels; cells under the valid share are left out."""
    r, n, s = (_reflectance(a, band_meta[b]) for a, b in ((red, 'red'), (nir, 'nir'), (swir, 'swir16')))
    with np.errstate(invalid='ignore', divide='ignore'):
        ndvi = (n - r) / (n + r)
        ndmi = (n - s) / (n + s)
    valid = np.isin(scl, VALID_SCL) & np.isfinite(ndvi) & np.isfinite(ndmi)
    height, width = scl.shape
    cols, rows = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    px = affine.c + cols * affine.a + rows * affine.b
    py = affine.f + cols * affine.d + rows * affine.e
    x, y = project(px.ravel(), py.ravel())
    index = lookup(grid, np.asarray(x), np.asarray(y), size_m)
    inside = index >= 0
    idx, ok = index[inside], valid.ravel()[inside]
    total = np.bincount(idx, minlength=len(grid))
    good = np.bincount(idx, weights=ok, minlength=len(grid))
    sum_ndvi = np.bincount(idx[ok], weights=ndvi.ravel()[inside][ok], minlength=len(grid))
    sum_ndmi = np.bincount(idx[ok], weights=ndmi.ravel()[inside][ok], minlength=len(grid))
    with np.errstate(invalid='ignore', divide='ignore'):
        share = good / total
    keep = np.flatnonzero((total > 0) & (share >= MIN_VALID_FRACTION))
    return pd.DataFrame(
        {
            'cell_index': keep.astype(np.int64),
            'ndvi': (sum_ndvi[keep] / good[keep]).astype('float32'),
            'ndmi': (sum_ndmi[keep] / good[keep]).astype('float32'),
            'valid_fraction': share[keep],
        }
    )


def read_overview(href: str, band: str):
    import rasterio
    from rasterio.enums import Resampling

    factor = DECIMATION[band]
    env = {
        'GDAL_DISABLE_READDIR_ON_OPEN': 'EMPTY_DIR',
        'CPL_VSIL_CURL_ALLOWED_EXTENSIONS': '.tif',
        'GDAL_HTTP_MAX_RETRY': '3',
        'GDAL_HTTP_RETRY_DELAY': '2',
        'GDAL_HTTP_TIMEOUT': '60',
        'CPL_VSIL_CURL_USE_HEAD': 'NO',
    }
    with rasterio.Env(**env), rasterio.open(href) as source:
        out = source.read(1, out_shape=(source.height // factor, source.width // factor), resampling=Resampling.nearest)
        affine = source.transform * source.transform.scale(source.width / out.shape[1], source.height / out.shape[0])
        return out, affine, source.crs.to_epsg()


def _to_utm22(epsg: int):
    if epsg == 32722:
        return lambda x, y: (x, y)
    return Transformer.from_crs(epsg, 32722, always_xy=True).transform


def process_item(
    cache: Path,
    item: dict,
    grid: pd.DataFrame,
    size_m: int,
    *,
    reader: Callable = read_overview,
    project_from: Callable = _to_utm22,
) -> pd.DataFrame:
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    grid_key = hashlib.sha256(
        np.ascontiguousarray(grid[['col', 'row']].to_numpy(np.int64)).tobytes() + str(size_m).encode()
    ).hexdigest()[:16]
    path = cache / f'{item["id"]}-{grid_key}.csv'
    if path.exists():
        return pd.read_csv(path, dtype={'cell_index': np.int64, 'ndvi': 'float32', 'ndmi': 'float32'})
    hrefs = {band: item['assets'][band]['href'] for band in DECIMATION}
    for href in hrefs.values():
        parts = urlsplit(href)
        if parts.scheme != 'https' or parts.hostname != COG_HOST or parts.port or parts.username:
            raise ValueError('COG host not allowed')
    meta = {b: item['assets'][b].get('raster:bands', [{}])[0] for b in ('red', 'nir', 'swir16')}
    arrays, epsg, affine = {}, None, None
    for band, href in hrefs.items():
        arrays[band], band_affine, epsg = reader(href, band)
        affine = band_affine if band == 'scl' else affine
    shape = arrays['scl'].shape
    if any(a.shape != shape for a in arrays.values()):
        raise ValueError('Band shapes differ after decimation')
    out = cell_indices(
        arrays['red'], arrays['nir'], arrays['swir16'], arrays['scl'], affine, grid, size_m, meta, project_from(epsg)
    )
    out.to_csv(path, index=False, float_format='%.5f')
    return pd.read_csv(path, dtype={'cell_index': np.int64, 'ndvi': 'float32', 'ndmi': 'float32'})
