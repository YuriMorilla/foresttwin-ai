"""Collect every cell-study source into research/data/cells/<size>/ (ignored by Git).

Run: uv run --project research --locked python -m foresttwin_study.cells.collect --repo-root .
Each step is cached by content hash, so a rerun only fetches what is missing.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from pathlib import Path

import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from shapely.geometry import shape
from shapely.ops import unary_union

from .. import urban
from . import mapbiomas, osm, rain, sentinel2
from .features import CODES
from .grid import DEFAULT_MIN_FRACTION, DEFAULT_SIZE_M, build_grid, fractions_from_mask

PLANTATION_YEARS = (2020, 2021, 2022, 2023, 2024, 2025)
LABEL_YEARS = (2021, 2022, 2023, 2025)
# Rain and imagery reach back far enough for 30-day and 60-day windows at each year's start.
PERIODS = (('2020-10-01', '2023-12-31'), ('2024-10-01', '2025-12-31'))
_TO_UTM = Transformer.from_crs(4326, 32722, always_xy=True).transform


def workdir(root: Path, size_m: int) -> Path:
    path = root / 'research/data/cells' / f'{size_m}m'
    path.mkdir(parents=True, exist_ok=True)
    return path


def municipalities_utm(root: Path) -> dict:
    snapshot = json.loads((Path(root) / 'public/study/ms-2025.json').read_text(encoding='utf8'))
    found = {
        m['code']: shapely.transform(shape(m['geometry']), lambda xy: np.column_stack(_TO_UTM(xy[:, 0], xy[:, 1])))
        for m in snapshot['municipalities']
        if m['code'] in CODES
    }
    if set(found) != set(CODES):
        raise ValueError('Study municipalities missing from the snapshot')
    return found


def study_region(root: Path):
    return unary_union(list(municipalities_utm(root).values()))


def urban_layer(root: Path) -> tuple[dict, object]:
    """The published urban layer (ADR0016), hash-checked, in UTM 22S."""
    doc = json.loads((Path(root) / urban.OUTPUT).read_text(encoding='utf8'))
    if not urban.digest_ok(doc):
        raise ValueError('Published urban layer does not match its sha256')
    return doc, urban.to_utm(urban.load_geometry(root, doc))


def exclude_urban_cells(root: Path, size_m: int) -> dict:
    """Drop cells more than 5% urban from an existing collection, remapping cell_index.

    Every per-cell source is independent of the other cells, so filtering the collected
    files equals collecting the filtered grid, without re-reading the Sentinel-2 scenes.
    The previous files are kept under research/data/builds/cells-<grid sha>.
    """
    root = Path(root)
    work = workdir(root, size_m)
    doc, area = urban_layer(root)
    grid_bytes = (work / 'grid.csv').read_bytes()
    grid = pd.read_csv(work / 'grid.csv', dtype={'municipality_code': str})
    kept, dropped = urban.exclude_urban(grid, urban.urban_share(grid, area, size_m))
    sources = json.loads((work / 'sources.json').read_text(encoding='utf8'))
    report = {'dropped': len(dropped), 'cells': len(kept), 'previous': None}
    if not dropped:
        return report
    previous = root / 'research/data/builds' / f'cells-{size_m}m-{hashlib.sha256(grid_bytes).hexdigest()[:16]}'
    previous.mkdir(parents=True, exist_ok=True)
    for name in ('grid.csv', 'vegetation.csv', 'burned.csv', 'sources.json'):
        (previous / name).write_bytes((work / name).read_bytes())
    keep_ids = set(kept['cell_id'])
    old_to_new = {old: new for new, old in enumerate(i for i, c in enumerate(grid['cell_id']) if c in keep_ids)}
    for name in ('vegetation.csv', 'burned.csv'):
        frame = pd.read_csv(work / name, dtype=str)
        index = frame['cell_index'].astype(int)
        frame = frame[index.isin(old_to_new)].copy()
        frame['cell_index'] = index[index.isin(old_to_new)].map(old_to_new).astype(str)
        frame.to_csv(work / name, index=False)
    kept.to_csv(work / 'grid.csv', index=False, float_format='%.6f')
    sources['grid'] = {
        **sources['grid'],
        'cells': len(kept),
        'urban_sha256': doc['sha256'],
        'max_urban_share': urban.MAX_URBAN_SHARE,
        'urban_excluded': [*sources['grid'].get('urban_excluded', []), *dropped],
    }
    (work / 'sources.json').write_text(json.dumps(sources, ensure_ascii=False, indent=1), encoding='utf8')
    report['previous'] = previous.relative_to(root).as_posix()
    return report


def load_grid(root: Path, size_m: int, min_fraction: float) -> pd.DataFrame:
    manifest = json.loads((root / 'public/silviculture/manifest.json').read_text(encoding='utf8'))
    mask_path = root / manifest['geometry_location'].split(' ')[0]
    content = mask_path.read_bytes()
    if hashlib.sha256(content).hexdigest() != manifest['geometry_sha256']:
        raise ValueError('Full silviculture mask does not match its manifest hash')
    geo = json.loads(content)
    plantation = shapely.transform(
        unary_union([shape(f['geometry']) for f in geo['features']]),
        lambda xy: np.column_stack(_TO_UTM(xy[:, 0], xy[:, 1])),
    )
    grid = build_grid(plantation, municipalities_utm(root), size_m=size_m, min_fraction=min_fraction)
    grid.attrs['mask_sha256'] = manifest['geometry_sha256']
    return grid


def collect(root: Path, size_m: int, min_fraction: float, s2_workers: int = 8) -> dict:
    root = Path(root)
    work = workdir(root, size_m)
    log = lambda message: print(f'[{datetime.now():%H:%M:%S}] {message}', flush=True)  # noqa: E731
    grid = load_grid(root, size_m, min_fraction)
    urban_doc, urban_area = urban_layer(root)
    mask_sha256 = grid.attrs['mask_sha256']
    grid, urban_dropped = urban.exclude_urban(grid, urban.urban_share(grid, urban_area, size_m))
    grid.attrs['mask_sha256'] = mask_sha256
    log(f'grid: {len(grid)} cells of {size_m} m ({len(urban_dropped)} urban cells excluded)')
    west, south, east, north = (
        grid.lon.min() - 0.05,
        grid.lat.min() - 0.05,
        grid.lon.max() + 0.05,
        grid.lat.max() + 0.05,
    )
    tiles = mapbiomas.tile_range((west, south, east, north), mapbiomas.DEFAULT_ZOOM)
    sources = {
        'grid': {
            'cells': len(grid),
            'size_m': size_m,
            'min_fraction': min_fraction,
            'mask_sha256': grid.attrs['mask_sha256'],
            'urban_sha256': urban_doc['sha256'],
            'max_urban_share': urban.MAX_URBAN_SHARE,
            'urban_excluded': urban_dropped,
        }
    }

    tile_cache = root / 'research/data/cells/mapbiomas'
    sources['plantation'] = []
    for year in PLANTATION_YEARS:
        mask, affine, meta = mapbiomas.class_mask(tile_cache, mapbiomas.COVERAGE_SILVICULTURE, year, 9, tiles)
        grid[f'fraction_{year}'] = fractions_from_mask(mask, affine, grid, size_m)
        sources['plantation'].append(meta)
        log(f'plantation {year}: {np.nanmean(grid[f"fraction_{year}"]):.2f} mean share')

    burned = []
    sources['burned'] = []
    for year in LABEL_YEARS:
        for month in range(1, 13):
            mask, affine, meta = mapbiomas.class_mask(tile_cache, mapbiomas.BURNED_MONTHLY, year, month, tiles)
            share = fractions_from_mask(mask, affine, grid, size_m)
            hit = np.flatnonzero(share > 0)
            burned.append(pd.DataFrame({'cell_index': hit, 'year': year, 'month': month, 'burned_share': share[hit]}))
            sources['burned'].append(meta)
        log(f'burned {year}: {sum(len(b) for b in burned if (b.year == year).all())} cell-months')
    pd.concat(burned, ignore_index=True).to_csv(work / 'burned.csv', index=False, float_format='%.4f')

    nodes, assignment = rain.rain_nodes(grid)
    grid['rain_node'] = assignment
    frames, sources['rain'] = [], []
    for start, end in PERIODS:
        frame, meta = rain.fetch_rain(root / 'research/data/cells/era5', nodes, start, end)
        frames.append(frame)
        sources['rain'].extend(meta)
    rain_frame = pd.concat(frames).sort_index()
    rain_frame.columns = range(len(nodes))
    rain_frame.to_csv(work / 'rain.csv', float_format='%.2f')
    nodes.to_csv(work / 'rain-nodes.csv', index=False)
    log(f'rain: {len(nodes)} nodes, {len(rain_frame)} days, {int(rain_frame.isna().sum().sum())} missing values')

    bbox_swne = (south, west, north, east)
    for kind in ('roads', 'urban'):
        geometries, meta = osm.fetch_layer(root / 'research/data/cells/osm', kind, bbox_swne)
        grid[f'{"road" if kind == "roads" else "urban"}_km'] = osm.distances_km(grid, geometries)
        sources[f'osm_{kind}'] = meta
        log(f'osm {kind}: {len(geometries)} features')

    grid.to_csv(work / 'grid.csv', index=False, float_format='%.6f')

    stac_cache = root / 'research/data/cells/stac'
    scene_cache = root / 'research/data/cells/s2' / f'{size_m}m'
    items = {}
    for start, end in PERIODS:
        for month in pd.date_range(start, end, freq='MS'):
            last = month + pd.offsets.MonthEnd(0)
            for item in sentinel2.search(
                stac_cache, (west, south, east, north), f'{month:%Y-%m-%d}T00:00:00Z', f'{last:%Y-%m-%d}T23:59:59Z'
            ):
                items[item['id']] = item
    log(f'sentinel-2: {len(items)} items under {sentinel2.DEFAULT_MAX_CLOUD}% cloud')
    by_tile = {}
    for item in items.values():
        by_tile.setdefault(item['properties'].get('grid:code'), []).append(item)
    useful = set()
    for code, group in by_tile.items():
        probe = sentinel2.process_item(scene_cache, group[0], grid, size_m)
        if len(probe):
            useful.add(code)
    selected = [i for i in items.values() if i['properties'].get('grid:code') in useful]
    log(f'sentinel-2: {len(useful)} of {len(by_tile)} tiles reach cells; {len(selected)} items to read')

    def one(item):
        try:
            out = sentinel2.process_item(scene_cache, item, grid, size_m)
        except Exception as exc:  # one unreadable scene must not stop the study; it is recorded
            return item['id'], None, f'{type(exc).__name__}: {exc}'[:300]
        out['acquired_at'] = item['properties']['datetime']
        return item['id'], out, None

    observations, failures = [], {}
    with ThreadPoolExecutor(max_workers=s2_workers) as pool:
        for count, (item_id, out, error) in enumerate(pool.map(one, selected), 1):
            if error:
                failures[item_id] = error
            elif len(out):
                observations.append(out)
            if count % 100 == 0:
                log(f'sentinel-2: {count}/{len(selected)} read, {len(failures)} failed')
    veg = pd.concat(observations, ignore_index=True)
    veg[['cell_index', 'acquired_at', 'ndvi', 'ndmi']].to_csv(work / 'vegetation.csv', index=False, float_format='%.4f')
    sources['sentinel2'] = {
        'items': len(selected),
        'tiles': sorted(useful),
        'failed': failures,
        'observations': len(veg),
        'max_cloud': sentinel2.DEFAULT_MAX_CLOUD,
    }
    log(f'sentinel-2: {len(veg)} cell observations, {len(failures)} failed scenes')
    sources['collected_at'] = datetime.now(UTC).isoformat()
    (work / 'sources.json').write_text(json.dumps(sources, ensure_ascii=False, indent=1), encoding='utf8')
    return sources


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    parser.add_argument('--cell-size', type=int, default=DEFAULT_SIZE_M)
    parser.add_argument('--min-fraction', type=float, default=DEFAULT_MIN_FRACTION)
    parser.add_argument(
        '--exclude-urban-only',
        action='store_true',
        help='Only drop urban cells from the existing collection (ADR0016), without fetching.',
    )
    args = parser.parse_args()
    if args.exclude_urban_only:
        print(json.dumps(exclude_urban_cells(args.repo_root, args.cell_size)))
        return
    collect(args.repo_root, args.cell_size, args.min_fraction)


if __name__ == '__main__':
    main()
