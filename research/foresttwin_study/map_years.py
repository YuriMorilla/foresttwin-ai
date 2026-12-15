"""Yearly slices of INPE reference-satellite detections for the Map area (ADR 0014).

These files are for looking at the past on the map. They are never model inputs:
2021–2022 train, 2023 validates, 2024 is audited and excluded, 2025 is the test
year, and the current year sits outside the protocol. Every point keeps the hash
of the file it came from and the time that file was obtained.

* Closed years (2021–2024) come from the annual reference archive
  ``anual/Brasil_sat_ref/focos_br_ref_<year>.zip`` (versioned in ``public/study/years``).
* The current year comes from the all-satellite monthly files plus the daily files
  after the last monthly day, filtered to the reference satellite AQUA_M-T in Mato
  Grosso do Sul (``public/runtime/inpe-<year>.json``, ignored by Git). INPE may
  revise these files until the annual archive is published, so the year is marked
  ``partial_provisional``.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import math
from collections.abc import Callable, Iterable, Sequence
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from .contracts import Detection, RawAsset, SourceSpec
from .export import _utc, atomic_json, content_hash
from .geography import assign_detections, load_ms_municipalities
from .http import HTTPStatusError, fetch_bytes
from .observations import parse_inpe_archive
from .runtime_paths import RUNTIME_DIR
from .sources import fetch_source

SCHEMA = 'foresttwin.study-year.v1'
REFERENCE = 'AQUA_M-T'
HOST = 'dataserver-coids.inpe.br'
BASE = f'https://{HOST}/queimadas/queimadas/focos/csv'
ROLES = {2021: 'training', 2022: 'training', 2023: 'validation', 2024: 'excluded', 2025: 'test'}
ARCHIVE_YEARS = (2021, 2022, 2023, 2024)
REQUIRED = ('id', 'lat', 'lon', 'data_hora_gmt', 'satelite', 'municipio', 'estado')
MS = {'MATO GROSSO DO SUL', 'MS'}
MAX_CSV_BYTES = 400_000_000
# INPE keeps revising a monthly file for a while after the month ends.
SETTLE_DAYS = 45
IBGE_2023 = SourceSpec(
    'ibge-ms-2023',
    'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2023/UFs/MS/MS_Municipios_2023.zip',
    100_000_000,
)
YEARS_DIR = Path('public/study/years')
CACHE_DIR = Path('research/data/inpe-current')


def role_for(year: int) -> str:
    return ROLES.get(year, 'outside_protocol')


def monthly_url(year: int, month: int) -> str:
    return f'{BASE}/mensal/Brasil/focos_mensal_br_{year}{month:02d}.csv'


def daily_url(day: date) -> str:
    return f'{BASE}/diario/Brasil/focos_diario_br_{day:%Y%m%d}.csv'


def monthly_urls(today: date) -> list[str]:
    return [monthly_url(today.year, month) for month in range(1, today.month + 1)]


def daily_urls(*, last_covered: date | None, today: date) -> list[str]:
    start = (last_covered + timedelta(days=1)) if last_covered else date(today.year, today.month, 1)
    days = []
    while start <= today:
        days.append(daily_url(start))
        start += timedelta(days=1)
    return days


def month_is_settled(year: int, month: int, *, retrieved_at: datetime, now: datetime) -> bool:
    """A cached month is reused once it was retrieved SETTLE_DAYS after the month ended."""
    end = date(year + (month == 12), month % 12 + 1, 1)
    settled = datetime(end.year, end.month, end.day, tzinfo=UTC) + timedelta(days=SETTLE_DAYS)
    return retrieved_at >= settled and now >= settled


def parse_all_satellite_csv(payload: bytes, sha256: str, *, year: int) -> tuple[list[Detection], dict]:
    """Reference-satellite rows in MS from an INPE all-satellite CSV (monthly or daily)."""
    try:
        text = payload.decode('utf-8-sig')
    except UnicodeDecodeError:
        text = payload.decode('latin-1')
    reader = csv.DictReader(io.StringIO(text, newline=''), strict=True)
    columns = tuple(name.strip() for name in reader.fieldnames or ())
    if not set(REQUIRED).issubset(columns):
        raise ValueError(f'Unexpected INPE all-satellite schema: {columns!r}')
    found: dict[str, Detection] = {}
    total = kept = duplicates = 0
    for row in reader:
        total += 1
        if (row.get('satelite') or '').strip() != REFERENCE:
            continue
        if (row.get('estado') or '').strip().upper() not in MS:
            continue
        kept += 1
        latitude, longitude = float(row['lat']), float(row['lon'])
        if not (math.isfinite(latitude) and math.isfinite(longitude)):
            raise ValueError(f'Invalid coordinate at line {reader.line_num}')
        observed = datetime.fromisoformat(row['data_hora_gmt'].strip()).replace(tzinfo=UTC)
        if observed.year != year:
            raise ValueError(f'Row from year {observed.year} in a {year} file (line {reader.line_num})')
        item = Detection(row['id'].strip(), observed, latitude, longitude, row['municipio'].strip(), year, sha256)
        if item.id in found:
            duplicates += 1
            continue
        found[item.id] = item
    result = sorted(found.values(), key=lambda d: (d.observed_at, d.id))
    audit = {'total_rows': total, 'reference_ms_rows': kept, 'accepted_rows': len(result), 'duplicate_rows': duplicates}
    return result, audit


def _strip_digest(doc: dict) -> dict:
    return {key: value for key, value in doc.items() if key != 'sha256'}


def digest_ok(doc: dict) -> bool:
    return doc.get('sha256') == content_hash(_strip_digest(doc))


def year_document(
    year: int,
    detections: Iterable[Detection],
    municipalities_2023,
    region_ids: set[str],
    sources: Sequence[dict],
    *,
    coverage_through: date,
    as_of: datetime,
) -> dict:
    """One year of region points; each point names the file it came from."""
    by_sha = {source['sha256']: source for source in sources}
    items = list(detections)
    for item in items:
        if item.asset_sha256 not in by_sha:
            raise ValueError(f'Detection {item.id} has no listed source')
        if item.observed_at.year != year:
            raise ValueError(f'Detection {item.id} is not from {year}')
    assignments, _ = assign_detections(items, municipalities_2023)
    points = []
    seen = set()
    for row in assignments.sort_values(['observed_at', 'id']).itertuples(index=False):
        if row.municipality_code not in region_ids:
            continue
        if row.id in seen:
            continue
        seen.add(row.id)
        source = by_sha[row.asset_sha256]
        obtained = _utc(source['retrieved_at'])
        points.append(
            {
                'id': row.id,
                'kind': 'orbital_unconfirmed',
                'data_origin': 'external',
                'source_id': source['id'],
                'asset_sha256': row.asset_sha256,
                'observed_at': _utc(row.observed_at),
                'available_at': obtained,
                'ingested_at': obtained,
                'latitude': row.latitude,
                'longitude': row.longitude,
                'municipality_code': row.municipality_code,
                'geometry_version': '2023',
                'source_municipality': row.source_municipality,
                'source_disagreement': bool(row.source_disagreement),
                'on_boundary': bool(row.on_boundary),
            }
        )
    complete = coverage_through == date(year, 12, 31) and year in ROLES
    doc = {
        'schema_version': SCHEMA,
        'year': year,
        'status': 'complete' if complete else 'partial_provisional',
        'role': role_for(year),
        'reference_satellite': REFERENCE,
        'region_ids': sorted(region_ids),
        'coverage': {'from': f'{year}-01-01', 'through': coverage_through.isoformat()},
        'as_of': _utc(as_of),
        'model_input': False,
        'sources': [
            {
                'id': source['id'],
                'kind': source['kind'],
                'url': source['url'],
                'sha256': source['sha256'],
                'retrieved_at': _utc(source['retrieved_at']),
                'attribution': 'INPE · Programa Queimadas',
            }
            for source in sources
        ],
        'detections': points,
    }
    doc['sha256'] = content_hash(_strip_digest(doc))
    return doc


def _region(repo: Path) -> set[str]:
    snapshot = json.loads((repo / 'public/study/ms-2025.json').read_text(encoding='utf-8'))
    return {item['code'] for item in snapshot['municipalities']}


def _cached_asset(raw_root: Path, spec: SourceSpec, fetcher: Callable) -> RawAsset:
    """Reuse the first stored copy of a source key; fetch only if it is missing."""
    manifest = raw_root / 'manifest.jsonl'
    if manifest.exists():
        for line in manifest.read_text(encoding='utf-8').splitlines():
            entry = json.loads(line)
            path = raw_root / entry['sha256'] / 'original.zip'
            if entry['key'] == spec.key and entry['source_url'] == spec.url and path.exists():
                return RawAsset(
                    entry['key'],
                    entry['sha256'],
                    path,
                    datetime.fromisoformat(entry['retrieved_at']),
                    entry['source_url'],
                    entry['http_metadata'],
                )
    return fetcher(spec, raw_root)


def build_archive_years(
    repo: Path, years: Sequence[int] = ARCHIVE_YEARS, *, fetcher: Callable = fetch_source
) -> list[Path]:
    """Closed years from the annual reference archives, versioned in public/study/years."""
    repo = Path(repo).resolve()
    raw_root = repo / 'research/data/raw'
    region = _region(repo)
    municipalities = load_ms_municipalities(_cached_asset(raw_root, IBGE_2023, fetcher), '2023')
    written = []
    for year in years:
        spec = SourceSpec(f'inpe-ref-{year}', f'{BASE}/anual/Brasil_sat_ref/focos_br_ref_{year}.zip', 100_000_000)
        asset = _cached_asset(raw_root, spec, fetcher)
        detections, _ = parse_inpe_archive(asset)
        if any(item.source_year != year for item in detections):
            raise ValueError(f'Annual archive {year} contains another year')
        source = {
            'id': spec.key,
            'kind': 'annual',
            'url': spec.url,
            'sha256': asset.sha256,
            'retrieved_at': asset.retrieved_at,
        }
        doc = year_document(
            year,
            detections,
            municipalities,
            region,
            [source],
            coverage_through=date(year, 12, 31),
            as_of=asset.retrieved_at,
        )
        output = repo / YEARS_DIR / f'ms-{year}.json'
        atomic_json(doc, output)
        written.append(output)
    return written


def _fetch_csv(url: str, fetch: Callable) -> bytes | None:
    try:
        return fetch(url, allowed_hosts={HOST}, max_bytes=MAX_CSV_BYTES, timeout=(20, 600), retries=2)
    except HTTPStatusError as error:
        if error.status == 404:
            return None
        raise


def _content_sha(payload: bytes) -> str:
    return hashlib.sha256(payload).hexdigest()


def build_current_year(
    repo: Path, *, now: datetime | None = None, fetch: Callable = fetch_bytes, fetcher: Callable = fetch_source
) -> Path:
    """The current year so far, published to public/runtime (ignored by Git)."""
    repo = Path(repo).resolve()
    now = now or datetime.now(UTC)
    today = now.date()
    year = today.year
    region = _region(repo)
    municipalities = load_ms_municipalities(_cached_asset(repo / 'research/data/raw', IBGE_2023, fetcher), '2023')
    cache = repo / CACHE_DIR
    cache.mkdir(parents=True, exist_ok=True)
    detections: list[Detection] = []
    sources: list[dict] = []
    last_covered: date | None = None

    def keep(kind: str, ident: str, url: str, payload: bytes, retrieved: datetime) -> list[Detection]:
        sha = _content_sha(payload)
        rows, _ = parse_all_satellite_csv(payload, sha, year=year)
        sources.append({'id': ident, 'kind': kind, 'url': url, 'sha256': sha, 'retrieved_at': retrieved})
        return rows

    for month in range(1, today.month + 1):
        url = monthly_url(year, month)
        ident = f'inpe-mensal-{year}{month:02d}'
        cached = cache / f'{year}{month:02d}.json'
        if cached.exists():
            entry = json.loads(cached.read_text(encoding='utf-8'))
            retrieved = datetime.fromisoformat(entry['retrieved_at'])
            if month_is_settled(year, month, retrieved_at=retrieved, now=now):
                rows = [
                    Detection(
                        r['id'],
                        datetime.fromisoformat(r['observed_at']),
                        r['latitude'],
                        r['longitude'],
                        r['source_municipality'],
                        year,
                        entry['sha256'],
                    )
                    for r in entry['rows']
                ]
                sources.append(
                    {'id': ident, 'kind': 'monthly', 'url': url, 'sha256': entry['sha256'], 'retrieved_at': retrieved}
                )
                detections.extend(rows)
                last_covered = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
                continue
        payload = _fetch_csv(url, fetch)
        if payload is None:
            continue
        retrieved = datetime.now(UTC) if now is None else now
        rows = keep('monthly', ident, url, payload, retrieved)
        atomic_json(
            {
                'url': url,
                'sha256': sources[-1]['sha256'],
                'retrieved_at': retrieved.isoformat(),
                'rows': [
                    {
                        'id': r.id,
                        'observed_at': r.observed_at.isoformat(),
                        'latitude': r.latitude,
                        'longitude': r.longitude,
                        'source_municipality': r.source_municipality,
                    }
                    for r in rows
                ],
            },
            cached,
        )
        detections.extend(rows)
        days = _covered_days(payload)
        month_end = date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
        last_covered = max(days) if days and month == today.month else month_end
    for url in daily_urls(last_covered=last_covered, today=today):
        payload = _fetch_csv(url, fetch)
        if payload is None:
            continue
        retrieved = datetime.now(UTC) if now is None else now
        day = datetime.strptime(url.rsplit('_', 1)[1][:8], '%Y%m%d').date()
        detections.extend(keep('daily', f'inpe-diario-{day:%Y%m%d}', url, payload, retrieved))
        last_covered = day
    if last_covered is None:
        raise RuntimeError(f'No INPE files available for {year} yet')
    # Same focus id can appear in a monthly and a daily file; keep the first (monthly) copy.
    unique: dict[str, Detection] = {}
    for item in detections:
        unique.setdefault(item.id, item)
    doc = year_document(
        year,
        list(unique.values()),
        municipalities,
        region,
        sources,
        coverage_through=last_covered,
        as_of=now,
    )
    output = repo / RUNTIME_DIR / f'inpe-{year}.json'
    atomic_json(doc, output)
    return output


def _covered_days(payload: bytes) -> list[date]:
    text = payload.decode('utf-8-sig', errors='replace')
    reader = csv.DictReader(io.StringIO(text, newline=''))
    return sorted({date.fromisoformat(row['data_hora_gmt'].strip()[:10]) for row in reader if row.get('data_hora_gmt')})


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    parser.add_argument('--archive', action='store_true', help='rebuild the closed years 2021–2024')
    args = parser.parse_args(argv)
    if args.archive:
        for path in build_archive_years(args.repo_root):
            doc = json.loads(path.read_text(encoding='utf-8'))
            print(f'{doc["year"]}: {len(doc["detections"])} detecções · {path}')
    else:
        path = build_current_year(args.repo_root)
        doc = json.loads(path.read_text(encoding='utf-8'))
        print(f'{doc["year"]} até {doc["coverage"]["through"]}: {len(doc["detections"])} detecções · {path}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
