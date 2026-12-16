"""Urban areas around the study region (IBGE Áreas Urbanizadas 2019 + OSM residential).

Run: pnpm research:urban

The layer has two uses, both context, never a model input:
* the map draws it under the plantations so the city is visible;
* cells whose 1 km box is more than ``MAX_URBAN_SHARE`` urban leave the cell grid
  (ADR0016), so no cell, value or action sits on a town.
IBGE 2019 is the official urbanized-area polygon set; OSM residential land use fills
neighbourhoods built after it. Both are today's (or 2019's) map applied to the past.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import zipfile
from datetime import UTC, datetime
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from shapely.geometry import Polygon, box, mapping, shape
from shapely.ops import unary_union

from .http import fetch_bytes

SCHEMA = 'foresttwin.urban-areas.v1'
MAX_URBAN_SHARE = 0.05
IBGE_HOST = 'geoftp.ibge.gov.br'
IBGE_URL = (
    'https://geoftp.ibge.gov.br/organizacao_do_territorio/tipologias_do_territorio/'
    'areas_urbanizadas_do_brasil/2019/Shapefile/AreasUrbanizadas2019_Brasil.zip'
)
IBGE_MEMBER = 'AreasUrbanizadas2019_Brasil/AU_2022_AreasUrbanizadas2019_Brasil.shp'
SEAT_NAMES = ('Três Lagoas', 'Água Clara', 'Brasilândia', 'Selvíria', 'Inocência')
MARGIN_M = 3000
SIMPLIFY_M = 5
OUTPUT = Path('public/study/urban.json')
GEOMETRY = Path('public/study/urban.geojson')
GEOMETRY_URL = '/study/urban.geojson'
TO_UTM = Transformer.from_crs(4326, 32722, always_xy=True)
TO_WGS = Transformer.from_crs(32722, 4326, always_xy=True)


def to_utm(geometry):
    return shapely.transform(geometry, lambda xy: np.column_stack(TO_UTM.transform(xy[:, 0], xy[:, 1])))


def to_wgs(geometry):
    return shapely.transform(geometry, lambda xy: np.column_stack(TO_WGS.transform(xy[:, 0], xy[:, 1])))


def merge_urban(ibge: list, osm: list):
    """Union of the polygon parts of both sources (OSM points and lines are dropped)."""
    parts = [g for g in [*ibge, *osm] if g.geom_type in ('Polygon', 'MultiPolygon') and not g.is_empty]
    return unary_union([shapely.make_valid(g) for g in parts]) if parts else None


def urban_share(grid: pd.DataFrame, urban, size_m: int) -> np.ndarray:
    """Share of each cell box (centred on x, y in UTM 22S) inside the urban area."""
    share = np.zeros(len(grid))
    if urban is None or urban.is_empty:
        return share
    half = size_m / 2
    boxes = shapely.box(grid['x'] - half, grid['y'] - half, grid['x'] + half, grid['y'] + half)
    pieces = shapely.get_parts(urban)
    tree = shapely.STRtree(pieces)
    box_index, piece_index = tree.query(boxes, predicate='intersects')
    if len(box_index):
        area = shapely.area(shapely.intersection(boxes[box_index], pieces[piece_index]))
        share = np.bincount(box_index, weights=area, minlength=len(grid)) / size_m**2
    return share


def exclude_urban(grid: pd.DataFrame, share: np.ndarray, max_share: float = MAX_URBAN_SHARE):
    drop = share > max_share
    dropped = [
        {'cell_id': cell, 'urban_share': round(float(value), 4)}
        for cell, value in zip(grid.loc[drop, 'cell_id'], share[drop], strict=True)
    ]
    return grid.loc[~drop].reset_index(drop=True), dropped


def digest(doc: dict) -> str:
    body = {key: value for key, value in doc.items() if key != 'sha256'}
    return hashlib.sha256(
        json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(',', ':')).encode()
    ).hexdigest()


def digest_ok(doc: dict) -> bool:
    return doc.get('sha256') == digest(doc)


def _cached(cache: Path, url: str, host: str, max_bytes: int, *, fetch=fetch_bytes) -> tuple[bytes, dict]:
    cache.mkdir(parents=True, exist_ok=True)
    meta_path = cache / f'{hashlib.sha256(url.encode()).hexdigest()}.json'
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding='utf8'))
        payload = (cache / meta['sha256']).read_bytes()
        if hashlib.sha256(payload).hexdigest() != meta['sha256']:
            raise ValueError('Cached urban payload hash mismatch')
        return payload, meta
    payload = fetch(url, allowed_hosts=frozenset({host}), max_bytes=max_bytes, timeout=(20.0, 600.0), retries=2)
    meta = {'url': url, 'sha256': hashlib.sha256(payload).hexdigest(), 'retrieved_at': datetime.now(UTC).isoformat()}
    (cache / meta['sha256']).write_bytes(payload)
    meta_path.write_text(json.dumps(meta), encoding='utf8')
    return payload, meta


def ibge_polygons(payload: bytes, bounds_wgs) -> list:
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        names = set(archive.namelist())
    if IBGE_MEMBER not in names:
        raise ValueError('IBGE archive layout changed')
    frame = _read_zip(payload, bounds_wgs).to_crs(32722)
    return [g for g in frame.geometry if g is not None and not g.is_empty]


def _read_zip(payload: bytes, bounds_wgs):
    import tempfile

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / 'areas.zip'
        path.write_bytes(payload)
        return gpd.read_file(f'zip://{path}!{IBGE_MEMBER}', bbox=bounds_wgs)


def osm_urban(cache: Path) -> tuple[bytes, dict]:
    """The OSM urban payload the cell study already cached (cells/osm), hash-checked."""
    for meta_path in sorted(cache.glob('*.json')):
        if meta_path.name.endswith('.osm.json'):
            continue
        meta = json.loads(meta_path.read_text(encoding='utf8'))
        if meta.get('kind') != 'urban':
            continue
        payload = (cache / f'{meta["sha256"]}.osm.json').read_bytes()
        if hashlib.sha256(payload).hexdigest() != meta['sha256']:
            raise ValueError('Cached OSM payload hash mismatch')
        return payload, meta
    raise FileNotFoundError('OSM urban layer not cached; run pnpm research:cells:collect first')


def osm_parts(payload: bytes) -> tuple[list, list]:
    polygons, seats = [], []
    for element in json.loads(payload)['elements']:
        if element['type'] == 'way' and element.get('tags', {}).get('landuse') == 'residential':
            ring = [(p['lon'], p['lat']) for p in element.get('geometry', [])]
            if len(ring) >= 4 and ring[0] == ring[-1]:
                polygons.append(to_utm(Polygon(ring)))
        elif element['type'] == 'node' and element.get('tags', {}).get('name') in SEAT_NAMES:
            seats.append(
                {
                    'name': element['tags']['name'],
                    'place': element['tags'].get('place'),
                    'longitude': round(element['lon'], 5),
                    'latitude': round(element['lat'], 5),
                    'osm_id': f'node/{element["id"]}',
                }
            )
    return polygons, sorted(seats, key=lambda s: SEAT_NAMES.index(s['name']))


def build(root: Path, *, now: datetime | None = None, fetch=fetch_bytes) -> dict:
    root = Path(root)
    snapshot = json.loads((root / 'public/study/ms-2025.json').read_text(encoding='utf8'))
    region = unary_union([to_utm(shape(m['geometry'])) for m in snapshot['municipalities']])
    area = region.buffer(MARGIN_M)
    bounds_wgs = to_wgs(box(*area.bounds)).bounds
    ibge_payload, ibge_meta = _cached(root / 'research/data/urban', IBGE_URL, IBGE_HOST, 60_000_000, fetch=fetch)
    osm_payload, osm_meta = osm_urban(root / 'research/data/cells/osm')
    osm_polygons, seats = osm_parts(osm_payload)
    if {s['name'] for s in seats} != set(SEAT_NAMES):
        raise ValueError('OSM seats missing for some study municipalities')
    merged = merge_urban(ibge_polygons(ibge_payload, bounds_wgs), osm_polygons)
    merged = merged.intersection(area).simplify(SIMPLIFY_M, preserve_topology=True)
    geometry = mapping(shapely.set_precision(to_wgs(merged), 1e-6))
    geometry_bytes = json.dumps(
        {'type': 'Feature', 'properties': {'kind': 'urban'}, 'geometry': geometry}, separators=(',', ':')
    ).encode()
    doc = {
        'schema_version': SCHEMA,
        'as_of': (now or datetime.now(UTC)).replace(microsecond=0).isoformat().replace('+00:00', 'Z'),
        'data_origin': 'external',
        'model_input': False,
        'purpose': (
            'Contexto do mapa e exclusão de células com mais de 5% da área urbanizada (ADR0016). '
            'Não é entrada de modelo.'
        ),
        'max_cell_urban_share': MAX_URBAN_SHARE,
        'simplification_m': SIMPLIFY_M,
        'area_km2': round(merged.area / 1e6, 2),
        'sources': [
            {
                'id': 'ibge-areas-urbanizadas-2019',
                'url': IBGE_URL,
                'sha256': ibge_meta['sha256'],
                'retrieved_at': ibge_meta['retrieved_at'],
                'attribution': 'IBGE, Áreas Urbanizadas do Brasil 2019 (revisão 2022)',
            },
            {
                'id': 'osm-landuse-residential',
                'url': osm_meta['url'],
                'sha256': osm_meta['sha256'],
                'retrieved_at': osm_meta['retrieved_at'],
                'attribution': '© colaboradores do OpenStreetMap (ODbL)',
            },
        ],
        'seats': seats,
        'geometry_url': GEOMETRY_URL,
        'geometry_sha256': hashlib.sha256(geometry_bytes).hexdigest(),
    }
    doc['sha256'] = digest(doc)
    (root / GEOMETRY).write_bytes(geometry_bytes)
    (root / OUTPUT).write_text(json.dumps(doc, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    return doc


def load_geometry(root: Path, doc: dict):
    """The published urban geometry (WGS84), checked against the manifest hash."""
    content = (Path(root) / GEOMETRY).read_bytes()
    if hashlib.sha256(content).hexdigest() != doc['geometry_sha256']:
        raise ValueError('Published urban geometry does not match its sha256')
    return shape(json.loads(content)['geometry'])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    args = parser.parse_args()
    doc = build(args.repo_root)
    print(json.dumps({'area_km2': doc['area_km2'], 'seats': len(doc['seats']), 'sha256': doc['sha256']}))


if __name__ == '__main__':
    main()
