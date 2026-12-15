"""Live shadow issuance of the v2 drought model (ADR 0007).

v1 stays the primary forecast. Every cycle, after v1, this worker scores v2 with
the same INPE recent count and as_of semantics, but its own GFS hourly history
(provider ``past_days``), its own immutable SQLite cohort and its own runtime
JSON. Nothing here changes v1 rows, pins or publications. Abstention, never an
invented value, whenever an input is missing, stale, out of training range or
acquired after as_of.
"""

import argparse
import hashlib
import json
import logging
import math
import sqlite3
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import urlencode

from . import forecast_live as v1
from . import live
from .forecast_v2 import FEATURE_NAMES, MODEL_VERSION, SOURCE_FIELDS, complete, live_features, normalize_hourly
from .http import fetch_bytes
from .runtime_paths import RUNTIME_DIR
from .weather_recent import LOCATIONS

SHADOW_LIVE = RUNTIME_DIR / 'forecast-v2-shadow.json'
MODEL_PATH = Path('public/forecast/v2/model.json')
STORE = Path('research/data/live/forecast-v2-shadow.sqlite3')
RAW = Path('research/data/forecast-v2-live')
HOSTS = frozenset({'api.open-meteo.com'})
PAST_DAYS = 35
REFRESH = timedelta(hours=1)
MAX_AGE = timedelta(hours=3)


def recent_url(location):
    return 'https://api.open-meteo.com/v1/forecast?' + urlencode(
        {
            'latitude': location[2],
            'longitude': location[3],
            'hourly': ','.join(SOURCE_FIELDS),
            'models': 'gfs_global',
            'past_days': PAST_DAYS,
            'forecast_days': 1,
            'wind_speed_unit': 'kmh',
            'timezone': 'UTC',
        }
    )


def _attempts(repo):
    try:
        lines = (repo / RAW / 'attempts.jsonl').read_text(encoding='utf8').splitlines()
    except OSError:
        return []
    return [json.loads(line) for line in lines if line.strip()]


def acquire(repo, location, now, *, fetch=fetch_bytes):
    """Latest raw history for a location, refetched at most hourly; hash-addressed."""
    directory = repo / RAW
    directory.mkdir(parents=True, exist_ok=True)
    url = recent_url(location)
    previous = [
        a for a in _attempts(repo) if a.get('url') == url and a.get('status') == 'available' and a.get('sha256')
    ]
    if previous:
        latest = max(previous, key=lambda a: a['retrieved_at'])
        if now - v1.instant(latest['retrieved_at']) < REFRESH:
            return latest
    attempt = {'code': location[0], 'url': url, 'retrieved_at': live.stamp(now)}
    try:
        payload = fetch(url, allowed_hosts=HOSTS, allowed_paths={'/v1/forecast'}, max_bytes=5_000_000, timeout=(10, 30))
        digest = hashlib.sha256(payload).hexdigest()
        raw = directory / (digest + '.json')
        if not raw.exists():
            with raw.open('xb') as file:
                file.write(payload)
        attempt.update(status='available', sha256=digest)
    except (OSError, ValueError) as exc:
        attempt.update(status='unavailable', error=type(exc).__name__ + ':' + str(exc)[:200])
    with (directory / 'attempts.jsonl').open('a', encoding='utf8') as file:
        file.write(json.dumps(attempt, ensure_ascii=False) + '\n')
    return attempt


def weather_history(repo, attempt, as_of):
    """Verified hourly frame from a recorded acquisition, or ValueError."""
    if attempt.get('status') != 'available':
        raise ValueError('GFS_HISTORY_UNAVAILABLE')
    retrieved = v1.instant(attempt['retrieved_at'])
    if retrieved > as_of:
        raise ValueError('GFS_HISTORY_ACQUIRED_AFTER_AS_OF')
    if as_of - retrieved > MAX_AGE:
        raise ValueError('GFS_HISTORY_OLDER_THAN_3H')
    raw = (repo / RAW / (attempt['sha256'] + '.json')).read_bytes()
    if hashlib.sha256(raw).hexdigest() != attempt['sha256']:
        raise ValueError('GFS_RAW_HASH_MISMATCH')
    return normalize_hourly(json.loads(raw))


def load_model(repo):
    path = repo / MODEL_PATH
    model = json.loads(path.read_text(encoding='utf8'))
    expected = model.get('sha256')
    if v1.digest({k: v for k, v in model.items() if k != 'sha256'}) != expected:
        raise ValueError('MODEL_HASH_MISMATCH')
    if (
        model.get('schema_version') != 'foresttwin.forecast-model.v2'
        or model.get('model_version') != MODEL_VERSION
        or model.get('operational_role') != 'shadow'
        or model.get('reference_satellite') != v1.REFERENCE
        or model.get('horizon_hours') != 72
        or model.get('recent_detection_lag_hours') != 3
        or model.get('recent_detection_window_hours') != 24
        or not set(model.get('feature_names', [])) <= set(FEATURE_NAMES)
    ):
        raise ValueError('MODEL_CONTRACT_MISMATCH')
    frozen = repo / 'research/data/builds/forecast' / expected
    saved = json.loads((frozen / 'model.json').read_text(encoding='utf8'))
    manifest = json.loads((frozen / 'manifest.json').read_text(encoding='utf8'))
    if (
        saved != model
        or manifest['model_sha256'] != expected
        or hashlib.sha256(path.read_bytes()).hexdigest() != manifest['artifacts']['model.json']['sha256']
    ):
        raise ValueError('MODEL_LOCAL_BUILD_PROVENANCE_MISMATCH')
    return model


def score(model, features, as_of):
    """Probability, or ValueError naming why v2 abstains."""
    missing = [n for n in model['feature_names'] if features.get(n) is None]
    if missing:
        raise ValueError('INPUT_MISSING:' + ','.join(missing))
    v1.validate_model_inputs(model, features, as_of)
    probability = v1._predict(model, features)
    if not 0 <= probability <= 1 or not math.isfinite(probability):
        raise ValueError('MODEL_SCORE_INVALID')
    return probability


def issue(model, model_error, as_of, code, name, attempt, history_error, hours, count):
    reasons = ['ORBITAL_TARGET_NOT_FIELD_FIRE', 'PROSPECTIVE_RELIABILITY_PENDING', 'SHADOW_MODEL_NOT_PRIMARY']
    failures = [e for e in (model_error, history_error) if e]
    if count is None:
        failures.append('INPE_27H_PUBLICATION_COVERAGE_INCOMPLETE')
    features = live_features(hours, as_of, code, count) if hours is not None else None
    probability = None
    if not failures:
        try:
            probability = score(model, features, as_of)
        except (ValueError, TypeError, KeyError, OverflowError) as exc:
            failures.append('MODEL_INPUT_OR_SCORE_INVALID:' + str(exc)[:160])
    evidence = {
        'weather_history': {
            k: attempt.get(k) for k in ('url', 'sha256', 'retrieved_at', 'status') if attempt and k in attempt
        },
        'inpe_recent_count': count,
        'kind': 'model_estimate',
        'model': 'gfs_global',
        'location_kind': 'municipal_seat_reference',
    }
    row = {
        'id': v1.digest([code, live.stamp(as_of), model.get('sha256') if model else None, v1.digest(evidence)]),
        'municipality_code': code,
        'municipality_name': name,
        'as_of': live.stamp(as_of),
        'horizon_end': live.stamp(as_of + v1.HORIZON),
        'horizon_hours': 72,
        'status': 'abstained' if failures else 'issued',
        'role': 'shadow',
        'probability': probability,
        'reason_codes': reasons + failures,
        'features': features,
        'complete_features': bool(features and complete(features)),
        'inputs': evidence,
        'input_sha256': v1.digest(evidence),
        'model_version': MODEL_VERSION,
        'model_sha256': model.get('sha256') if model else None,
        'threshold': model.get('threshold') if model else None,
        'quality': {'status': 'insufficient' if failures else 'experimental_shadow', 'field_validated': False},
        'uncertainty': 'not_estimated',
    }
    return row


def collect(repo, *, fetch=fetch_bytes):
    repo = Path(repo)
    try:
        model, model_error = load_model(repo), None
    except (OSError, ValueError, KeyError, TypeError) as exc:
        model, model_error = None, 'MODEL_UNAVAILABLE:' + type(exc).__name__
    now = datetime.now(UTC)
    attempts = {location[0]: acquire(repo, location, now, fetch=fetch) for location in LOCATIONS}
    rawroot = repo / 'research/data/raw'
    model_region, geometry_error = None, None
    if model:
        try:
            model_region = v1._model_region(repo, model)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            geometry_error = 'MODEL_GEOMETRY_UNAVAILABLE:' + type(exc).__name__
    inpe = sqlite3.connect(':memory:')
    with sqlite3.connect(rawroot / 'inpe-live.sqlite3', timeout=60) as source:
        live.initialize(source)
        source.backup(inpe)
    as_of = datetime.now(UTC)
    names = {location[0]: location[1] for location in LOCATIONS}
    with inpe:
        parsed_cache = {}
        inputs = v1.inpe_inputs(inpe, as_of, region=model_region, parsed_cache=parsed_cache)
        store = repo / STORE
        store.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(store, timeout=60) as db:
            v1.initialize(db)
            if model:
                try:
                    v1.pin_model(db, model['sha256'], as_of)
                    with db:
                        db.execute(
                            'INSERT OR IGNORE INTO model_artifact VALUES (?,?)',
                            (model['sha256'], json.dumps(model, ensure_ascii=False, allow_nan=False)),
                        )
                except ValueError as exc:
                    model_error = str(exc)
            forecasts = []
            for code in sorted(attempts):
                hours, history_error = None, None
                try:
                    hours = weather_history(repo, attempts[code], as_of)
                except (OSError, ValueError, KeyError, TypeError) as exc:
                    history_error = 'GFS_HISTORY_UNUSABLE:' + str(exc)[:100]
                count = inputs['counts'][code] if inputs['counts'] is not None else None
                row = issue(
                    model,
                    model_error or geometry_error,
                    as_of,
                    code,
                    names[code],
                    attempts[code],
                    history_error,
                    hours,
                    count,
                )
                forecasts.append(v1.record_forecast(db, row, model['sha256'] if model else 'unavailable'))
            reliability = v1.evaluate_outcomes(
                db,
                inpe,
                as_of,
                region=model_region,
                parsed_cache=parsed_cache,
                unavailable_reason=(geometry_error or model_error or 'ORIGINAL_MODEL_GEOMETRY_UNAVAILABLE')
                if model_region is None or model_error
                else None,
            )
    result = {
        'schema_version': '1.0',
        'kind': 'prospective_orbital_forecast_shadow',
        'role': 'shadow',
        'primary_model_version': 'gfs-reference-72h-v1',
        'data_origin': 'external',
        'as_of': live.stamp(as_of),
        'generated_at': live.stamp(datetime.now(UTC)),
        'horizon_hours': 72,
        'model': {'version': MODEL_VERSION, 'sha256': model.get('sha256')} if model else None,
        'forecasts': forecasts,
        'reliability': reliability,
    }
    live.publish(repo / SHADOW_LIVE, result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, default=Path.cwd())
    parser.add_argument('--watch', action='store_true')
    args = parser.parse_args()
    while True:
        try:
            doc = collect(args.repo_root.resolve())
            print(
                f'{doc["as_of"]} | forecast72h v2 shadow | '
                + ', '.join(f'{r["municipality_code"]}:{r["status"]}' for r in doc['forecasts']),
                flush=True,
            )
        except Exception:
            if not args.watch:
                raise
            logging.exception('Shadow forecast cycle failed')
        if not args.watch:
            return
        time.sleep(600)


if __name__ == '__main__':
    main()
