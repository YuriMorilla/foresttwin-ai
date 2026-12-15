"""Square cells over the MapBiomas class-9 mask, in UTM 22S (EPSG:32722).

Cell size is configurable (default 1 km, ADR0011): small enough that a cell
names a stand-level place, large enough that the 30 m mask and the ~375-1000 m
orbital pixel location error are not finer than the cell itself.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping

import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from shapely.geometry import box
from shapely.geometry.base import BaseGeometry

CRS = 'EPSG:32722'
DEFAULT_SIZE_M = 1000
DEFAULT_MIN_FRACTION = 0.10

_TO_WGS = Transformer.from_crs(32722, 4326, always_xy=True)
_MERCATOR_TO_UTM = Transformer.from_crs(3857, 32722, always_xy=True)


def cell_id(size_m: int, col: int, row: int) -> str:
    return f'c{size_m}-{col}-{row}'


def locate(x: np.ndarray, y: np.ndarray, size_m: int) -> tuple[np.ndarray, np.ndarray]:
    return np.floor(np.asarray(x) / size_m).astype(np.int64), np.floor(np.asarray(y) / size_m).astype(np.int64)


def build_grid(
    plantation_utm: BaseGeometry,
    municipalities_utm: Mapping[str, BaseGeometry],
    *,
    size_m: int = DEFAULT_SIZE_M,
    min_fraction: float = DEFAULT_MIN_FRACTION,
) -> pd.DataFrame:
    """Cells whose plantation share reaches ``min_fraction`` and whose centre is in the region."""
    x0, y0, x1, y1 = plantation_utm.bounds
    cols = np.arange(int(np.floor(x0 / size_m)), int(np.ceil(x1 / size_m)))
    rows = np.arange(int(np.floor(y0 / size_m)), int(np.ceil(y1 / size_m)))
    cc, rr = (a.ravel() for a in np.meshgrid(cols, rows))
    boxes = shapely.box(cc * size_m, rr * size_m, (cc + 1) * size_m, (rr + 1) * size_m)
    # Intersect each box only with the mask parts it touches (STRtree), never the whole multipolygon.
    parts = shapely.get_parts(plantation_utm)
    box_index, part_index = shapely.STRtree(parts).query(boxes, predicate='intersects')
    pieces = shapely.area(shapely.intersection(boxes[box_index], parts[part_index]))
    fraction = np.bincount(box_index, weights=pieces, minlength=len(boxes)) / size_m**2
    keep = fraction >= min_fraction
    cc, rr, fraction = cc[keep], rr[keep], fraction[keep]
    cx, cy = (cc + 0.5) * size_m, (rr + 0.5) * size_m
    centres = shapely.points(cx, cy)
    code = np.full(len(cc), '', dtype=object)
    # Smallest seven-digit IBGE code wins on a shared boundary (same rule as detections).
    for municipality, geometry in sorted(municipalities_utm.items(), reverse=True):
        code[shapely.covers(geometry, centres)] = municipality
    inside = code != ''
    lon, lat = _TO_WGS.transform(cx[inside], cy[inside])
    frame = pd.DataFrame(
        {
            'cell_id': [cell_id(size_m, int(c), int(r)) for c, r in zip(cc[inside], rr[inside])],
            'col': cc[inside],
            'row': rr[inside],
            'x': cx[inside],
            'y': cy[inside],
            'lon': np.round(lon, 5),
            'lat': np.round(lat, 5),
            'fraction': fraction[inside],
            'municipality_code': code[inside].astype(str),
        }
    )
    return frame.sort_values(['row', 'col']).reset_index(drop=True)


def cell_box(size_m: int, col: int, row: int):
    return box(col * size_m, row * size_m, (col + 1) * size_m, (row + 1) * size_m)


def lookup(grid: pd.DataFrame, x: np.ndarray, y: np.ndarray, size_m: int) -> np.ndarray:
    """Grid row index of each point, or -1 when the point is in no grid cell."""
    cols, rows = locate(x, y, size_m)
    keys = pd.MultiIndex.from_arrays([grid['col'].to_numpy(np.int64), grid['row'].to_numpy(np.int64)])
    return keys.get_indexer(pd.MultiIndex.from_arrays([cols, rows]))


def fractions_from_mask(
    mask: np.ndarray,
    affine,
    grid: pd.DataFrame,
    size_m: int,
    project: Callable[[np.ndarray, np.ndarray], tuple[np.ndarray, np.ndarray]] = _MERCATOR_TO_UTM.transform,
) -> np.ndarray:
    """Share of sampled pixel centres that are set, per cell; NaN where no pixel falls."""
    height, width = mask.shape
    cols, rows = np.meshgrid(np.arange(width) + 0.5, np.arange(height) + 0.5)
    px = affine.c + cols * affine.a + rows * affine.b
    py = affine.f + cols * affine.d + rows * affine.e
    x, y = project(px.ravel(), py.ravel())
    index = lookup(grid, np.asarray(x), np.asarray(y), size_m)
    inside = index >= 0
    total = np.bincount(index[inside], minlength=len(grid)).astype(float)
    hit = np.bincount(index[inside], weights=mask.ravel()[inside].astype(bool), minlength=len(grid))
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(total > 0, hit / total, np.nan)
