"""Cache the official MapBiomas class-9 rendered mask, with explicit display resolution.

Run: uv run --project research --with rasterio --with pillow python -m
foresttwin_study.silviculture --repo-root .
The public platform's class-filtered tiles provide context when COG downloads are
unavailable. Distances measure this sampled mask, not original plantation boundaries.
"""

from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image
from pyproj import Transformer
from rasterio.features import shapes
from rasterio.transform import from_origin
from shapely.geometry import Point, box, mapping, shape
from shapely.ops import transform, unary_union

from .http import fetch_bytes

API_TEMPLATE = (
    'https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map?'
    'subthemeKey=coverage_coverage-30m-droufo&legendKey=coverage-bypu14'
    '&year={year}&pixelValue=9&tenantId=mapbiomas'
)
API = API_TEMPLATE.format(year=2025)
ASSET_ID = 'projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3'
HOSTS = {'prd.plataforma.mapbiomas.org', 'earthengine.googleapis.com'}
CONFIG = 'https://prd.plataforma.mapbiomas.org/api/v1/brazil/themes/subthemes/9782794d-9836-4de5-988a-46416ef9be06?tenantId=mapbiomas'
ZOOM = 11
WORLD = 20037508.342789244


def tile_position(lon: float, lat: float, zoom: int = ZOOM) -> tuple[int, int]:
    n = 2**zoom
    return (int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))


def mask_geometries(mask: np.ndarray, affine) -> list:
    return [shape(geometry) for geometry, value in shapes(mask, mask=mask.astype(bool), transform=affine) if value == 1]


# Display-only encoding. The full-precision mask (pixel staircases written as absolute
# float coordinates, ~15 MB) stays local; the web map gets spec-valid TopoJSON with
# integer quantization (~1 m grid) and delta-encoded arcs, one arc per ring.
DISPLAY_UNIT_DEG = 1e-5
DISPLAY_URL = '/silviculture/mask.topojson'
METERS_PER_DEGREE_LAT = 111_320
DISPLAY_PURPOSE = (
    'Geometria somente para exibição no mapa; distâncias e cobertura dos pontos '
    'são calculadas na máscara completa em UTM 22S, antes da quantização.'
)


def _feature_polygons(content: bytes) -> list[tuple[dict, list]]:
    geo = json.loads(content)
    if geo.get('type') != 'FeatureCollection' or not isinstance(geo.get('features'), list):
        raise ValueError('Expected a GeoJSON FeatureCollection')
    result = []
    for feature in geo['features']:
        geometry = feature.get('geometry') or {}
        if geometry.get('type') == 'Polygon':
            polygons = [geometry['coordinates']]
        elif geometry.get('type') == 'MultiPolygon':
            polygons = geometry['coordinates']
        else:
            raise ValueError('Silviculture mask must contain only polygons')
        result.append((feature.get('properties') or {}, polygons))
    return result


def to_topojson(content: bytes, unit: float = DISPLAY_UNIT_DEG) -> bytes:
    features = _feature_polygons(content)
    points = [point for _, polygons in features for polygon in polygons for ring in polygon for point in ring]
    if not points:
        raise ValueError('Empty silviculture mask')
    x0 = min(x for x, _ in points)
    y0 = min(y for _, y in points)
    arcs: list[list[list[int]]] = []
    geometries = []
    for properties, polygons in features:
        polygon_refs = []
        for polygon in polygons:
            ring_refs = []
            for index, ring in enumerate(polygon):
                quantized: list[tuple[int, int]] = []
                for x, y in ring:
                    point = (round((x - x0) / unit), round((y - y0) / unit))
                    if not quantized or quantized[-1] != point:
                        quantized.append(point)
                if quantized[0] != quantized[-1]:
                    quantized.append(quantized[0])
                if len(quantized) < 4:
                    if index == 0:
                        break  # outer ring collapsed below the grid: drop the polygon
                    continue
                delta, last_x, last_y = [], 0, 0
                for qx, qy in quantized:
                    delta.append([qx - last_x, qy - last_y])
                    last_x, last_y = qx, qy
                ring_refs.append([len(arcs)])
                arcs.append(delta)
            if ring_refs:
                polygon_refs.append(ring_refs)
        geometries.append({'type': 'MultiPolygon', 'arcs': polygon_refs, 'properties': properties})
    topology = {
        'type': 'Topology',
        'transform': {'scale': [unit, unit], 'translate': [x0, y0]},
        'objects': {'silviculture': {'type': 'GeometryCollection', 'geometries': geometries}},
        'arcs': arcs,
    }
    return json.dumps(topology, separators=(',', ':')).encode()


def decode_topojson(topology: dict) -> dict:
    """Inverse of to_topojson (mirrors the browser decoder); returns one MultiPolygon."""
    (sx, sy), (tx, ty) = topology['transform']['scale'], topology['transform']['translate']
    rings = []
    for arc in topology['arcs']:
        x = y = 0
        ring = []
        for dx, dy in arc:
            x += dx
            y += dy
            ring.append([x * sx + tx, y * sy + ty])
        rings.append(ring)
    coordinates = [
        [rings[ref[0]] for ref in polygon]
        for geometry in topology['objects']['silviculture']['geometries']
        for polygon in geometry['arcs']
    ]
    return {'type': 'MultiPolygon', 'coordinates': coordinates}


def display_artifact(content: bytes) -> tuple[bytes, dict]:
    data = to_topojson(content)
    return data, {
        'url': DISPLAY_URL,
        'format': 'topojson',
        'sha256': hashlib.sha256(data).hexdigest(),
        'derived_from_sha256': hashlib.sha256(content).hexdigest(),
        'quantization_deg': DISPLAY_UNIT_DEG,
        'max_error_m_approx': round(DISPLAY_UNIT_DEG / 2 * METERS_PER_DEGREE_LAT, 2),
        'purpose': DISPLAY_PURPOSE,
    }


def _keep_full_geometry(root: Path, content: bytes) -> str:
    """Preserve the full-precision mask locally (ignored by Git), never overwriting."""
    digest = hashlib.sha256(content).hexdigest()
    path = root / 'research/data/silviculture' / f'mask-{digest}.geojson'
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError('Preserved full mask diverges from its hash')
    else:
        with path.open('xb') as file:
            file.write(content)
    return f'research/data/silviculture/mask-{digest}.geojson'


def publish_display(root: Path, content: bytes, artifact: dict) -> dict:
    if hashlib.sha256(content).hexdigest() != artifact['geometry_sha256']:
        raise ValueError('Full mask does not match manifest geometry_sha256')
    location = _keep_full_geometry(root, content)
    data, metadata = display_artifact(content)
    output = root / 'public/silviculture'
    output.mkdir(parents=True, exist_ok=True)
    (output / 'mask.topojson').write_bytes(data)
    artifact = {key: value for key, value in artifact.items() if key != 'geometry_url'}
    artifact['geometry_location'] = (
        location + ' (local, não versionada; reproduzível pelo comando research:silviculture)'
    )
    artifact['display_geometry'] = metadata
    (output / 'manifest.json').write_text(
        json.dumps(artifact, ensure_ascii=False, separators=(',', ':')), encoding='utf8'
    )
    (output / 'mask.geojson').unlink(missing_ok=True)
    return artifact


def display_from_published(root: Path) -> dict:
    """Derive the display artifact from the already published mask, offline."""
    output = root / 'public/silviculture'
    artifact = json.loads((output / 'manifest.json').read_text(encoding='utf8'))
    return publish_display(root, (output / 'mask.geojson').read_bytes(), artifact)


def get_url(url: str, max_bytes: int = 5_000_000) -> bytes:
    """HTTPS only, no redirects, hosts of the platform and of its tile provider (ADR0017)."""
    return fetch_bytes(url, allowed_hosts=HOSTS, max_bytes=max_bytes, timeout=(15, 90), retries=2)


def study_region(snapshot: dict):
    return unary_union([shape(m['geometry']) for m in snapshot['municipalities']])


def sample_mask(root: Path, year: int, region, *, fetch=get_url) -> dict:
    """Class-9 tiles of one MapBiomas year over the study region, cached by hash."""
    api = API_TEMPLATE.format(year=year)
    west, south, east, north = region.bounds
    xmin, ymin = tile_position(west - 0.12, north + 0.12)
    xmax, ymax = tile_position(east + 0.12, south - 0.12)
    cache = root / 'research/data/silviculture'
    cache.mkdir(parents=True, exist_ok=True)
    config_bytes = fetch(CONFIG)
    config = json.loads(config_bytes)['subtheme']
    asset = config['asset']
    if config['key'] != 'coverage_coverage-30m-droufo' or asset['scale'] != 30 or year not in asset['years']:
        raise ValueError('MapBiomas source configuration changed')
    if asset['assetId'] != ASSET_ID:
        raise ValueError('Unexpected asset; review collection before rebuilding')
    template = json.loads(fetch(api))['url']
    if not template.startswith('https://earthengine.googleapis.com/'):
        raise ValueError('Unexpected tile provider')
    raw = cache / 'raw'
    raw.mkdir(exist_ok=True)
    config_hash = hashlib.sha256(config_bytes).hexdigest()
    (raw / (config_hash + '.json')).write_bytes(config_bytes)
    namespace = cache / hashlib.sha256((api + config_hash).encode()).hexdigest()[:16]
    namespace.mkdir(exist_ok=True)
    manifest = []

    def tile(coordinate):
        x, y = coordinate
        coordinate_path = namespace / f'{ZOOM}-{x}-{y}.json'
        if coordinate_path.exists():
            entry = json.loads(coordinate_path.read_text())
            data = (raw / (entry['sha256'] + '.png')).read_bytes()
        else:
            url = template.format(z=ZOOM, x=x, y=y)
            data = fetch(url, 2_000_000)
            entry = {
                'x': x,
                'y': y,
                'zoom': ZOOM,
                'url': url,
                'sha256': hashlib.sha256(data).hexdigest(),
                'retrieved_at': datetime.now(timezone.utc).isoformat(),
            }
            (raw / (entry['sha256'] + '.png')).write_bytes(data)
            coordinate_path.write_text(json.dumps(entry), encoding='utf8')
        if hashlib.sha256(data).hexdigest() != entry['sha256']:
            raise ValueError('Cached tile hash mismatch')
        pixels = np.asarray(Image.open(io.BytesIO(data)).convert('RGBA'))
        if pixels.shape != (256, 256, 4):
            raise ValueError('Invalid tile dimensions')
        # API is explicitly class-filtered. Verify all visible colors are class 9.
        valid = pixels[:, :, 3] > 0
        if np.any(pixels[valid, :3] != [122, 89, 0]):
            raise ValueError('Tile contains classes other than silviculture')
        return x, y, valid.astype('uint8'), entry

    mask = np.zeros(((ymax - ymin + 1) * 256, (xmax - xmin + 1) * 256), dtype='uint8')
    coordinates = [(x, y) for x in range(xmin, xmax + 1) for y in range(ymin, ymax + 1)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        for index, (x, y, pixels, entry) in enumerate(pool.map(tile, coordinates), 1):
            mask[(y - ymin) * 256 : (y - ymin + 1) * 256, (x - xmin) * 256 : (x - xmin + 1) * 256] = pixels
            manifest.append(entry)
            if index % 20 == 0:
                print(f'MapBiomas {year}: {index}/{len(coordinates)} tiles', flush=True)
    pixel = 2 * WORLD / (2**ZOOM * 256)
    affine = from_origin(-WORLD + xmin * 256 * pixel, WORLD - ymin * 256 * pixel, pixel, pixel)
    # Remove redundant collinear pixel-edge vertices without changing the mask.
    mercator = unary_union(mask_geometries(mask, affine)).simplify(0, preserve_topology=True)
    if mercator.is_empty:
        raise ValueError('No silviculture pixels received')
    return {
        'api': api,
        'asset_id': asset['assetId'],
        'config_bytes': config_bytes,
        'config_hash': config_hash,
        'mask_shape': mask.shape,
        'affine': affine,
        'pixel': pixel,
        'mercator': mercator,
        'tiles': manifest,
        'sample_resolution_m_approx': round(pixel * math.cos(math.radians((north + south) / 2)), 1),
    }


def build(root: Path) -> dict:
    snapshot_bytes = (root / 'public/study/ms-2025.json').read_bytes()
    snapshot = json.loads(snapshot_bytes)
    region = study_region(snapshot)
    sampled = sample_mask(root, 2025, region)
    asset = {'assetId': sampled['asset_id']}
    config_bytes, config_hash = sampled['config_bytes'], sampled['config_hash']
    affine, pixel, mercator, manifest = sampled['affine'], sampled['pixel'], sampled['mercator'], sampled['tiles']
    mask_shape = sampled['mask_shape']
    to_utm = Transformer.from_crs(3857, 32722, always_xy=True).transform
    to_wgs = Transformer.from_crs(3857, 4326, always_xy=True).transform
    point_utm = Transformer.from_crs(4326, 32722, always_xy=True).transform
    geometry_utm = transform(to_utm, mercator)
    extent_utm = transform(
        to_utm, box(*[affine.c, affine.f - mask_shape[0] * pixel, affine.c + mask_shape[1] * pixel, affine.f])
    )
    detections = []
    for detection in snapshot['detections']:
        point = transform(point_utm, Point(detection['longitude'], detection['latitude']))
        distance = geometry_utm.distance(point)
        edge = extent_utm.boundary.distance(point)
        detections.append(
            {
                'id': detection['id'],
                'distance_m': round(distance, 1) if distance < edge else None,
                'inside_sampled_mask': geometry_utm.covers(point),
            }
        )
    output = root / 'public/silviculture'
    output.mkdir(parents=True, exist_ok=True)
    geo = {
        'type': 'FeatureCollection',
        'features': [
            {
                'type': 'Feature',
                'properties': {'class': 9, 'year': 2025},
                'geometry': mapping(transform(to_wgs, mercator.simplify(20, preserve_topology=True))),
            }
        ],
    }
    content = json.dumps(geo, separators=(',', ':')).encode()
    artifact = {
        'schema_version': '1.0',
        'status': 'available',
        'year': 2025,
        'collection': 11,
        'class_code': 9,
        'data_origin': 'external',
        'as_of': datetime.now(timezone.utc).isoformat(),
        'source_url': sampled['api'],
        'asset': asset['assetId'],
        'configuration_url': CONFIG,
        'configuration_sha256': config_hash,
        'snapshot_sha256': hashlib.sha256(snapshot_bytes).hexdigest(),
        'display_simplification_m_mercator': 20,
        'geometry_sha256': hashlib.sha256(content).hexdigest(),
        'source_resolution_m': 30,
        'render_zoom': ZOOM,
        'sample_resolution_m_approx': sampled['sample_resolution_m_approx'],
        'distance_method': 'sampled_class_mask_utm22s',
        'detections': detections,
        'caveat': 'Máscara renderizada da classe 9. Distância aproximada do centro do pixel INPE à máscara amostrada; não identifica espécie, proprietário ou dano. Contexto de 2025 obtido retrospectivamente.',
        'tiles': manifest,
    }
    (output / 'source-configuration.json').write_bytes(config_bytes)
    return publish_display(root, content, artifact)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    parser.add_argument(
        '--display-from-published',
        action='store_true',
        help='Derive mask.topojson from the published mask.geojson, offline.',
    )
    args = parser.parse_args()
    if args.display_from_published:
        result = display_from_published(args.repo_root)
        print(json.dumps(result['display_geometry'], ensure_ascii=False))
        raise SystemExit(0)
    result = build(args.repo_root)
    print(json.dumps({'tiles': len(result['tiles']), 'detections': len(result['detections'])}))
