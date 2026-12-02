"""Preserved GFS context at orbital coordinates, never a station observation.

The archive stitches model runs; it does not prove historical availability at
the passage. This descriptive context is not used to refit a fire model.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import hashlib
import json
import math
from pathlib import Path
import shutil
import subprocess
import threading
import time
from urllib.parse import urlencode, urlsplit
from uuid import uuid4

from pyproj import Geod


SCHEMA = 'foresttwin.detection-weather.v1'
MODEL = 'gfs_global'
HOSTS = {'api.open-meteo.com', 'historical-forecast-api.open-meteo.com'}
FIELDS = {'temperature_2m': ('temperature_c', '°C', -90, 65),
          'relative_humidity_2m': ('humidity_pct', '%', 0, 100),
          'wind_speed_10m': ('wind_kmh', 'km/h', 0, 540),
          'wind_direction_10m': ('wind_direction_deg', '°', 0, 360),
          'precipitation': ('precipitation_mm', 'mm', 0, 1000)}
AUDIT_LOCK = threading.Lock()
REQUEST_LOCKS = tuple(threading.Lock() for _ in range(32))
GEOD = Geod(ellps='WGS84')


def iso(value):
    return value.astimezone(UTC).isoformat().replace('+00:00', 'Z')


def utc(value, *, allow_naive=False):
    if not isinstance(value, str):
        raise ValueError('Horário deve ser ISO8601')
    parsed = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if parsed.tzinfo is None:
        if not allow_naive:
            raise ValueError('Horário sem fuso UTC')
        parsed = parsed.replace(tzinfo=UTC)
    if parsed.utcoffset() != timedelta(0):
        raise ValueError('Horário deve estar em UTC')
    return parsed.astimezone(UTC)


def number(value, low, high):
    return type(value) in (int, float) and math.isfinite(value) and low <= value <= high


def identity(detection):
    if not isinstance(detection.get('id'), str) or not detection['id']:
        raise ValueError('Detecção sem identidade')
    if not number(detection.get('latitude'), -90, 90) or not number(detection.get('longitude'), -180, 180):
        raise ValueError('Coordenadas da detecção inválidas')
    observed = utc(detection['observed_at'])
    return {'detection_id': detection['id'], 'latitude': detection['latitude'],
            'longitude': detection['longitude'], 'observed_at': detection['observed_at'],
            'hour_at': iso(observed.replace(minute=0, second=0, microsecond=0))}


def source_url(detection, now):
    item = identity(detection)
    hour = utc(item['hour_at'])
    if utc(item['observed_at']) > now:
        raise ValueError('Passagem orbital futura')
    host = 'api.open-meteo.com' if now - utc(item['observed_at']) <= timedelta(days=5) else 'historical-forecast-api.open-meteo.com'
    return f'https://{host}/v1/forecast?' + urlencode({'latitude': item['latitude'],
        'longitude': item['longitude'], 'start_date': (hour - timedelta(hours=24)).date().isoformat(),
        'end_date': hour.date().isoformat(), 'hourly': ','.join(FIELDS), 'models': MODEL,
        'timezone': 'UTC', 'temperature_unit': 'celsius', 'wind_speed_unit': 'kmh',
        'precipitation_unit': 'mm'})


def normalize(payload, detection):
    """Validate units/locality and align exactly 25 hours without interpolation."""
    item = identity(detection)
    if not isinstance(payload, dict) or payload.get('utc_offset_seconds') != 0:
        raise ValueError('Resposta meteorológica sem tempo UTC')
    latitude, longitude = payload.get('latitude'), payload.get('longitude')
    if not number(latitude, -90, 90) or not number(longitude, -180, 180):
        raise ValueError('Coordenada da grade inválida')
    _, _, distance = GEOD.inv(item['longitude'], item['latitude'], longitude, latitude)
    # GFS uses grids, not point measurements. This generous spatial guard rejects
    # distant responses; exact requested point identity is also kept in the URL.
    if distance > 40_000:
        raise ValueError('Grade retornada a mais de 40 km do ponto solicitado')
    hourly, units = payload.get('hourly'), payload.get('hourly_units')
    if not isinstance(hourly, dict) or not isinstance(units, dict) or units.get('time') != 'iso8601':
        raise ValueError('Série horária/unidades ausentes')
    times = hourly.get('time')
    if not isinstance(times, list):
        raise ValueError('Série sem horas')
    for field, (_, unit, _, _) in FIELDS.items():
        if units.get(field) != unit or not isinstance(hourly.get(field), list) or len(hourly[field]) != len(times):
            raise ValueError(f'Unidade/comprimento inválido: {field}')
    by_hour = {}
    for index, text_at in enumerate(times):
        at = utc(text_at, allow_naive=True)
        if at.minute or at.second or at.microsecond or at in by_hour:
            raise ValueError('Horas duplicadas ou fora da grade horária')
        row = {'at': iso(at)}
        for field, (target, _, low, high) in FIELDS.items():
            value = hourly[field][index]
            if value is not None and not number(value, low, high):
                raise ValueError(f'Valor meteorológico inválido: {field}')
            row[target] = value
        by_hour[at] = row
    hour = utc(item['hour_at'])
    series = []
    for offset in range(-24, 1):
        at = hour + timedelta(hours=offset)
        series.append(by_hour.get(at, {'at': iso(at), **{target: None for target, *_ in FIELDS.values()}}))
    count = sum(value is not None for row in series for key, value in row.items() if key != 'at')
    status = 'available' if count == 125 else 'partial' if count else 'unavailable'
    return {**item, 'status': status, 'grid_latitude': latitude, 'grid_longitude': longitude,
            'error': None if count else 'Sem valores meteorológicos válidos na janela solicitada.', 'series': series}


class HTTPError(OSError):
    def __init__(self, status, payload=b''):
        super().__init__(f'Open-Meteo HTTP {status}')
        self.status = status
        self.payload = payload


def get_url(url):
    """Bounded HTTPS-only transport, without redirects; retry 429 twice."""
    parsed = urlsplit(url)
    if (parsed.scheme != 'https' or parsed.hostname not in HOSTS or parsed.path != '/v1/forecast'
            or parsed.username or parsed.password or parsed.port not in (None, 443) or parsed.fragment):
        raise ValueError('URL meteorológica fora da lista HTTPS permitida')
    for attempt in range(3):
        result = subprocess.run(['curl.exe', '--proto', '=https', '--max-redirs', '0',
            '--max-filesize', '5000000', '--connect-timeout', '10', '--max-time', '25',
            '--silent', '--show-error', '--write-out', '\n%{http_code}', url],
            capture_output=True, timeout=30)
        if result.returncode and shutil.which('pwsh'):
            result = subprocess.run(['pwsh', '-NoProfile', '-Command',
                "$ErrorActionPreference='Stop'; $u=[Console]::In.ReadToEnd(); "
                "$h=[Net.Http.HttpClientHandler]::new(); $h.AllowAutoRedirect=$false; "
                "$c=[Net.Http.HttpClient]::new($h); $c.Timeout=[TimeSpan]::FromSeconds(25); "
                "$r=$c.GetAsync($u,[Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult(); "
                "$s=$r.Content.ReadAsStreamAsync().GetAwaiter().GetResult(); $b=[byte[]]::new(65536); "
                "$m=[IO.MemoryStream]::new(); while(($n=$s.Read($b,0,$b.Length)) -gt 0){ "
                "if($m.Length+$n -gt 5000000){throw 'Resposta excede limite'}; $m.Write($b,0,$n) }; "
                "$o=[Console]::OpenStandardOutput(); $a=$m.ToArray(); $o.Write($a,0,$a.Length); "
                "$tail=[Text.Encoding]::UTF8.GetBytes([char]10+[string][int]$r.StatusCode); "
                "$o.Write($tail,0,$tail.Length); $s.Dispose(); $r.Dispose(); $c.Dispose()"],
                input=url.encode(), capture_output=True, timeout=30)
        result.check_returncode()
        body, _, code = result.stdout.rpartition(b'\n')
        if len(body) > 5_000_000 or not code.isdigit():
            raise ValueError('Resposta meteorológica inválida/excede limite')
        status = int(code)
        if status == 200:
            return body
        if status != 429 or attempt == 2:
            raise HTTPError(status, body)
        time.sleep(2 ** (attempt + 1))


def write_immutable(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        with path.open('xb') as file:
            file.write(content)
    except FileExistsError:
        if path.read_bytes() != content:
            raise ValueError('Evidência imutável divergente: ' + path.name)


def audit(directory, entry):
    directory.mkdir(parents=True, exist_ok=True)
    with AUDIT_LOCK, (directory / 'attempts.jsonl').open('a', encoding='utf8') as file:
        file.write(json.dumps(entry, ensure_ascii=False, allow_nan=False) + '\n')


def acquire(directory, url, detection, now, fetch, *, clock=None):
    lock = REQUEST_LOCKS[int(hashlib.sha256(url.encode()).hexdigest()[:8], 16) % len(REQUEST_LOCKS)]
    with lock:
        return _acquire(directory, url, detection, now, fetch, clock=clock)


def _acquire(directory, url, detection, now, fetch, *, clock=None):
    clock = clock or (lambda: now)
    request = directory / 'requests' / (hashlib.sha256(url.encode()).hexdigest() + '.json')
    if request.exists():
        metadata = json.loads(request.read_text(encoding='utf8'))
        digest = metadata['sha256']
        if (metadata['source_url'] != url or not isinstance(digest, str) or len(digest) != 64
                or any(c not in '0123456789abcdef' for c in digest) or utc(metadata['retrieved_at']) > now):
            raise ValueError('Metadados do cache meteorológico inválidos')
        original = (directory / 'raw' / (digest + '.json')).read_bytes()
        if hashlib.sha256(original).hexdigest() != digest:
            raise ValueError('Hash do bruto meteorológico divergente')
        return normalize(json.loads(original), detection), metadata
    attempt = {'detection_id': detection['id'], 'source_url': url, 'retrieved_at': iso(now)}
    raw = None
    try:
        raw = fetch(url)
        retrieved = clock()
        attempt['retrieved_at'] = iso(retrieved)
        digest = hashlib.sha256(raw).hexdigest()
        attempt['sha256'] = digest
        write_immutable(directory / 'raw' / (digest + '.json'), raw)
        result = normalize(json.loads(raw), detection)
        metadata = {'source_url': url, 'sha256': digest, 'retrieved_at': iso(retrieved)}
        version_key = hashlib.sha256((url + '\0' + digest).encode()).hexdigest()
        version = directory / 'responses' / (version_key + '.json')
        if version.exists():
            first = json.loads(version.read_text(encoding='utf8'))
            if (first.get('source_url') != url or first.get('sha256') != digest
                    or utc(first['retrieved_at']) > retrieved):
                raise ValueError('Metadados da resposta meteorológica divergentes')
            metadata = first
        else:
            write_immutable(version, json.dumps(metadata, sort_keys=True).encode())
        # Incomplete responses may improve. Every distinct response keeps its
        # immutable first retrieval; only complete windows are cached forever.
        if result['status'] == 'available':
            write_immutable(request, json.dumps(metadata, sort_keys=True).encode())
        attempt['status'] = result['status']
        return result, metadata
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
        if raw is None and getattr(exc, 'payload', b''):
            raw = exc.payload
            digest = hashlib.sha256(raw).hexdigest()
            write_immutable(directory / 'raw' / (digest + '.json'), raw)
            attempt['sha256'] = digest
            attempt['retrieved_at'] = iso(clock())
        attempt.update(status='unavailable', error=str(exc)[:240])
        exc.weather_sha256 = attempt.get('sha256')
        exc.weather_retrieved_at = attempt['retrieved_at']
        raise
    finally:
        audit(directory, attempt)


def collect(root, *, now=None, fetch=None, retry_after=timedelta(hours=6)):
    root = Path(root)
    fixed_now = now
    now = now or datetime.now(UTC)
    def clock():
        return fixed_now or datetime.now(UTC)
    fetch = fetch or get_url
    directory = root / 'research/data/detection-weather'
    output = root / 'public/weather/detections.json'
    previous = json.loads(output.read_text(encoding='utf8')) if output.exists() else {}
    if previous and previous.get('schema_version') != SCHEMA:
        raise ValueError('Snapshot meteorológico anterior incompatível')
    records = {row['detection_id']: row for row in previous.get('records', [])}
    last_attempt = {}
    attempts = directory / 'attempts.jsonl'
    if attempts.exists():
        with attempts.open(encoding='utf8') as file:
            for line in file:
                entry = json.loads(line)
                last_attempt[entry['detection_id']] = utc(entry['retrieved_at'])
    detections = {}
    for path in (root / 'public/study/ms-2025.json', root / 'public/live/inpe.json'):
        if not path.exists():
            continue
        for detection in json.loads(path.read_text(encoding='utf8'))['detections']:
            item = identity(detection)
            if detection['id'] in detections and identity(detections[detection['id']]) != item:
                raise ValueError('Identidade orbital duplicada divergente')
            detections[detection['id']] = detection

    def one(detection):
        item = identity(detection)
        old = records.get(detection['id'])
        if old and any(old.get(key) != value for key, value in item.items()):
            raise ValueError('Identidade orbital alterada no snapshot meteorológico')
        if (old and old['status'] in ('partial', 'unavailable')
                and now - last_attempt.get(detection['id'], utc(old['retrieved_at'])) < retry_after):
            return old
        # Keep the exact original URL even once a recent passage ages into the archive.
        url = old['source_url'] if old and old['status'] != 'unavailable' else source_url(detection, now)
        base = {**item, 'status': 'unavailable', 'source_url': url, 'sha256': None,
                'retrieved_at': iso(now), 'grid_latitude': None, 'grid_longitude': None,
                'error': None, 'series': []}
        try:
            result, metadata = acquire(directory, url, detection, now, fetch, clock=clock)
            return {**base, **result, **metadata}
        except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as exc:
            base['error'] = str(exc)[:240]
            base['sha256'] = getattr(exc, 'weather_sha256', None)
            base['retrieved_at'] = getattr(exc, 'weather_retrieved_at', iso(clock()))
            return base

    with ThreadPoolExecutor(max_workers=2) as pool:
        for record in pool.map(one, detections.values()):
            records[record['detection_id']] = record
    snapshot = {'schema_version': SCHEMA, 'data_origin': 'external', 'kind': 'model_estimate',
                'model': MODEL, 'generated_at': iso(clock()),
                'records': sorted((record for key, record in records.items() if key in detections),
                                  key=lambda row: row['detection_id'])}
    output.parent.mkdir(parents=True, exist_ok=True)
    temporary = output.with_name(output.name + '.' + uuid4().hex + '.tmp')
    try:
        temporary.write_text(json.dumps(snapshot, ensure_ascii=False, allow_nan=False), encoding='utf8')
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    return snapshot


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, default=Path.cwd())
    parser.add_argument('--watch', action='store_true')
    parser.add_argument('--interval', type=int, default=120)
    args = parser.parse_args()
    if args.interval < 30:
        parser.error('--interval deve ser pelo menos 30 segundos')
    while True:
        try:
            snapshot = collect(args.repo_root)
            counts = {status: sum(row['status'] == status for row in snapshot['records'])
                      for status in ('available', 'partial', 'unavailable')}
            print(json.dumps({'generated_at': snapshot['generated_at'], 'records': len(snapshot['records']),
                              'statuses': counts}), flush=True)
        except (ValueError, KeyError, TypeError, OSError) as exc:
            if not args.watch:
                raise
            print(json.dumps({'error': str(exc)[:240], 'checked_at': iso(datetime.now(UTC))}), flush=True)
        if not args.watch:
            break
        time.sleep(args.interval)


if __name__ == '__main__':
    main()
