"""Distance from each cell centre to main roads and urban areas (OpenStreetMap).

OSM is today's map applied to past days: a documented retrospective context, not
a time-stamped record. Roads are motorway..tertiary (and links); urban areas are
residential land use and city/town/village points.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import quote

import numpy as np
import pandas as pd
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon

from ..http import fetch_bytes

OVERPASS_HOST = 'overpass-api.de'
QUERIES = {
    'roads': 'way["highway"~"^(motorway|trunk|primary|secondary|tertiary)(_link)?$"]({bbox});',
    'urban': 'way["landuse"="residential"]({bbox});node["place"~"^(city|town|village)$"]({bbox});',
}
_TO_UTM = Transformer.from_crs(4326, 32722, always_xy=True)


def overpass_url(kind: str, bbox_swne: tuple[float, float, float, float]) -> str:
    bbox = ','.join(f'{v:.4f}' for v in bbox_swne)
    query = f'[out:json][timeout:300];({QUERIES[kind].format(bbox=bbox)});out geom;'
    return f'https://{OVERPASS_HOST}/api/interpreter?data={quote(query)}'


def parse_overpass(payload: bytes) -> list:
    geometries = []
    for element in json.loads(payload)['elements']:
        if element['type'] == 'node':
            x, y = _TO_UTM.transform(element['lon'], element['lat'])
            geometries.append(Point(x, y))
        elif element['type'] == 'way' and element.get('geometry'):
            xs, ys = _TO_UTM.transform([p['lon'] for p in element['geometry']], [p['lat'] for p in element['geometry']])
            coords = list(zip(xs, ys))
            if len(coords) >= 4 and coords[0] == coords[-1]:
                geometries.append(Polygon(coords))
            elif len(coords) >= 2:
                geometries.append(LineString(coords))
    return geometries


def distances_km(cells: pd.DataFrame, geometries: list) -> np.ndarray:
    if not geometries:
        return np.full(len(cells), np.nan)
    x, y = _TO_UTM.transform(cells['lon'].to_numpy(), cells['lat'].to_numpy())
    tree = shapely.STRtree(geometries)
    _, distance = tree.query_nearest(shapely.points(x, y), return_distance=True, all_matches=False)
    return np.asarray(distance) / 1000


def fetch_layer(cache: Path, kind: str, bbox_swne, *, fetch=fetch_bytes) -> tuple[list, dict]:
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    url = overpass_url(kind, bbox_swne)
    meta_path = cache / f'{hashlib.sha256(url.encode()).hexdigest()}.json'
    if meta_path.exists():
        meta = json.loads(meta_path.read_text(encoding='utf8'))
        payload = (cache / f'{meta["sha256"]}.osm.json').read_bytes()
        if hashlib.sha256(payload).hexdigest() != meta['sha256']:
            raise ValueError('Cached OSM payload hash mismatch')
    else:
        payload = fetch(
            url,
            allowed_hosts=frozenset({OVERPASS_HOST}),
            max_bytes=400_000_000,
            timeout=(20.0, 600.0),
            retries=2,
            backoff_seconds=30.0,
        )
        digest = hashlib.sha256(payload).hexdigest()
        (cache / f'{digest}.osm.json').write_bytes(payload)
        meta = {
            'kind': kind,
            'url': url,
            'sha256': digest,
            'retrieved_at': datetime.now(UTC).isoformat(),
            'license': 'ODbL 1.0 © OpenStreetMap contributors',
        }
        meta_path.write_text(json.dumps(meta), encoding='utf8')
    return parse_overpass(payload), meta
