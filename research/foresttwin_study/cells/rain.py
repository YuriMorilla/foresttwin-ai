"""Daily rain from the ERA5 reanalysis via the Open-Meteo archive API.

The phase-2 request named CHIRPS or ERA5-Land. Open-Meteo returns no
precipitation for ``era5_land`` (every value null, checked 2026-12-15) and
CHIRPS ships only as global daily rasters, so the study uses ERA5 (0.25°),
the same reanalysis family. It is a model reanalysis, not a rain-gauge
observation: the UI labels it "estimativa de modelo". Nodes are sampled on a coarse grid (default 0.5°) to
stay inside the free API budget; 7- and 30-day totals are smooth at that scale.
The archive lags real time by about five days, so features use rain only up to
``RAIN_LAG_DAYS`` before the forecast day, in training and live alike.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import urlencode

import numpy as np
import pandas as pd

from ..http import fetch_bytes

HOST = 'archive-api.open-meteo.com'
DEFAULT_SPACING_DEG = 0.5
TIMEZONE = 'America/Campo_Grande'
MODEL = 'era5'
MIN_KNOWN_SHARE = 0.5  # a node with fewer known days than this is a broken request, not a gap


def rain_nodes(grid: pd.DataFrame, spacing: float = DEFAULT_SPACING_DEG):
    """Nearest coarse node for each cell centre; returns (nodes, node index per cell)."""
    lat = np.round(grid['lat'].to_numpy() / spacing) * spacing
    lon = np.round(grid['lon'].to_numpy() / spacing) * spacing
    ids = np.array([f'{a:.2f},{o:.2f}' for a, o in zip(lat, lon)])
    unique, assignment = np.unique(ids, return_inverse=True)
    first = {i: k for k, i in reversed(list(enumerate(ids)))}
    nodes = pd.DataFrame(
        {'node_id': unique, 'lat': [lat[first[u]] for u in unique], 'lon': [lon[first[u]] for u in unique]}
    )
    return nodes, assignment


def archive_url(points: list[tuple[float, float]], start: str, end: str) -> str:
    query = urlencode(
        {
            'latitude': ','.join(f'{p[0]:.1f}' for p in points),
            'longitude': ','.join(f'{p[1]:.1f}' for p in points),
            'start_date': start,
            'end_date': end,
            'daily': 'precipitation_sum',
            'models': MODEL,
            'timezone': TIMEZONE,
        }
    )
    return f'https://{HOST}/v1/archive?{query}'


def normalize(payloads: list[dict], node_ids: list[str]) -> pd.DataFrame:
    columns = {}
    index = None
    for body, node in zip(payloads, node_ids, strict=True):
        if body.get('daily_units', {}).get('precipitation_sum') != 'mm':
            raise ValueError('Unexpected precipitation unit')
        days = pd.DatetimeIndex(pd.to_datetime(body['daily']['time']))
        values = np.array([np.nan if v is None else float(v) for v in body['daily']['precipitation_sum']])
        known = values[~np.isnan(values)]
        if known.size and (known.min() < 0 or known.max() > 500):
            raise ValueError('Precipitation out of range')
        if len(values) >= 30 and np.mean(~np.isnan(values)) < MIN_KNOWN_SHARE:
            raise ValueError(f'Rain node {node} came back mostly empty: wrong model or variable?')
        index = days if index is None else index
        if not days.equals(index):
            raise ValueError('Nodes returned different days')
        columns[node] = values
    return pd.DataFrame(columns, index=index)


def fetch_rain(
    cache: Path,
    nodes: pd.DataFrame,
    start: str,
    end: str,
    *,
    batch: int = 10,
    fetch: Callable[..., bytes] = fetch_bytes,
):
    """Daily rain (rows = local days, columns = node ids) and the raw source records."""
    cache = Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    frames, sources = [], []
    for i in range(0, len(nodes), batch):
        part = nodes.iloc[i : i + batch]
        url = archive_url(list(zip(part.lat, part.lon)), start, end)
        key = hashlib.sha256(url.encode()).hexdigest()
        meta_path = cache / f'{key}.json'
        if meta_path.exists():
            meta = json.loads(meta_path.read_text(encoding='utf8'))
            raw = (cache / f'{meta["sha256"]}.raw.json').read_bytes()
            if hashlib.sha256(raw).hexdigest() != meta['sha256']:
                raise ValueError('Cached rain payload hash mismatch')
        else:
            raw = fetch(url, allowed_hosts=frozenset({HOST}), max_bytes=50_000_000, timeout=(15.0, 180.0), retries=3)
            digest = hashlib.sha256(raw).hexdigest()
            (cache / f'{digest}.raw.json').write_bytes(raw)
            meta = {
                'url': url,
                'sha256': digest,
                'retrieved_at': datetime.now(UTC).isoformat(),
                'source': 'ERA5 (Open-Meteo archive)',
            }
            meta_path.write_text(json.dumps(meta), encoding='utf8')
        body = json.loads(raw)
        frames.append(normalize(body if isinstance(body, list) else [body], part.node_id.tolist()))
        sources.append(meta)
    return pd.concat(frames, axis=1), sources
