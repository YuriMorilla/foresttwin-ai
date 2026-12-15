"""NASA FIRMS VIIRS 375 m active-fire detections: a separate, optional source.

The area API needs a free MAP_KEY. It is read only from the ``FIRMS_MAP_KEY``
environment variable, never stored, logged or written into errors or artifacts.
Without it the source is reported as unavailable and nothing downstream invents
values. FIRMS rows are orbital detections, as unconfirmed as INPE's, and stay
under their own ``source_id``; they never merge into the INPE reference series.
"""

from __future__ import annotations

import csv
import io
import os
from datetime import datetime

from ..http import fetch_bytes

FIRMS_HOST = 'firms.modaps.eosdis.nasa.gov'
SOURCES = {'VIIRS_SNPP_NRT': 'firms-viirs-snpp-375m', 'VIIRS_NOAA20_NRT': 'firms-viirs-noaa20-375m'}


class FirmsUnavailable(RuntimeError):
    pass


def firms_url(key: str, source: str, bbox_wsen, days: int, date: str) -> str:
    area = ','.join(f'{v:g}' for v in bbox_wsen)
    return f'https://{FIRMS_HOST}/api/area/csv/{key}/{source}/{area}/{days}/{date}'


def parse_firms(payload: bytes, source: str) -> list[dict]:
    rows = []
    for row in csv.DictReader(io.StringIO(payload.decode('utf8'))):
        observed = datetime.strptime(f'{row["acq_date"]} {int(row["acq_time"]):04d}', '%Y-%m-%d %H%M')
        rows.append(
            {
                'source_id': SOURCES[source],
                'kind': 'orbital_unconfirmed',
                'observed_at': observed.strftime('%Y-%m-%dT%H:%M:00Z'),
                'latitude': float(row['latitude']),
                'longitude': float(row['longitude']),
                'confidence': row.get('confidence'),
                'frp_mw': float(row['frp']) if row.get('frp') else None,
            }
        )
    return rows


def fetch_firms(bbox_wsen, date: str, *, days: int = 1, source: str = 'VIIRS_SNPP_NRT', fetch=fetch_bytes):
    return parse_firms(fetch_firms_payload(bbox_wsen, date, days=days, source=source, fetch=fetch), source)


def fetch_firms_payload(
    bbox_wsen, date: str, *, days: int = 1, source: str = 'VIIRS_SNPP_NRT', fetch=fetch_bytes
) -> bytes:
    """The raw CSV, so callers can hash exactly what FIRMS sent."""
    key = os.environ.get('FIRMS_MAP_KEY', '').strip()
    if not key:
        raise FirmsUnavailable('FIRMS_MAP_KEY não definida: fonte VIIRS indisponível')
    if not 1 <= days <= 5:
        raise ValueError('FIRMS area API accepts 1 to 5 days')
    try:
        payload = fetch(
            firms_url(key, source, bbox_wsen, days, date),
            allowed_hosts=frozenset({FIRMS_HOST}),
            max_bytes=50_000_000,
            timeout=(15.0, 120.0),
            retries=2,
        )
    except Exception as exc:  # never echo the URL: it carries the key
        raise FirmsUnavailable(f'FIRMS request failed ({type(exc).__name__})') from None
    if payload.lstrip().lower().startswith(b'invalid'):
        raise FirmsUnavailable('FIRMS rejected the key or the request')
    return payload
