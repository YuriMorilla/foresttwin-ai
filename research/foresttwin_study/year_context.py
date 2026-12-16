"""Weather and silviculture context for the map-only detections of other years (ADR0017).

For each detection of 2021-2024 (versioned) and of the current year (runtime),
records the 25 hours up to the UTC passage hour and the distance to the MapBiomas
class-9 mask of the year before. Closed periods use ERA5 reanalysis from the
Open-Meteo archive; the last days, which ERA5 does not cover yet, use GFS from the
Open-Meteo forecast API. Both are model estimates at grid points, not station
observations, and the two sources are not comparable with each other or with the
2025 context (GFS historical forecast). Missing values stay null; a failed request
is recorded as unavailable with its reason. This context never enters a model.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from urllib.parse import urlencode, urlsplit

from pyproj import Transformer
from shapely.geometry import Point, box, shape
from shapely.ops import transform, unary_union

from . import point_weather
from .http import fetch_bytes
from .map_years import ARCHIVE_YEARS, YEARS_DIR
from .runtime_paths import RUNTIME_DIR

SCHEMA = 'foresttwin.year-context.v1'
CLOSED_YEARS = ARCHIVE_YEARS
CURRENT_YEAR = 2026
# ERA5 on the Open-Meteo archive trails real time by about five days.
ERA5_LAG = timedelta(days=7)
HOSTS = {'archive-api.open-meteo.com', 'api.open-meteo.com'}
PATHS = {'/v1/archive', '/v1/forecast'}
CACHE = Path('research/data/year-context')
RENDER_ZOOM = 11  # same sampling as the 2025 mask (silviculture.ZOOM)
CAVEAT = (
    'Estimativa de modelo em ponto de grade, não medição de estação. ERA5 (reanálise) nos períodos '
    'fechados e GFS nos últimos dias; as fontes diferem entre si e do contexto de 2025 (previsão GFS '
    'arquivada), então os valores não são comparáveis entre anos. Silvicultura: máscara MapBiomas '
    'da classe 9 do ano anterior à detecção. Contexto descritivo; não entra em nenhum modelo.'
)


def mask_year(year: int) -> int:
    return year - 1


def _hour(detection: dict) -> datetime:
    return point_weather.utc(point_weather.identity(detection)['hour_at'])


def weather_url(detection: dict, now: datetime) -> str:
    hour = _hour(detection)
    era5 = hour <= now - ERA5_LAG
    host, path, model = (
        ('archive-api.open-meteo.com', '/v1/archive', 'era5')
        if era5
        else ('api.open-meteo.com', '/v1/forecast', 'gfs_global')
    )
    return f'https://{host}{path}?' + urlencode(
        {
            'latitude': detection['latitude'],
            'longitude': detection['longitude'],
            'start_date': (hour - timedelta(hours=24)).date().isoformat(),
            'end_date': hour.date().isoformat(),
            'hourly': ','.join(point_weather.FIELDS),
            'models': model,
            'timezone': 'UTC',
            'temperature_unit': 'celsius',
            'wind_speed_unit': 'kmh',
            'precipitation_unit': 'mm',
        }
    )


def weather_model(url: str) -> str:
    return 'era5' if urlsplit(url).path == '/v1/archive' else 'gfs_global'


def get_url(url: str) -> bytes:
    return fetch_bytes(
        url,
        allowed_hosts=HOSTS,
        allowed_paths=PATHS,
        max_bytes=5_000_000,
        timeout=(10, 30),
        retries=3,
        retry_statuses={429, 500, 502, 503, 504},
    )


def weather_record(directory: Path, detection: dict, now: datetime, *, fetch=get_url, cache: bool = True) -> dict:
    url = weather_url(detection, now)
    base = {
        'status': 'unavailable',
        'model': weather_model(url),
        'source_url': url,
        'sha256': None,
        'retrieved_at': point_weather.iso(now),
        'grid_latitude': None,
        'grid_longitude': None,
        'error': None,
        'series': [],
    }
    try:
        if cache:
            result, metadata = point_weather.acquire(directory, url, detection, now, fetch)
        else:
            raw = fetch(url)
            result = point_weather.normalize(json.loads(raw), detection)
            metadata = {'sha256': hashlib.sha256(raw).hexdigest(), 'retrieved_at': point_weather.iso(now)}
    except (ValueError, KeyError, TypeError, OSError) as exc:
        return {**base, 'error': str(exc)[:240], 'sha256': getattr(exc, 'weather_sha256', None)}
    keep = ('status', 'grid_latitude', 'grid_longitude', 'error', 'series')
    return {**base, **{key: result[key] for key in keep}, **{k: metadata[k] for k in ('sha256', 'retrieved_at')}}


@dataclass
class Mask:
    year: int
    geometry_utm: Any
    extent_utm: Any
    meta: dict
    to_utm: Callable = Transformer.from_crs(4326, 32722, always_xy=True).transform


def silviculture_record(mask: Mask | None, detection: dict) -> dict:
    if mask is None:
        return {'distance_m': None, 'inside_sampled_mask': None, 'reason': 'Máscara MapBiomas indisponível.'}
    point = Point(*mask.to_utm(detection['longitude'], detection['latitude']))
    distance = mask.geometry_utm.distance(point)
    if distance >= mask.extent_utm.boundary.distance(point):
        return {
            'distance_m': None,
            'inside_sampled_mask': mask.geometry_utm.covers(point),
            'reason': 'Plantio mais próximo pode estar além da borda do recorte.',
        }
    return {'distance_m': round(distance, 1), 'inside_sampled_mask': mask.geometry_utm.covers(point), 'reason': None}


def load_mask(root: Path, year: int) -> Mask | None:
    """MapBiomas class 9 of ``year``. 2025 reuses the published full mask, others are sampled."""
    snapshot = json.loads((root / 'public/study/ms-2025.json').read_text(encoding='utf8'))
    region = unary_union([shape(m['geometry']) for m in snapshot['municipalities']])
    to_utm = Transformer.from_crs(3857, 32722, always_xy=True).transform
    published = json.loads((root / 'public/silviculture/manifest.json').read_text(encoding='utf8'))
    if year == published['year']:
        path = root / 'research/data/silviculture' / f'mask-{published["geometry_sha256"]}.geojson'
        content = path.read_bytes()
        if hashlib.sha256(content).hexdigest() != published['geometry_sha256']:
            raise ValueError('Máscara local diverge do manifesto publicado')
        to_utm_wgs = Transformer.from_crs(4326, 32722, always_xy=True).transform
        geometry = transform(to_utm_wgs, shape(json.loads(content)['features'][0]['geometry']))
        west, south, east, north = region.bounds
        extent = transform(to_utm_wgs, box(west - 0.12, south - 0.12, east + 0.12, north + 0.12))
        meta = {
            'source_url': published['source_url'],
            'geometry_sha256': published['geometry_sha256'],
            'tiles_sha256': hashlib.sha256(json.dumps(published['tiles'], sort_keys=True).encode()).hexdigest(),
            'sample_resolution_m_approx': published['sample_resolution_m_approx'],
        }
        return Mask(year=year, geometry_utm=geometry, extent_utm=extent, meta=meta)
    # Raster libraries are only needed to sample a new year (uv run --with rasterio --with pillow).
    from . import silviculture

    sampled = silviculture.sample_mask(root, year, region)
    affine, pixel, rows_cols = sampled['affine'], sampled['pixel'], sampled['mask_shape']
    extent = box(affine.c, affine.f - rows_cols[0] * pixel, affine.c + rows_cols[1] * pixel, affine.f)
    tiles = sorted(sampled['tiles'], key=lambda t: (t['x'], t['y']))
    meta = {
        'source_url': sampled['api'],
        'geometry_sha256': hashlib.sha256(sampled['mercator'].wkb).hexdigest(),
        'tiles_sha256': hashlib.sha256(json.dumps([t['sha256'] for t in tiles]).encode()).hexdigest(),
        'sample_resolution_m_approx': sampled['sample_resolution_m_approx'],
    }
    return Mask(
        year=year,
        geometry_utm=transform(to_utm, sampled['mercator']),
        extent_utm=transform(to_utm, extent),
        meta=meta,
    )


def _strip(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != 'sha256'}


def digest(doc: dict) -> str:
    return hashlib.sha256(json.dumps(_strip(doc), sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def digest_ok(doc: dict) -> bool:
    return doc.get('sha256') == digest(doc)


def _paths(root: Path, year: int) -> tuple[Path, Path, Path, str]:
    if year == CURRENT_YEAR:
        folder = root / RUNTIME_DIR
        return (
            folder / f'inpe-{year}.json',
            folder / f'weather-{year}.json',
            folder / 'weather-manifest.json',
            '/runtime',
        )
    folder = root / YEARS_DIR
    return folder / f'ms-{year}.json', folder / f'weather-{year}.json', folder / 'weather-manifest.json', '/study/years'


def build_year(root: Path, year: int, *, now: datetime | None = None, fetch=get_url, load_mask=load_mask) -> dict:
    root = Path(root)
    now = now or datetime.now(UTC)
    slice_path, output, manifest_path, url_base = _paths(root, year)
    slice_ = json.loads(slice_path.read_text(encoding='utf8'))
    if slice_.get('year') != year:
        raise ValueError(f'Recorte de outro ano em {slice_path.name}')
    try:
        mask = load_mask(root, mask_year(year))
        mask_error = None
    except (ValueError, KeyError, OSError) as exc:
        mask, mask_error = None, str(exc)[:240]
    directory = root / CACHE / 'weather'
    records = []
    for detection in sorted(slice_['detections'], key=lambda d: d['id']):
        item = point_weather.identity(detection)
        records.append(
            {
                **item,
                'weather': weather_record(directory, detection, now, fetch=fetch),
                'silviculture': silviculture_record(mask, detection),
            }
        )
    silvi = {
        'status': 'available' if mask else 'unavailable',
        'mask_year': mask_year(year),
        'collection': 11,
        'class_code': 9,
        'render_zoom': RENDER_ZOOM,
        'error': None if mask else mask_error or 'Máscara MapBiomas indisponível.',
        **(mask.meta if mask else {}),
    }
    doc = {
        'schema_version': SCHEMA,
        'year': year,
        'data_origin': 'external',
        'kind': 'model_estimate',
        'model_input': False,
        'comparable_across_years': False,
        'generated_at': point_weather.iso(now),
        'slice_sha256': slice_['sha256'],
        'caveat': CAVEAT,
        'silviculture': silvi,
        'records': records,
    }
    doc['sha256'] = digest(doc)
    content = json.dumps(doc, ensure_ascii=False, separators=(',', ':')).encode()
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_bytes(content)
    manifest = (
        json.loads(manifest_path.read_text(encoding='utf8'))
        if manifest_path.exists()
        else {'schema_version': 'foresttwin.year-context-manifest.v1', 'years': {}}
    )
    manifest['years'][str(year)] = {
        'url': f'{url_base}/weather-{year}.json',
        'sha256': hashlib.sha256(content).hexdigest(),
        'slice_sha256': slice_['sha256'],
        'generated_at': doc['generated_at'],
    }
    manifest['years'] = dict(sorted(manifest['years'].items()))
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf8')
    return doc


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, default=Path.cwd())
    parser.add_argument('--year', type=int, action='append', help='default: the current year only')
    parser.add_argument('--all', action='store_true', help='2021-2024 and the current year')
    args = parser.parse_args(argv)
    years = [*CLOSED_YEARS, CURRENT_YEAR] if args.all else args.year or [CURRENT_YEAR]
    for year in years:
        doc = build_year(args.repo_root, year)
        statuses = {
            s: sum(r['weather']['status'] == s for r in doc['records']) for s in ('available', 'partial', 'unavailable')
        }
        models = {m: sum(r['weather']['model'] == m for r in doc['records']) for m in ('era5', 'gfs_global')}
        print(
            json.dumps(
                {
                    'year': year,
                    'records': len(doc['records']),
                    'weather': statuses,
                    'models': models,
                    'silviculture': doc['silviculture']['status'],
                }
            ),
            flush=True,
        )
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
