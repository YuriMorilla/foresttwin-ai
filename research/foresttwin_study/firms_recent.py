"""VIIRS 375 m detections from NASA FIRMS for the map layer (ADR 0015).

The last five days (the area API's maximum) from both VIIRS satellites, kept as
separate sources and as unconfirmed orbital detections. The layer is context on
the map: it never joins the INPE reference series and is not a model input.

The MAP_KEY is read only from ``FIRMS_MAP_KEY``; the published file names the
URL with a ``<MAP_KEY>`` placeholder and errors never include the real URL.
Without a key, or when a request fails, the source is marked unavailable and no
point is invented.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections.abc import Callable, Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .cells.firms import SOURCES, FirmsUnavailable, fetch_firms_payload, firms_url, parse_firms
from .export import _utc, atomic_json, content_hash
from .http import fetch_bytes
from .runtime_paths import RUNTIME_DIR

SCHEMA = 'foresttwin.firms-viirs.v1'
DAYS = 5
OUTPUT = RUNTIME_DIR / 'firms-viirs.json'
PRODUCTS = ('VIIRS_SNPP_NRT', 'VIIRS_NOAA20_NRT')
LABELS = {'VIIRS_SNPP_NRT': 'Suomi NPP', 'VIIRS_NOAA20_NRT': 'NOAA-20'}
# Margin around the region bounds so border pixels are fetched, then kept or dropped by polygon.
MARGIN_DEG = 0.05

Assign = Callable[[Sequence[tuple[float, float]]], Sequence[str | None]]


def window_start(now: datetime, *, days: int = DAYS) -> date:
    if not 1 <= days <= DAYS:
        raise ValueError('FIRMS area API accepts 1 to 5 days')
    return now.astimezone(UTC).date() - timedelta(days=days - 1)


def _strip_digest(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != 'sha256'}


def digest_ok(doc: dict) -> bool:
    return doc.get('sha256') == content_hash(_strip_digest(doc))


def firms_document(
    payloads: Mapping[str, bytes],
    failures: Mapping[str, str],
    *,
    assign: Assign,
    region_ids: set[str],
    bbox: tuple[float, float, float, float],
    now: datetime,
) -> dict:
    """Region points from each product that answered; failed products are listed as unavailable."""
    start = window_start(now)
    retrieved = _utc(now)
    sources = []
    rows: list[dict] = []
    for product in PRODUCTS:
        url = firms_url('<MAP_KEY>', product, bbox, DAYS, start.isoformat())
        base = {
            'id': SOURCES[product],
            'product': product,
            'satellite': LABELS[product],
            'url': url,
            'retrieved_at': retrieved,
            'attribution': 'NASA FIRMS · VIIRS 375 m (NRT)',
        }
        if product in payloads:
            payload = payloads[product]
            parsed = parse_firms(payload, product)
            sources.append(
                {
                    **base,
                    'status': 'ok',
                    'reason': None,
                    'sha256': hashlib.sha256(payload).hexdigest(),
                    'rows': len(parsed),
                }
            )
            rows.extend(parsed)
        else:
            reason = failures.get(product, 'não consultada')
            sources.append({**base, 'status': 'unavailable', 'reason': reason, 'sha256': None, 'rows': 0})
    codes = assign([(row['latitude'], row['longitude']) for row in rows]) if rows else []
    points = []
    seen = set()
    for row, code in zip(rows, codes, strict=True):
        if code not in region_ids:
            continue
        ident = f'{row["source_id"]}:{row["observed_at"]}:{row["latitude"]:.5f}:{row["longitude"]:.5f}'
        if ident in seen:
            continue
        seen.add(ident)
        points.append(
            {
                'id': ident,
                'kind': 'orbital_unconfirmed',
                'data_origin': 'external',
                'source_id': row['source_id'],
                'observed_at': row['observed_at'],
                'available_at': retrieved,
                'latitude': row['latitude'],
                'longitude': row['longitude'],
                'municipality_code': code,
                'confidence': row['confidence'],
                'frp_mw': row['frp_mw'],
            }
        )
    points.sort(key=lambda p: (p['observed_at'], p['id']))
    doc = {
        'schema_version': SCHEMA,
        'as_of': retrieved,
        'window': {'days': DAYS, 'from': start.isoformat(), 'through': now.astimezone(UTC).date().isoformat()},
        'region_ids': sorted(region_ids),
        'model_input': False,
        'sources': sources,
        'detections': points,
    }
    doc['sha256'] = content_hash(_strip_digest(doc))
    return doc


def collect(
    *,
    assign: Assign,
    region_ids: set[str],
    bbox: tuple[float, float, float, float],
    now: datetime | None = None,
    fetch: Callable = fetch_bytes,
) -> dict:
    now = now or datetime.now(UTC).replace(microsecond=0)
    start = window_start(now).isoformat()
    payloads: dict[str, bytes] = {}
    failures: dict[str, str] = {}
    for product in PRODUCTS:
        try:
            payloads[product] = fetch_firms_payload(bbox, start, days=DAYS, source=product, fetch=fetch)
        except FirmsUnavailable as exc:
            failures[product] = str(exc)
    return firms_document(payloads, failures, assign=assign, region_ids=region_ids, bbox=bbox, now=now)


def _region(repo: Path):
    """Region codes, bounds and a point-in-polygon assigner from the published 2025 geography."""
    from shapely.geometry import Point, shape
    from shapely.strtree import STRtree

    snapshot = json.loads((repo / 'public/study/ms-2025.json').read_text(encoding='utf-8'))
    shapes = [(item['code'], shape(item['geometry'])) for item in snapshot['municipalities']]
    tree = STRtree([geometry for _, geometry in shapes])
    west = min(g.bounds[0] for _, g in shapes) - MARGIN_DEG
    south = min(g.bounds[1] for _, g in shapes) - MARGIN_DEG
    east = max(g.bounds[2] for _, g in shapes) + MARGIN_DEG
    north = max(g.bounds[3] for _, g in shapes) + MARGIN_DEG

    def assign(points: Sequence[tuple[float, float]]) -> list[str | None]:
        codes: list[str | None] = []
        for lat, lon in points:
            point = Point(lon, lat)
            hits = [int(i) for i in tree.query(point, predicate='intersects')]
            codes.append(shapes[min(hits)][0] if hits else None)
        return codes

    bbox = (round(west, 4), round(south, 4), round(east, 4), round(north, 4))
    return {code for code, _ in shapes}, bbox, assign


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    args = parser.parse_args(argv)
    repo = args.repo_root.resolve()
    region_ids, bbox, assign = _region(repo)
    doc = collect(assign=assign, region_ids=region_ids, bbox=bbox)
    atomic_json(doc, repo / OUTPUT)
    for source in doc['sources']:
        state = f'{source["rows"]} linhas na área' if source['status'] == 'ok' else source['reason']
        print(f'{source["satellite"]}: {state}')
    print(f'{len(doc["detections"])} focos VIIRS nos municípios · {repo / OUTPUT}')
    unavailable = all(source['status'] != 'ok' for source in doc['sources'])
    return 1 if unavailable else 0


if __name__ == '__main__':
    raise SystemExit(main())
