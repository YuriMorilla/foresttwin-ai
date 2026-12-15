"""Issue auditable municipal forecasts from inputs actually acquired by issue time.

This worker estimates future reference-satellite orbital detections, never field
fires. Acquisition, forecast attempts, issuances and outcome revisions persist
locally; the browser receives only an atomic public snapshot. No alerts are sent.
"""

import argparse
import csv
import hashlib
import io
import json
import logging
import math
import sqlite3
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from pathlib import Path

from shapely.geometry import Point

from . import live, weather_recent
from .contracts import RawAsset
from .geography import load_ms_municipalities
from .runtime_paths import FORECAST_LIVE, LIVE_WEATHER

REFERENCE = 'AQUA_M-T'
HORIZON = timedelta(hours=72)
GRACE = timedelta(hours=6)


def instant(value):
    result = datetime.fromisoformat(value)
    if result.tzinfo is None:
        raise ValueError('Timestamp must include timezone')
    return result.astimezone(UTC)


def digest(value):
    return hashlib.sha256(
        json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False).encode()
    ).hexdigest()


def publication_slots(start, end):
    """Closed publication buckets spanning the requested interval.

    Include the bucket containing start. The current incomplete ten-minute
    bucket is excluded; first acquisition remains actual retrieval time.
    """
    slot = start.replace(minute=start.minute // 10 * 10, second=0, microsecond=0)
    last = end.replace(minute=end.minute // 10 * 10, second=0, microsecond=0) - live.STEP
    result = []
    while slot <= last:
        result.append(slot)
        slot += live.STEP
    return result


def parse_for_window(payload, available, region, start, end):
    """Preserve date-only ambiguity; skip only provably irrelevant intervals.

    This is a target-specific coverage judgment, never a repaired observation
    timestamp or a replacement for the generic monitor's strict CSV status.
    """
    reader = csv.DictReader(io.StringIO(payload.decode('utf-8-sig')))
    if reader.fieldnames != ['lat', 'lon', 'satelite', 'data']:
        raise ValueError('Unknown INPE header')
    results, anomalies = {}, []
    total = 0
    west, south, east, north = region.total_bounds
    for row in reader:
        total += 1
        if None in row or any(value is None for value in row.values()):
            raise ValueError('Malformed INPE row')
        lat, lon = float(row['lat']), float(row['lon'])
        satellite = row['satelite'].strip()
        if (
            not math.isfinite(lat)
            or not math.isfinite(lon)
            or not -90 <= lat <= 90
            or not -180 <= lon <= 180
            or not satellite
        ):
            raise ValueError('Invalid INPE coordinate or satellite')
        code = None
        if west <= lon <= east and south <= lat <= north:
            candidates = region.loc[region.geometry.covers(Point(lon, lat))].sort_values('CD_MUN')
            code = str(candidates.iloc[0].CD_MUN) if len(candidates) else None
        text = row['data'].strip()
        if len(text) == 10:
            day = datetime.strptime(text, '%Y-%m-%d').replace(tzinfo=UTC)
            if day.strftime('%Y-%m-%d') != text:
                raise ValueError('Invalid INPE date format')
            if satellite != REFERENCE:
                reason = 'date_only_nonreference_satellite'
            elif code is None:
                reason = 'date_only_outside_original_target_geometry'
            elif day + timedelta(days=1) <= start or day > end:
                reason = 'date_interval_disjoint_from_target'
            else:
                raise ValueError('DATE_ONLY_OVERLAPS_TARGET')
            anomalies.append(
                {
                    'row': total,
                    'date_interval_start': live.stamp(day),
                    'date_interval_end_exclusive': live.stamp(day + timedelta(days=1)),
                    'satellite': satellite,
                    'municipality_code': code,
                    'reason': reason,
                }
            )
            continue
        observed = datetime.strptime(text, '%Y-%m-%d %H:%M:%S').replace(tzinfo=UTC)
        if observed.strftime('%Y-%m-%d %H:%M:%S') != text or observed > instant(available):
            raise ValueError('Invalid INPE observation time')
        if code is not None:
            key = hashlib.sha256(f'{satellite}|{observed.isoformat()}|{lat}|{lon}'.encode()).hexdigest()
            results[key] = {
                'id': key,
                'municipality_code': code,
                'observed_at': live.stamp(observed),
                'satellite': satellite,
                'latitude': lat,
                'longitude': lon,
            }
    return total, list(results.values()), anomalies


def _coverage(db, start, end, known_by, *, region=None, parsed_cache=None, observation_window=None):
    batches, gaps, detections = [], [], {}
    for slot in publication_slots(start, end):
        key = live.stamp(slot)
        # Do not use the newest version if it was received after this cutoff.
        records = db.execute('SELECT at,hash,error FROM attempt WHERE slot=? ORDER BY seq DESC', (key,)).fetchall()
        latest = next((r for r in records if instant(r[0]) <= known_by), None)
        recoverable = (
            latest is not None
            and latest[2]
            and latest[2].startswith('CSV inválido')
            and region is not None
            and observation_window is not None
        )
        if latest is None or (latest[2] and not recoverable):
            gaps.append({'slot': key, 'reason': latest[2] if latest else 'not_acquired_by_cutoff'})
            continue
        version = db.execute(
            'SELECT available,total,rows FROM version WHERE slot=? AND hash=?', (key, latest[1])
        ).fetchone()
        blob = db.execute('SELECT payload FROM blob WHERE hash=?', (latest[1],)).fetchone()
        if (
            blob is None
            or (version is None and not recoverable)
            or (version is not None and instant(version[0]) > known_by)
            or hashlib.sha256(blob[0]).hexdigest() != latest[1]
        ):
            gaps.append({'slot': key, 'reason': 'raw_or_availability_not_verified'})
            continue
        if version is None:
            at = min((r[0] for r in records if r[1] == latest[1] and instant(r[0]) <= known_by), key=instant)
            total, encoded = 0, '[]'
        else:
            at, total, encoded = version
        anomalies = []
        if region is None:
            raw_rows = json.loads(encoded)
        else:
            cache_key = (latest[1], at, observation_window)
            cache = parsed_cache if parsed_cache is not None else {}
            try:
                if cache_key not in cache:
                    if observation_window is None:
                        total, raw_rows = live.parse(blob[0], at, region)
                        cache[cache_key] = (total, raw_rows, [])
                    else:
                        cache[cache_key] = parse_for_window(blob[0], at, region, *observation_window)
                total, raw_rows, anomalies = cache[cache_key]
            except (ValueError, KeyError, TypeError, csv.Error, UnicodeError) as exc:
                gaps.append(
                    {'slot': key, 'reason': 'target_scoped_parse_failed:' + str(exc)[:120], 'sha256': latest[1]}
                )
                continue
        batch = {
            'slot': key,
            'available_at': at,
            'sha256': latest[1],
            'source_url': live.BASE + live.name(slot),
            'total_rows': total,
        }
        if anomalies:
            batch.update(
                anomalies=anomalies,
                anomaly_row_count=len(anomalies),
                generic_monitor_error=latest[2],
                coverage_kind='target_scoped_interval_censoring',
                accepted_for_observation_window={
                    'start': live.stamp(observation_window[0]),
                    'end': live.stamp(observation_window[1]),
                    'interval': '(start,end]',
                },
            )
        batches.append(batch)
        for row in raw_rows:
            observed = instant(row['observed_at'])
            if observed > instant(at) or observed > known_by:
                raise ValueError('INPE observation after availability')
            existing = detections.get(row['id'])
            if existing is None or instant(at) < instant(existing['available_at']):
                detections[row['id']] = dict(row, available_at=at, sha256=latest[1])
    return {
        'complete': not gaps,
        'batches': batches,
        'gaps': gaps,
        'expected_batches': len(publication_slots(start, end)),
        'covered_batches': len(batches),
        'detections': list(detections.values()),
    }


def inpe_inputs(db, as_of, *, region=None, parsed_cache=None):
    start, end = as_of - timedelta(hours=27), as_of - timedelta(hours=3)
    coverage = _coverage(
        db, start, as_of, as_of, region=region, parsed_cache=parsed_cache, observation_window=(start, end)
    )
    counts = dict.fromkeys(sorted(live.CODES), 0) if coverage['complete'] else None
    if counts is not None:
        for row in coverage['detections']:
            if row['satellite'] == REFERENCE and start < instant(row['observed_at']) <= end:
                counts[row['municipality_code']] += 1
    return dict(
        coverage,
        counts=counts,
        reference_satellite=REFERENCE,
        window_start=live.stamp(start),
        window_end=live.stamp(end),
        publication_window_end=live.stamp(as_of),
        sha256=digest(coverage['batches']),
        availability_policy='actual_first_retrieval',
        training_availability_assumption='historical_training_assumed_3h_delay_not_actual_publication',
    )


def weather_input(repo, entry, as_of, *, raw_cache=None, acquisitions=None):
    if (
        entry.get('status') != 'available'
        or entry.get('model') != 'gfs_global'
        or entry.get('kind') != 'model_estimate'
    ):
        raise ValueError('GFS_UNAVAILABLE_OR_STALE')
    valid, available = instant(entry['valid_at']), instant(entry['retrieved_at'])
    if valid > as_of or available > as_of or valid > available:
        raise ValueError('GFS_INPUT_AFTER_AS_OF')
    if as_of - valid > timedelta(hours=3) or as_of - available > timedelta(hours=3):
        raise ValueError('GFS_INPUT_OLDER_THAN_3H')
    sha = entry['sha256']
    if not isinstance(sha, str) or len(sha) != 64 or any(c not in '0123456789abcdef' for c in sha):
        raise ValueError('GFS_INVALID_HASH')
    if acquisitions is None:
        try:
            acquisitions = [
                json.loads(line)
                for line in (repo / 'research/data/open-meteo-recent/attempts.jsonl')
                .read_text(encoding='utf8')
                .splitlines()
            ]
        except (OSError, ValueError):
            acquisitions = []
    matches = [
        r
        for r in acquisitions
        if r.get('code') == entry.get('code')
        and r.get('sha256') == sha
        and r.get('source_url') == entry.get('source_url')
        and r.get('status') == 'available'
        and r.get('retrieved_at')
        and instant(r['retrieved_at']) <= available
    ]
    if not matches:
        raise ValueError('GFS_ACQUISITION_NOT_VERIFIED')
    first = min(instant(r['retrieved_at']) for r in matches)
    raw = (
        (repo / 'research/data/open-meteo-recent' / (sha + '.json')).read_bytes()
        if raw_cache is None
        else raw_cache[sha]
    )
    if hashlib.sha256(raw).hexdigest() != sha:
        raise ValueError('GFS_RAW_HASH_MISMATCH')
    saved = weather_recent.normalize_model(json.loads(raw), available)
    if any(entry.get(key) != value for key, value in saved.items()):
        raise ValueError('GFS_RAW_VALUES_MISMATCH')
    return dict(
        saved,
        available_at=live.stamp(first),
        retrieved_at=entry['retrieved_at'],
        sha256=sha,
        source_url=entry['source_url'],
        kind='model_estimate',
        model='gfs_global',
        location_kind='municipal_seat_reference',
    )


def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS model_artifact(hash TEXT PRIMARY KEY, document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS input_artifact(hash TEXT PRIMARY KEY, document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS model_pin(id INTEGER PRIMARY KEY CHECK(id=1), hash TEXT NOT NULL, pinned_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS issuance_attempt(seq INTEGER PRIMARY KEY, at TEXT NOT NULL,
        municipality_code TEXT NOT NULL, model_hash TEXT NOT NULL, document TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS forecast(id TEXT PRIMARY KEY, municipality_code TEXT NOT NULL,
        bucket TEXT NOT NULL, model_hash TEXT NOT NULL, document TEXT NOT NULL,
        UNIQUE(municipality_code,bucket));
    CREATE TABLE IF NOT EXISTS outcome(seq INTEGER PRIMARY KEY, forecast_id TEXT NOT NULL,
        version_hash TEXT NOT NULL, evaluated_at TEXT NOT NULL, document TEXT NOT NULL,
        UNIQUE(forecast_id,version_hash));
    """)
    for table in ('model_artifact', 'input_artifact', 'model_pin', 'issuance_attempt', 'forecast', 'outcome'):
        for operation in ('UPDATE', 'DELETE'):
            db.execute(f"""CREATE TRIGGER IF NOT EXISTS {table}_no_{operation.lower()}
                BEFORE {operation} ON {table} BEGIN SELECT RAISE(ABORT,'immutable {table}'); END""")
    db.commit()


def pin_model(db, model_hash, at):
    with db:
        db.execute('INSERT OR IGNORE INTO model_pin VALUES (1,?,?)', (model_hash, live.stamp(at)))
        pinned = db.execute('SELECT hash FROM model_pin WHERE id=1').fetchone()[0]
        if pinned != model_hash:
            raise ValueError('MODEL_CHANGED_NEW_COHORT_REQUIRED')


def record_forecast(db, row, model_hash):
    if row['status'] == 'issued' and instant(row['horizon_end']) - instant(row['as_of']) != HORIZON:
        raise ValueError('Forecast horizon must be exactly 72h from actual as_of')
    encoded = json.dumps(row, ensure_ascii=False, allow_nan=False)
    bucket = live.stamp(instant(row['as_of']).replace(minute=0, second=0, microsecond=0))
    with db:
        db.execute(
            'INSERT INTO issuance_attempt(at,municipality_code,model_hash,document) VALUES (?,?,?,?)',
            (row['as_of'], row['municipality_code'], model_hash, encoded),
        )
        if row['status'] == 'issued':
            db.execute(
                'INSERT OR IGNORE INTO forecast VALUES (?,?,?,?,?)',
                (row['id'], row['municipality_code'], bucket, model_hash, encoded),
            )
            saved = db.execute(
                'SELECT document FROM forecast WHERE municipality_code=? AND bucket=? AND model_hash=?',
                (row['municipality_code'], bucket, model_hash),
            ).fetchone()
            return json.loads(saved[0])
    return row


def _metrics(rows, key):
    if not rows:
        return {'brier': None, 'average_precision': None}
    import numpy as np
    from sklearn.metrics import average_precision_score

    y = np.array([r['label'] for r in rows])
    p = np.array([r[key] for r in rows])
    return {
        'brier': float(np.mean((y - p) ** 2)),
        'average_precision': float(average_precision_score(y, p)) if len(set(y)) == 2 else None,
    }


def evaluate_outcomes(db, inpe, now, *, region=None, parsed_cache=None, unavailable_reason=None):
    rows = [json.loads(r[0]) for r in db.execute('SELECT document FROM forecast ORDER BY bucket,municipality_code')]
    pending, unscorable, scored = 0, 0, []
    coverage_cache = {}
    late_cache = {}
    for row in rows:
        end = instant(row['horizon_end'])
        if now < end + GRACE:
            pending += 1
            continue
        # Complete publication coverage including the grace period is necessary
        # before absence of an eligible detection can be labelled zero.
        coverage_key = (row['as_of'], row['horizon_end'])
        if unavailable_reason:
            coverage = {
                'complete': False,
                'detections': [],
                'batches': [],
                'expected_batches': len(publication_slots(instant(row['as_of']), end + GRACE)),
                'covered_batches': 0,
                'gaps': [{'reason': unavailable_reason}],
            }
        elif coverage_key not in coverage_cache:
            coverage_cache[coverage_key] = _coverage(
                inpe,
                instant(row['as_of']),
                end + GRACE,
                now,
                region=region,
                parsed_cache=parsed_cache,
                observation_window=(instant(row['as_of']), end),
            )
            coverage = coverage_cache[coverage_key]
        else:
            coverage = coverage_cache[coverage_key]
        if not unavailable_reason and coverage_key not in late_cache:
            # A new publication after the grace period can still contain a
            # detection observed in the target window. It revises the outcome;
            # it never changes the already issued probability.
            late_cache[coverage_key] = _coverage(
                inpe,
                end + GRACE,
                now,
                now,
                region=region,
                parsed_cache=parsed_cache,
                observation_window=(instant(row['as_of']), end),
            )['detections']
        candidates = {r['id']: r for r in coverage['detections'] + late_cache.get(coverage_key, [])}
        eligible_rows = [
            r
            for r in candidates.values()
            if r['satellite'] == REFERENCE
            and r['municipality_code'] == row['municipality_code']
            and instant(row['as_of']) < instant(r['observed_at']) <= end
        ]
        eligible = sorted(r['id'] for r in eligible_rows)
        outcome = {
            'status': 'scored' if coverage['complete'] else 'unscorable',
            'label': int(bool(eligible)) if coverage['complete'] else None,
            'eligible_detection_ids': eligible,
            'coverage_sha256': digest(coverage['batches']),
            'eligible_evidence_sha256': digest(
                sorted(
                    [{'id': r['id'], 'sha256': r['sha256'], 'available_at': r['available_at']} for r in eligible_rows],
                    key=lambda r: r['id'],
                )
            ),
            'expected_batches': coverage['expected_batches'],
            'covered_batches': coverage['covered_batches'],
            'gaps': coverage['gaps'],
            'publication_grace_hours': 6,
            'meaning': 'future_reference_satellite_orbital_detection_not_field_fire',
        }
        version = digest(outcome)
        with db:
            db.execute(
                'INSERT OR IGNORE INTO outcome(forecast_id,version_hash,evaluated_at,document) VALUES (?,?,?,?)',
                (row['id'], version, live.stamp(now), json.dumps(outcome, ensure_ascii=False, allow_nan=False)),
            )
        if coverage['complete']:
            scored.append(
                dict(outcome, probability=row['probability'], baseline_probability=row['baseline_probability'])
            )
        else:
            unscorable += 1
    positive = sum(r['label'] for r in scored)
    classes = set(r['label'] for r in scored)
    status = 'pending' if not scored else ('insufficient_classes' if len(classes) < 2 else 'collecting')
    return {
        'status': status,
        'issued_count': len(rows),
        'mature_count': len(rows) - pending,
        'scored_count': len(scored),
        'pending_count': pending,
        'unscorable_count': unscorable,
        'positive_count': positive,
        'model': _metrics(scored, 'probability'),
        'baseline': _metrics(scored, 'baseline_probability'),
        'model_sha256s': sorted(set(r.get('model_sha256') for r in rows if r.get('model_sha256'))),
        'uncertainty': {'status': 'unavailable', 'reason': 'overlapping_72h_windows_not_independent'},
        'reason_codes': [
            'PROSPECTIVE_ONLY',
            'NO_FIELD_VALIDATION',
            'NO_RELIABILITY_CLAIM',
            'LABELS_REQUIRE_72H_PLUS_6H_AND_COMPLETE_COVERAGE',
        ],
    }


def refresh_inpe(repo):
    root = repo / 'research/data/raw'
    root.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(root / 'inpe-poll-lock.sqlite3', timeout=60) as lease:
        lease.execute('BEGIN EXCLUSIVE')
        region = live.municipalities(root)
        with sqlite3.connect(root / 'inpe-live.sqlite3', timeout=60) as db:
            live.initialize(db)
            now = datetime.now(UTC)
            window = publication_slots(now - timedelta(hours=28), now)
            # Revisiting recent versions supports late source corrections. Older
            # raw versions remain preserved even when this acquisition changes.
            pending = []
            for slot in window:
                previous = db.execute(
                    'SELECT error FROM attempt WHERE slot=? ORDER BY seq DESC LIMIT 1', (live.stamp(slot),)
                ).fetchone()
                if not previous or previous[0] or slot >= now - timedelta(hours=6):
                    pending.append(slot)
            with ThreadPoolExecutor(max_workers=4) as pool:
                for item in pool.map(live.download, pending):
                    live.ingest(db, *item, region)


def _load_model(repo):
    path = repo / 'public/forecast/model.json'
    model = json.loads(path.read_text(encoding='utf8'))
    expected = model.get('sha256')
    if digest({k: v for k, v in model.items() if k != 'sha256'}) != expected:
        raise ValueError('MODEL_HASH_MISMATCH')
    if (
        model.get('schema_version') != 'foresttwin.forecast-model.v1'
        or model.get('reference_satellite') != REFERENCE
        or model.get('weather_model') != 'gfs_global'
        or model.get('horizon_hours') != 72
        or model.get('recent_detection_lag_hours') != 3
        or model.get('recent_detection_window_hours') != 24
    ):
        raise ValueError('MODEL_CONTRACT_MISMATCH')
    # The authorized local training command publishes an immutable version and
    # matching byte manifest before the mutable public artifact can be consumed.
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


def _model_region(repo, model):
    path = repo / 'research/data/raw/weather-ibge-2019.zip'
    payload = path.read_bytes()
    sha = hashlib.sha256(payload).hexdigest()
    if model.get('geometry_version') != '2019' or model.get('geometry_source_sha256') != sha:
        raise ValueError('MODEL_ORIGINAL_GEOMETRY_MISMATCH')
    # This is the original official polygon, not the simplified display copy.
    asset = RawAsset(
        'ibge-ms-2019',
        sha,
        path,
        datetime.now(UTC),
        'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/ms_municipios.zip',
        {},
    )
    frame = load_ms_municipalities(asset, '2019').to_crs(4326)
    return frame.loc[frame.CD_MUN.isin(live.CODES)].sort_values('CD_MUN')


def _features(as_of, code, weather, count):
    return {
        'month_sin': math.sin(2 * math.pi * (as_of.month - 1) / 12),
        'month_cos': math.cos(2 * math.pi * (as_of.month - 1) / 12),
        'hour_sin': math.sin(2 * math.pi * as_of.hour / 24),
        'hour_cos': math.cos(2 * math.pi * as_of.hour / 24),
        'temperature_c': weather['temperature_c'],
        'humidity_pct': weather['humidity_pct'],
        'wind_kmh': weather['wind_kmh'],
        'recent_detections_log1p': math.log1p(count),
        **{f'municipality_{c}': float(c == code) for c in sorted(live.CODES)},
    }


def _predict(model, features):
    names = model['feature_names']
    scaler = model['scaler']
    if not (len(names) == len(model['coefficients']) == len(scaler['mean']) == len(scaler['scale'])):
        raise ValueError('MODEL_DIMENSIONS_INVALID')
    logit = float(model['intercept'])
    for name, mean, scale, coefficient in zip(names, scaler['mean'], scaler['scale'], model['coefficients']):
        if not math.isfinite(scale) or scale <= 0:
            raise ValueError('MODEL_SCALE_INVALID')
        logit += (features[name] - mean) / scale * coefficient
    if not math.isfinite(logit):
        raise ValueError('MODEL_SCORE_NONFINITE')
    return 1 / (1 + math.exp(-max(-700, min(700, logit))))


def validate_model_inputs(model, features, as_of):
    if instant(model.get('frozen_at', model['generated_at'])) > as_of:
        raise ValueError('MODEL_FROZEN_AFTER_AS_OF')
    for name in model['feature_names']:
        value = features[name]
        bounds = model['training_ranges'][name]
        if not math.isfinite(value) or not bounds['min'] - 1e-8 <= value <= bounds['max'] + 1e-8:
            raise ValueError('OUT_OF_TRAINING_RANGE:' + name)


def collect(repo, *, refresh_sources=True):
    repo = Path(repo)
    source_errors = []
    if refresh_sources:
        for label, callback in [('INPE', lambda: refresh_inpe(repo)), ('GFS', lambda: weather_recent.collect(repo))]:
            try:
                callback()
            except Exception as exc:
                logging.exception('Forecast upstream collection failed: %s', label)
                source_errors.append(label + ':' + type(exc).__name__)
    try:
        model = _load_model(repo)
        model_error = None
    except (OSError, ValueError, KeyError, TypeError) as exc:
        model = None
        model_error = 'MODEL_UNAVAILABLE:' + type(exc).__name__
    try:
        weather_doc = json.loads((repo / LIVE_WEATHER).read_text(encoding='utf8'))
    except (OSError, ValueError):
        weather_doc = {}
    rawroot = repo / 'research/data/raw'
    rawroot.mkdir(parents=True, exist_ok=True)
    region = live.municipalities(rawroot)
    model_region = None
    geometry_error = None
    if model:
        try:
            model_region = _model_region(repo, model)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            geometry_error = 'MODEL_GEOMETRY_UNAVAILABLE:' + type(exc).__name__
    # Acquire all bytes before sampling the issue clock. The conservative
    # validation pass below forbids future validity and future acquisition.
    raw_cache = {}
    try:
        acquisitions = [
            json.loads(line)
            for line in (repo / 'research/data/open-meteo-recent/attempts.jsonl')
            .read_text(encoding='utf8')
            .splitlines()
        ]
    except (OSError, ValueError):
        acquisitions = []
    for entry in weather_doc.get('model_locations', []):
        if entry.get('sha256'):
            try:
                raw_cache[entry['sha256']] = (
                    repo / 'research/data/open-meteo-recent' / (entry['sha256'] + '.json')
                ).read_bytes()
            except OSError:
                pass
    # Freeze the persisted raw source before choosing the true issuance cutoff.
    # Concurrent collectors cannot change the evidence used by this cycle.
    inpe = sqlite3.connect(':memory:')
    with sqlite3.connect(rawroot / 'inpe-live.sqlite3', timeout=60) as source:
        live.initialize(source)
        source.backup(inpe)
    as_of = datetime.now(UTC)
    with inpe:
        parsed_cache = {}
        inputs = inpe_inputs(inpe, as_of, region=model_region, parsed_cache=parsed_cache)
        store = repo / 'research/data/live/forecast.sqlite3'
        store.parent.mkdir(parents=True, exist_ok=True)
        with sqlite3.connect(store, timeout=60) as db:
            initialize(db)
            if model:
                try:
                    pin_model(db, model['sha256'], as_of)
                    with db:
                        db.execute(
                            'INSERT OR IGNORE INTO model_artifact VALUES (?,?)',
                            (model['sha256'], json.dumps(model, ensure_ascii=False, allow_nan=False)),
                        )
                except ValueError as exc:
                    model_error = str(exc)
            forecasts = []
            for unit in region.itertuples():
                code = str(unit.CD_MUN)
                reasons = ['ORBITAL_TARGET_NOT_FIELD_FIRE', 'PROSPECTIVE_RELIABILITY_PENDING']
                failures = []
                if model_error:
                    failures.append(model_error)
                if geometry_error:
                    failures.append(geometry_error)
                if not inputs['complete']:
                    failures.append('INPE_27H_PUBLICATION_COVERAGE_INCOMPLETE')
                weather = None
                entry = next((e for e in weather_doc.get('model_locations', []) if e.get('code') == code), {})
                try:
                    weather = weather_input(repo, entry, as_of, raw_cache=raw_cache, acquisitions=acquisitions)
                except (OSError, ValueError, KeyError, TypeError) as exc:
                    failures.append('GFS_UNUSABLE:' + str(exc)[:100])
                features = None
                probability = None
                baseline = None
                if not failures:
                    features = _features(as_of, code, weather, inputs['counts'][code])
                    try:
                        validate_model_inputs(model, features, as_of)
                        probability = _predict(model, features)
                        baseline = float(model['baseline']['month_probabilities'][str(as_of.month)])
                        if not 0 <= baseline <= 1:
                            raise ValueError('BASELINE_INVALID')
                    except (ValueError, TypeError, KeyError, OverflowError) as exc:
                        probability = baseline = None
                        failures.append('MODEL_INPUT_OR_SCORE_INVALID:' + str(exc)[:100])
                inpe_summary = {k: v for k, v in inputs.items() if k not in ('detections', 'counts')}
                inpe_summary['count'] = inputs['counts'][code] if inputs['counts'] is not None else None
                evidence = {
                    'weather': weather,
                    'inpe': inpe_summary,
                    'geometry': {
                        'version': '2019' if model_region is not None else '2023',
                        'sha256': model['geometry_source_sha256'] if model_region is not None else live.GEOMETRY,
                    },
                }
                input_hash = digest(evidence)
                with db:
                    db.execute(
                        'INSERT OR IGNORE INTO input_artifact VALUES (?,?)',
                        (input_hash, json.dumps(evidence, ensure_ascii=False, allow_nan=False)),
                    )
                row = {
                    'id': digest([code, live.stamp(as_of), model.get('sha256') if model else None, input_hash]),
                    'municipality_code': code,
                    'municipality_name': unit.NM_MUN,
                    'as_of': live.stamp(as_of),
                    'horizon_end': live.stamp(as_of + HORIZON),
                    'horizon_hours': 72,
                    'status': 'abstained' if failures else 'issued',
                    'probability': probability,
                    'baseline_probability': baseline,
                    'reason_codes': reasons + failures,
                    'features': features,
                    'inputs': evidence,
                    'input_sha256': input_hash,
                    'model_version': model.get('model_version') if model else None,
                    'model_sha256': model.get('sha256') if model else None,
                    'threshold': model.get('threshold') if model else None,
                    'feature_set_version': model.get('feature_set_version', model.get('feature_set'))
                    if model
                    else None,
                    'quality': {'status': 'insufficient' if failures else 'experimental', 'field_validated': False},
                    'uncertainty': 'not_estimated',
                }
                forecasts.append(record_forecast(db, row, model['sha256'] if model else 'unavailable'))
            reliability = evaluate_outcomes(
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
        'kind': 'prospective_orbital_forecast',
        'data_origin': 'external',
        'as_of': live.stamp(as_of),
        'generated_at': live.stamp(datetime.now(UTC)),
        'horizon_hours': 72,
        'model': (
            {
                'version': model.get('model_version') if model else None,
                'sha256': model.get('sha256') if model else None,
                'feature_set_version': model.get('feature_set_version', model.get('feature_set')) if model else None,
                'reference_satellite': REFERENCE,
                'training_availability_assumption': '3h_assumed_delay_not_live_actual_publication',
            }
            if model
            else None
        ),
        'forecasts': forecasts,
        'reliability': reliability,
        'source_errors': source_errors,
    }
    live.publish(repo / FORECAST_LIVE, result)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--repo-root', type=Path, default=Path.cwd())
    parser.add_argument('--watch', action='store_true')
    parser.add_argument('--no-refresh-sources', action='store_true')
    parser.add_argument('--no-shadow', action='store_true', help='skip the v2 shadow issuance (ADR 0007)')
    args = parser.parse_args()
    while True:
        try:
            doc = collect(args.repo_root.resolve(), refresh_sources=not args.no_refresh_sources)
            print(
                f'{doc["as_of"]} | forecast72h | '
                + ', '.join(f'{r["municipality_code"]}:{r["status"]}' for r in doc['forecasts']),
                flush=True,
            )
        except Exception:
            if not args.watch:
                raise
            logging.exception('Forecast cycle failed')
        if not args.no_shadow:
            # The v2 shadow runs after v1 and can never block or alter it.
            from . import forecast_shadow

            try:
                shadow = forecast_shadow.collect(args.repo_root.resolve())
                print(
                    f'{shadow["as_of"]} | forecast72h v2 shadow | '
                    + ', '.join(f'{r["municipality_code"]}:{r["status"]}' for r in shadow['forecasts']),
                    flush=True,
                )
            except Exception:
                logging.exception('Shadow forecast cycle failed')
        if not args.watch:
            return
        time.sleep(600)


if __name__ == '__main__':
    main()
