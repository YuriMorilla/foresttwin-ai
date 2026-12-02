"""Cache the official MapBiomas class-9 rendered mask, with explicit display resolution.

Run: uv run --project research --with rasterio --with pillow python -m
foresttwin_study.silviculture --repo-root .
The public platform's class-filtered tiles provide context when COG downloads are
unavailable. Distances measure this sampled mask, not original plantation boundaries.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import io
import json
import math
from pathlib import Path
import time
from urllib.request import urlopen

import numpy as np
from PIL import Image
from pyproj import Transformer
from rasterio.features import shapes
from rasterio.transform import from_origin
from shapely.geometry import Point, box, mapping, shape
from shapely.ops import transform, unary_union

API = ('https://prd.plataforma.mapbiomas.org/api/v1/brazil/maps/map?'
       'subthemeKey=coverage_coverage-30m-droufo&legendKey=coverage-bypu14'
       '&year=2025&pixelValue=9&tenantId=mapbiomas')
CONFIG = 'https://prd.plataforma.mapbiomas.org/api/v1/brazil/themes/subthemes/9782794d-9836-4de5-988a-46416ef9be06?tenantId=mapbiomas'
ZOOM = 11
WORLD = 20037508.342789244


def tile_position(lon: float, lat: float, zoom: int = ZOOM) -> tuple[int, int]:
    n = 2 ** zoom
    return (int((lon + 180) / 360 * n),
            int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n))


def mask_geometries(mask: np.ndarray, affine) -> list:
    return [shape(geometry) for geometry, value in shapes(mask, mask=mask.astype(bool), transform=affine) if value == 1]


def build(root: Path) -> dict:
    snapshot_bytes = (root / 'public/study/ms-2025.json').read_bytes()
    snapshot = json.loads(snapshot_bytes)
    region = unary_union([shape(m['geometry']) for m in snapshot['municipalities']])
    west, south, east, north = region.bounds
    xmin, ymin = tile_position(west - .12, north + .12)
    xmax, ymax = tile_position(east + .12, south - .12)
    cache = root / 'research/data/silviculture'
    cache.mkdir(parents=True, exist_ok=True)
    with urlopen(CONFIG, timeout=90) as response:
        config_bytes = response.read()
    config = json.loads(config_bytes)['subtheme']
    asset = config['asset']
    if config['key'] != 'coverage_coverage-30m-droufo' or asset['scale'] != 30 or 2025 not in asset['years']:
        raise ValueError('MapBiomas source configuration changed')
    if asset['assetId'] != 'projects/mapbiomas-public/assets/brazil/lulc/collection11/mapbiomas_brazil_collection11_coverage_v3':
        raise ValueError('Unexpected asset; review collection before rebuilding')
    with urlopen(API, timeout=90) as response:
        reply = response.read()
    template = json.loads(reply)['url']
    if not template.startswith('https://earthengine.googleapis.com/'):
        raise ValueError('Unexpected tile provider')
    raw = cache / 'raw'
    raw.mkdir(exist_ok=True)
    config_hash = hashlib.sha256(config_bytes).hexdigest()
    (raw / (config_hash + '.json')).write_bytes(config_bytes)
    namespace = cache / hashlib.sha256((API + config_hash).encode()).hexdigest()[:16]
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
            for attempt in range(3):
                try:
                    with urlopen(url, timeout=90) as response:
                        data = response.read(2_000_001)
                    if len(data) > 2_000_000:
                        raise ValueError('Oversized tile')
                    break
                except Exception:
                    if attempt == 2:
                        raise
                    time.sleep(attempt + 1)
            entry = {'x': x, 'y': y, 'zoom': ZOOM, 'url': url,
                     'sha256': hashlib.sha256(data).hexdigest(),
                     'retrieved_at': datetime.now(timezone.utc).isoformat()}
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

    mask = np.zeros(((ymax-ymin+1)*256, (xmax-xmin+1)*256), dtype='uint8')
    coordinates = [(x, y) for x in range(xmin, xmax+1) for y in range(ymin, ymax+1)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        for index, (x, y, pixels, entry) in enumerate(pool.map(tile, coordinates), 1):
            mask[(y-ymin)*256:(y-ymin+1)*256, (x-xmin)*256:(x-xmin+1)*256] = pixels
            manifest.append(entry)
            if index % 20 == 0:
                print(f'MapBiomas {index}/{len(coordinates)} tiles', flush=True)
    pixel = 2 * WORLD / (2 ** ZOOM * 256)
    affine = from_origin(-WORLD+xmin*256*pixel, WORLD-ymin*256*pixel, pixel, pixel)
    # Remove redundant collinear pixel-edge vertices without changing the mask.
    mercator = unary_union(mask_geometries(mask, affine)).simplify(0, preserve_topology=True)
    if mercator.is_empty:
        raise ValueError('No silviculture pixels received')
    to_utm = Transformer.from_crs(3857, 32722, always_xy=True).transform
    to_wgs = Transformer.from_crs(3857, 4326, always_xy=True).transform
    point_utm = Transformer.from_crs(4326, 32722, always_xy=True).transform
    geometry_utm = transform(to_utm, mercator)
    extent_utm = transform(to_utm, box(*[affine.c, affine.f-mask.shape[0]*pixel,
                                       affine.c+mask.shape[1]*pixel, affine.f]))
    detections = []
    for detection in snapshot['detections']:
        point = transform(point_utm, Point(detection['longitude'], detection['latitude']))
        distance = geometry_utm.distance(point)
        edge = extent_utm.boundary.distance(point)
        detections.append({'id': detection['id'], 'distance_m': round(distance, 1) if distance < edge else None,
                           'inside_sampled_mask': geometry_utm.covers(point)})
    output = root / 'public/silviculture'
    output.mkdir(parents=True, exist_ok=True)
    geo = {'type': 'FeatureCollection', 'features': [{'type': 'Feature',
           'properties': {'class': 9, 'year': 2025}, 'geometry': mapping(transform(to_wgs, mercator.simplify(20, preserve_topology=True)))}]}
    content = json.dumps(geo, separators=(',', ':')).encode()
    (output / 'mask.geojson').write_bytes(content)
    artifact = {'schema_version': '1.0', 'status': 'available', 'year': 2025, 'collection': 11,
                'class_code': 9, 'data_origin': 'external', 'as_of': datetime.now(timezone.utc).isoformat(),
                'source_url': API, 'asset': asset['assetId'],
                'configuration_url': CONFIG, 'configuration_sha256': config_hash,
                'snapshot_sha256': hashlib.sha256(snapshot_bytes).hexdigest(),
                'display_simplification_m_mercator': 20,
                'geometry_url': '/silviculture/mask.geojson', 'geometry_sha256': hashlib.sha256(content).hexdigest(),
                'source_resolution_m': 30, 'render_zoom': ZOOM,
                'sample_resolution_m_approx': round(pixel * math.cos(math.radians((north+south)/2)), 1),
                'distance_method': 'sampled_class_mask_utm22s', 'detections': detections,
                'caveat': 'Máscara renderizada da classe 9. Distância aproximada do centro do pixel INPE à máscara amostrada; não identifica espécie, proprietário ou dano. Contexto de 2025 obtido retrospectivamente.',
                'tiles': manifest}
    (output / 'manifest.json').write_text(json.dumps(artifact, ensure_ascii=False, separators=(',', ':')), encoding='utf8')
    (output / 'source-configuration.json').write_bytes(config_bytes)
    return artifact


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    args = parser.parse_args()
    result = build(args.repo_root)
    print(json.dumps({'tiles': len(result['tiles']), 'detections': len(result['detections'])}))
