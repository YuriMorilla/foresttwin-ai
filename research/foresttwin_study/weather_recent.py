"""Keep INMET station availability separate from Open-Meteo GFS model estimates.

The model current block is a grid estimate at a reference point, never a station
measurement, municipal average, or input to the retrospective research model.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import tempfile
import time
import shutil
import threading
from urllib.parse import urlencode, urlsplit

BASE = 'https://apitempo.inmet.gov.br/'
STATIONS = {'A704': 'Três Lagoas', 'A756': 'Água Clara', 'A710': 'Paranaíba'}
MODEL = 'gfs_global'
MODEL_BASE = 'https://api.open-meteo.com/v1/forecast'
# Rounded reference points at municipal seats, not sensors or stand locations.
LOCATIONS = (
    ('5000203', 'Água Clara', -20.445, -52.879),
    ('5002308', 'Brasilândia', -21.255, -52.036),
    ('5004403', 'Inocência', -19.727, -51.930),
    ('5007802', 'Selvíria', -20.367, -51.419),
    ('5008305', 'Três Lagoas', -20.751, -51.679),
)
MODEL_FIELDS = {'temperature_2m': ('temperature_c', '°C', -90, 65),
                'relative_humidity_2m': ('humidity_pct', '%', 0, 100),
                'precipitation': ('precipitation_mm', 'mm', 0, 1000),
                'wind_speed_10m': ('wind_kmh', 'km/h', 0, 540),
                'wind_direction_10m': ('wind_direction_deg', '°', 0, 360)}
AUDIT_LOCK = threading.Lock()


def get_url(url):
    parsed = urlsplit(url)
    if (parsed.scheme != 'https' or parsed.hostname not in {'apitempo.inmet.gov.br', 'api.open-meteo.com'}
            or parsed.username or parsed.password or parsed.port not in (None, 443)):
        raise ValueError('URL meteorológica fora da lista HTTPS permitida')
    result = subprocess.run(['curl.exe', '--fail', '--proto', '=https', '--max-redirs', '0',
                             '--max-filesize', '5000000', '--connect-timeout', '10', '--max-time', '25',
                             '--silent', '--show-error', url],
                            capture_output=True, timeout=30)
    if result.returncode and shutil.which('pwsh'):
        result = subprocess.run(['pwsh', '-NoProfile', '-Command',
            "$ErrorActionPreference='Stop'; $u=[Console]::In.ReadToEnd(); "
            "$h=[Net.Http.HttpClientHandler]::new(); $h.AllowAutoRedirect=$false; "
            "$c=[Net.Http.HttpClient]::new($h); $c.Timeout=[TimeSpan]::FromSeconds(25); "
            "$r=$c.GetAsync($u,[Net.Http.HttpCompletionOption]::ResponseHeadersRead).GetAwaiter().GetResult(); "
            "if([int]$r.StatusCode -ge 300){throw 'HTTP meteorológico indisponível'}; "
            "$s=$r.Content.ReadAsStreamAsync().GetAwaiter().GetResult(); $b=[byte[]]::new(65536); "
            "$m=[IO.MemoryStream]::new(); while(($n=$s.Read($b,0,$b.Length)) -gt 0){ "
            "if($m.Length+$n -gt 5000000){throw 'Resposta excede limite'}; $m.Write($b,0,$n) }; "
            "$o=[Console]::OpenStandardOutput(); $a=$m.ToArray(); $o.Write($a,0,$a.Length); "
            "$s.Dispose(); $r.Dispose(); $c.Dispose()"],
            input=url.encode(), capture_output=True, timeout=30)
    result.check_returncode()
    if len(result.stdout) > 5_000_000:
        raise ValueError('Resposta meteorológica excede limite')
    return result.stdout


def get(path):
    return get_url(BASE + path)


def normalize_model(payload, now):
    """Require a complete, correctly unit-labelled current estimate within age limits."""
    if not isinstance(payload, dict):
        raise ValueError('Resposta Open-Meteo deve ser objeto')
    current, units = payload.get('current'), payload.get('current_units')
    if not isinstance(current, dict) or not isinstance(units, dict):
        raise ValueError('Open-Meteo sem bloco current ou unidades')
    if (payload.get('utc_offset_seconds') != 0 or units.get('time') != 'iso8601'
            or units.get('interval') != 'seconds'):
        raise ValueError('Tempo/unidades Open-Meteo inválidos')
    try:
        valid = datetime.fromisoformat(current['time'])
        valid = valid.replace(tzinfo=UTC) if valid.tzinfo is None else valid.astimezone(UTC)
    except (ValueError, TypeError, KeyError) as exc:
        raise ValueError('Horário Open-Meteo inválido') from exc
    if now - valid > timedelta(hours=3) or valid - now > timedelta(hours=1):
        raise ValueError('Estimativa Open-Meteo antiga (>3h) ou futura (>1h)')
    interval = current.get('interval')
    if type(interval) is not int or not 0 < interval <= 3600:
        raise ValueError('Intervalo de precipitação Open-Meteo inválido')
    result = {'valid_at': valid.isoformat(), 'precipitation_interval_s': interval}
    for source, (target, unit, low, high) in MODEL_FIELDS.items():
        value = current.get(source)
        if (units.get(source) != unit or type(value) not in (int, float)
                or not math.isfinite(value) or not low <= value <= high):
            raise ValueError(f'Valor/unidade Open-Meteo inválido: {source}')
        result[target] = value
    return result


def _publish_raw(target, payload):
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(mode='wb', dir=target.parent, prefix='.weather-', delete=False) as file:
            temporary = Path(file.name)
            file.write(payload)
            file.flush()
            os.fsync(file.fileno())
        # Linking publishes the closed file atomically and fails if the name already exists.
        try:
            os.link(temporary, target)
        except FileExistsError:
            if target.read_bytes() != payload:
                raise ValueError('Hash bruto meteorológico divergente')
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def _append_attempt(directory, attempt):
    with AUDIT_LOCK:
        with (directory / 'attempts.jsonl').open('a', encoding='utf8') as file:
            file.write(json.dumps(attempt, ensure_ascii=False, allow_nan=False) + '\n')


def persist_attempt(directory, payload, attempt):
    """Content-addressed original bytes plus append-only acquisition metadata."""
    directory.mkdir(parents=True, exist_ok=True)
    if payload is not None:
        digest = hashlib.sha256(payload).hexdigest()
        try:
            _publish_raw(directory / f'{digest}.json', payload)
        except (OSError, ValueError) as exc:
            attempt.pop('sha256', None)
            attempt.update(status='unavailable', reason=str(exc)[:240])
            _append_attempt(directory, attempt)
            raise
        attempt['sha256'] = digest
    _append_attempt(directory, attempt)
    return attempt.get('sha256')


def normalize(rows, code, now):
    if not isinstance(rows, list):
        raise ValueError('Resposta INMET deve ser lista')
    result = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError('Registro INMET deve ser objeto')
        if row.get('CD_ESTACAO') != code:
            raise ValueError('Estação divergente')
        hour = str(row['HR_MEDICAO']).zfill(4)
        if len(hour) != 4 or not hour.isdigit() or hour[2:] != '00' or int(hour[:2]) > 23:
            raise ValueError('Horário INMET inválido')
        observed = datetime.fromisoformat(row['DT_MEDICAO'][:10] + 'T' + hour[:2] + ':00:00+00:00')
        if observed > now or observed < datetime.combine((now-timedelta(days=2)).date(), datetime.min.time(), UTC):
            continue
        def measurement(key, low, high):
            value = row.get(key)
            if value in (None, '', '-9999'):
                return None
            value = float(value)
            return value if low <= value <= high else None
        result.append({'observed_at': observed.isoformat(),
                       'temperature_c': measurement('TEM_INS', -50, 65),
                       'humidity_pct': measurement('UMD_INS', 0, 100),
                       'rain_mm': measurement('CHUVA', 0, 1000),
                       'wind_ms': measurement('VEN_VEL', 0, 150)})
    usable = [row for row in result if any(row[key] is not None for key in
              ('temperature_c', 'humidity_pct', 'rain_mm', 'wind_ms'))]
    return sorted(usable, key=lambda r: r['observed_at'])


def collect(root, *, now=None):
    fixed_now = now
    now = now or datetime.now(UTC)
    def clock():
        return fixed_now or datetime.now(UTC)
    checked = now.isoformat()
    raw = root / 'research/data/inmet-recent'
    output = root / 'public/live/weather.json'
    try:
        previous = json.loads(output.read_text(encoding='utf8'))
    except (OSError, ValueError):
        previous = {}
    previous_locations = previous.get('model_locations', []) if isinstance(previous, dict) else []
    if not isinstance(previous_locations, list):
        previous_locations = []
    def station(item):
        code, name = item
        path = f'estacao/{(now-timedelta(days=2)).date()}/{now.date()}/{code}'
        entry = {'code': code, 'name': name, 'url': BASE+path,
                 'checked_at': checked, 'status': 'unavailable', 'observations': []}
        try:
            payload = get(path)
            digest = persist_attempt(raw, payload, {'source_url': BASE+path, 'retrieved_at': clock().isoformat()})
            entry['sha256'] = digest
            if not payload.strip():
                entry['reason'] = 'A fonte respondeu sem observações (HTTP 204 ou corpo vazio).'
            else:
                entry['observations'] = normalize(json.loads(payload), code, now)
                entry['status'] = 'available' if entry['observations'] else 'unavailable'
                entry['reason'] = None if entry['observations'] else 'Sem observações válidas no intervalo.'
        except (ValueError, KeyError, TypeError, subprocess.SubprocessError, OSError) as exc:
            entry['reason'] = str(exc)[:240]
        return entry
    with ThreadPoolExecutor(max_workers=3) as pool:
        entries = list(pool.map(station, STATIONS.items()))
    def model_location(location):
        code, name, latitude, longitude = location
        url = MODEL_BASE + '?' + urlencode({'latitude': latitude, 'longitude': longitude,
            'current': ','.join(MODEL_FIELDS), 'wind_speed_unit': 'kmh', 'timezone': 'UTC', 'models': MODEL})
        entry = {'code': code, 'name': name, 'latitude': latitude, 'longitude': longitude,
            'location_kind': 'municipal_seat_reference', 'provider': 'Open-Meteo', 'model': MODEL,
            'kind': 'model_estimate', 'data_origin': 'external', 'valid_at': None, 'retrieved_at': None,
            'checked_at': checked, 'temperature_c': None, 'humidity_pct': None, 'precipitation_mm': None,
            'precipitation_interval_s': None, 'wind_kmh': None, 'wind_direction_deg': None,
            'source_url': url, 'sha256': None, 'status': 'unavailable', 'reason': None}
        attempt = {'code': code, 'source_url': url, 'checked_at': checked, 'model': MODEL}
        payload = None
        try:
            payload = get_url(url)
            retrieved = clock()
            attempt['retrieved_at'] = retrieved.isoformat()
            digest = hashlib.sha256(payload).hexdigest()
            entry.update(normalize_model(json.loads(payload), retrieved))
            entry.update(retrieved_at=retrieved.isoformat(), sha256=digest, status='available')
            attempt['status'] = 'available'
        except (ValueError, KeyError, TypeError, subprocess.SubprocessError, OSError) as exc:
            reason = str(exc)[:240]
            attempt.update(status='unavailable', reason=reason)
            # Keep the original valid sample and its clocks, while making this failure visible.
            for old in previous_locations:
                if (not isinstance(old, dict) or old.get('code') != code or old.get('model') != MODEL
                        or old.get('kind') != 'model_estimate' or old.get('source_url') != url):
                    continue
                try:
                    digest = old['sha256']
                    if not isinstance(digest, str) or len(digest) != 64 or any(c not in '0123456789abcdef' for c in digest):
                        continue
                    original = (root / 'research/data/open-meteo-recent' / (digest + '.json')).read_bytes()
                    valid = datetime.fromisoformat(old['valid_at'])
                    retrieved = datetime.fromisoformat(old['retrieved_at'])
                    if (not valid.tzinfo or not retrieved.tzinfo or retrieved > now
                            or hashlib.sha256(original).hexdigest() != digest):
                        continue
                    saved = normalize_model(json.loads(original), retrieved)
                    if any(old.get(key) != value for key, value in saved.items()):
                        continue
                    entry.update({key: old.get(key) for key in ('valid_at', 'retrieved_at', 'temperature_c',
                        'humidity_pct', 'precipitation_mm', 'precipitation_interval_s', 'wind_kmh',
                        'wind_direction_deg', 'source_url', 'sha256')})
                    entry['status'] = 'stale'
                    break
                except (OSError, ValueError, TypeError, KeyError):
                    continue
            entry['reason'] = reason
        entry['checked_at'] = clock().isoformat()
        attempt['checked_at'] = entry['checked_at']
        persist_attempt(root / 'research/data/open-meteo-recent', payload, attempt)
        return entry
    with ThreadPoolExecutor(max_workers=5) as pool:
        model_entries = list(pool.map(model_location, LOCATIONS))
    output.parent.mkdir(parents=True, exist_ok=True)
    snapshot = {'schema_version': '1.0', 'checked_at': clock().isoformat(), 'stations': entries,
                'model_locations': model_entries,
                'attribution': 'INMET — observações de estações; Open-Meteo / NOAA GFS — estimativas de modelo, CC BY 4.0'}
    temporary = output.with_suffix('.tmp')
    temporary.write_text(json.dumps(snapshot, ensure_ascii=False, allow_nan=False), encoding='utf8')
    temporary.replace(output)
    return snapshot


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--watch', action='store_true')
    args = parser.parse_args()
    while True:
        print(json.dumps(collect(Path.cwd()), ensure_ascii=False), flush=True)
        if not args.watch:
            break
        time.sleep(600)
