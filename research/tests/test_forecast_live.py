import hashlib
import json
import sqlite3
from datetime import UTC, datetime, timedelta

import geopandas as gpd
import pytest
from shapely.geometry import box

from foresttwin_study import forecast_live as f
from foresttwin_study import live

NOW = datetime(2026, 12, 2, 12, 4, tzinfo=UTC)


@pytest.fixture
def inpe():
    db = sqlite3.connect(':memory:')
    live.initialize(db)
    return db


def seed(db, slots, satellite='AQUA_M-T', observed=None, at=None):
    region = gpd.GeoDataFrame(
        {'CD_MUN': ['5000203'], 'NM_MUN': ['Água Clara']}, geometry=[box(-53, -22, -51, -19)], crs=4326
    )
    for slot in slots:
        row = '' if observed is None else f'-20,-52,{satellite},{observed:%Y-%m-%d %H:%M:%S}\n'
        live.ingest(
            db,
            slot,
            ('lat,lon,satelite,data\n' + row).encode(),
            live.stamp(at or NOW - timedelta(minutes=1)),
            None,
            region,
        )


def test_coverage_uses_full_persisted_window_and_reference_satellite(inpe):
    expected = f.publication_slots(NOW - timedelta(hours=27), NOW)
    seed(inpe, expected, observed=NOW - timedelta(hours=4))
    result = f.inpe_inputs(inpe, NOW)
    assert result['complete'] is True
    assert result['counts']['5000203'] == 1
    assert result['reference_satellite'] == 'AQUA_M-T'
    assert len(result['batches']) == len(expected)


def test_current_24h_snapshot_cannot_establish_27h_feature_coverage(inpe):
    seed(inpe, live.slots(NOW, 144))
    result = f.inpe_inputs(inpe, NOW)
    assert result['complete'] is False
    assert result['counts'] is None
    assert len(result['gaps']) >= 18


@pytest.mark.parametrize(
    'satellite,offset,expected',
    [
        ('AQUA_M-T', 4, 1),
        ('AQUA', 4, 0),
        ('NOAA-20', 4, 0),
        ('AQUA_M-T', 2, 0),
        ('AQUA_M-T', 27, 0),
        ('AQUA_M-T', 3, 1),
    ],
)
def test_count_target_and_exact_lag_bounds(inpe, satellite, offset, expected):
    seed(inpe, f.publication_slots(NOW - timedelta(hours=27), NOW), satellite, NOW - timedelta(hours=offset))
    assert f.inpe_inputs(inpe, NOW)['counts']['5000203'] == expected


def test_newly_obtained_inputs_are_never_backdated(inpe):
    seed(inpe, f.publication_slots(NOW - timedelta(hours=27), NOW), at=NOW + timedelta(seconds=1))
    assert not f.inpe_inputs(inpe, NOW)['complete']


def test_original_model_geometry_reparses_full_raw_not_filtered_snapshot(inpe):
    slots = f.publication_slots(NOW - timedelta(hours=27), NOW)
    # These coordinates are outside the monitor region used for persisted rows.
    seed(inpe, slots, observed=NOW - timedelta(hours=4))
    geometry = gpd.GeoDataFrame(
        {'CD_MUN': ['5002308'], 'NM_MUN': ['Brasilândia']}, geometry=[box(-53, -22, -51, -19)], crs=4326
    )
    result = f.inpe_inputs(inpe, NOW, region=geometry)
    assert result['counts']['5002308'] == 1
    assert result['counts']['5000203'] == 0


def test_date_only_batch_is_scoped_and_never_given_an_invented_time(inpe):
    region = gpd.GeoDataFrame(
        {'CD_MUN': ['5000203'], 'NM_MUN': ['Água Clara']}, geometry=[box(-53, -22, -51, -19)], crs=4326
    )
    payload = b'lat,lon,satelite,data\n-20,-52,AQUA_M-T,2026-12-02\n'
    slot = (NOW - timedelta(minutes=10)).replace(minute=50)
    live.ingest(inpe, slot, payload, live.stamp(NOW), None, region)
    midnight = datetime(2026, 12, 2, tzinfo=UTC)
    # End equal to date start still intersects (start,end].
    with pytest.raises(ValueError, match='DATE_ONLY_OVERLAPS_TARGET'):
        f.parse_for_window(payload, live.stamp(NOW), region, midnight - timedelta(days=1), midnight)
    total, rows, anomalies = f.parse_for_window(
        payload, live.stamp(NOW), region, midnight - timedelta(days=1), midnight - timedelta(seconds=1)
    )
    assert total == 1 and rows == []
    assert anomalies[0]['reason'] == 'date_interval_disjoint_from_target'
    # Start equal to the next day safely excludes the entire date interval.
    assert (
        f.parse_for_window(
            payload, live.stamp(NOW), region, midnight + timedelta(days=1), midnight + timedelta(days=2)
        )[1]
        == []
    )
    cache = {}
    kwargs = dict(region=region, parsed_cache=cache)
    accepted = f._coverage(
        inpe,
        slot,
        slot + timedelta(minutes=10),
        NOW,
        observation_window=(midnight - timedelta(days=1), midnight - timedelta(seconds=1)),
        **kwargs,
    )
    assert accepted['complete']
    assert accepted['batches'][0]['accepted_for_observation_window']['end'] == live.stamp(
        midnight - timedelta(seconds=1)
    )
    ambiguous = f._coverage(
        inpe,
        slot,
        slot + timedelta(minutes=10),
        NOW,
        observation_window=(midnight - timedelta(days=1), midnight),
        **kwargs,
    )
    assert not ambiguous['complete']


def test_invalid_latest_revision_is_a_coverage_gap(inpe):
    slots = f.publication_slots(NOW - timedelta(hours=27), NOW)
    seed(inpe, slots)
    with inpe:
        inpe.execute(
            'INSERT INTO attempt(slot,at,hash,error) VALUES (?,?,?,?)',
            (live.stamp(slots[0]), live.stamp(NOW), None, 'HTTP 503'),
        )
    assert not f.inpe_inputs(inpe, NOW)['complete']


def test_weather_requires_verified_raw_actual_availability_and_nonfuture_validity(tmp_path):
    from foresttwin_study.weather_recent import MODEL_FIELDS

    payload = {
        'utc_offset_seconds': 0,
        'current_units': {'time': 'iso8601', 'interval': 'seconds'},
        'current': {'time': '2026-12-02T12:00', 'interval': 900},
    }
    values = [25, 50, 0, 10, 120]
    for (name, (_, unit, _, _)), value in zip(MODEL_FIELDS.items(), values):
        payload['current_units'][name] = unit
        payload['current'][name] = value
    raw = json.dumps(payload).encode()
    digest = hashlib.sha256(raw).hexdigest()
    directory = tmp_path / 'research/data/open-meteo-recent'
    directory.mkdir(parents=True)
    (directory / (digest + '.json')).write_bytes(raw)
    from foresttwin_study.weather_recent import normalize_model

    entry = dict(
        code='5000203',
        model='gfs_global',
        kind='model_estimate',
        status='available',
        retrieved_at=live.stamp(NOW - timedelta(minutes=1)),
        source_url='https://api.open-meteo.com/v1/forecast',
        sha256=digest,
        **normalize_model(payload, NOW),
    )
    (directory / 'attempts.jsonl').write_text(
        json.dumps(
            dict(
                code=entry['code'],
                sha256=digest,
                source_url=entry['source_url'],
                retrieved_at=entry['retrieved_at'],
                status='available',
            )
        )
        + '\n',
        encoding='utf8',
    )
    assert f.weather_input(tmp_path, entry, NOW)['available_at'] == entry['retrieved_at']
    for key, value in [
        ('retrieved_at', live.stamp(NOW + timedelta(seconds=1))),
        ('status', 'stale'),
        ('valid_at', live.stamp(NOW + timedelta(minutes=1))),
    ]:
        with pytest.raises(ValueError):
            f.weather_input(tmp_path, dict(entry, **{key: value}), NOW)
    (directory / (digest + '.json')).write_bytes(b'corrupt')
    with pytest.raises(ValueError):
        f.weather_input(tmp_path, entry, NOW)


def test_weather_cannot_claim_acquisition_missing_from_raw_audit(tmp_path):
    directory = tmp_path / 'research/data/open-meteo-recent'
    directory.mkdir(parents=True)
    entry = {
        'status': 'available',
        'kind': 'model_estimate',
        'model': 'gfs_global',
        'code': '5000203',
        'valid_at': live.stamp(NOW - timedelta(minutes=1)),
        'retrieved_at': live.stamp(NOW - timedelta(minutes=1)),
        'sha256': 'a' * 64,
        'source_url': 'https://api.open-meteo.com/v1/forecast',
    }
    with pytest.raises(ValueError, match='GFS_ACQUISITION_NOT_VERIFIED'):
        f.weather_input(tmp_path, entry, NOW, raw_cache={'a' * 64: b'{}'}, acquisitions=[])


def test_issuances_are_immutable_and_idempotent_per_hour():
    db = sqlite3.connect(':memory:')
    f.initialize(db)
    row = {
        'id': 'a',
        'municipality_code': '5000203',
        'as_of': live.stamp(NOW),
        'status': 'issued',
        'probability': 0.2,
        'horizon_end': live.stamp(NOW + timedelta(hours=72)),
    }
    assert f.record_forecast(db, row, 'm' * 64) == row
    later = dict(
        row,
        id='b',
        as_of=live.stamp(NOW + timedelta(minutes=15)),
        probability=0.9,
        horizon_end=live.stamp(NOW + timedelta(hours=72, minutes=15)),
    )
    assert f.record_forecast(db, later, 'm' * 64) == row
    assert db.execute('SELECT count(*) FROM forecast').fetchone()[0] == 1
    with pytest.raises(sqlite3.IntegrityError):
        db.execute('DELETE FROM forecast')


def test_abstention_does_not_block_later_valid_issuance_same_hour():
    db = sqlite3.connect(':memory:')
    f.initialize(db)
    row = {'id': 'a', 'municipality_code': '5000203', 'as_of': live.stamp(NOW), 'status': 'abstained'}
    f.record_forecast(db, row, 'm' * 64)
    issued = dict(row, id='b', status='issued', horizon_end=live.stamp(NOW + timedelta(hours=72)))
    assert f.record_forecast(db, issued, 'm' * 64)['status'] == 'issued'
    assert db.execute('SELECT count(*) FROM issuance_attempt').fetchone()[0] == 2


def test_model_availability_and_ood_are_fail_closed():
    model = {
        'generated_at': live.stamp(NOW + timedelta(seconds=1)),
        'feature_names': ['temperature_c'],
        'training_ranges': {'temperature_c': {'min': 10, 'max': 30}},
    }
    with pytest.raises(ValueError, match='MODEL_FROZEN_AFTER_AS_OF'):
        f.validate_model_inputs(model, {'temperature_c': 25}, NOW)
    model['generated_at'] = live.stamp(NOW - timedelta(minutes=1))
    f.validate_model_inputs(model, {'temperature_c': 25}, NOW)
    with pytest.raises(ValueError, match='OUT_OF_TRAINING_RANGE'):
        f.validate_model_inputs(model, {'temperature_c': 40}, NOW)


def test_forecast_rejects_wrong_horizon_before_persisting():
    db = sqlite3.connect(':memory:')
    f.initialize(db)
    row = {
        'id': 'a',
        'municipality_code': '5000203',
        'as_of': live.stamp(NOW),
        'status': 'issued',
        'probability': 0.2,
        'horizon_end': live.stamp(NOW + timedelta(hours=71)),
    }
    with pytest.raises(ValueError, match='72h'):
        f.record_forecast(db, row, 'm' * 64)
    assert db.execute('SELECT count(*) FROM forecast').fetchone()[0] == 0


def test_prospective_cohort_pins_one_immutable_model():
    db = sqlite3.connect(':memory:')
    f.initialize(db)
    f.pin_model(db, 'a' * 64, NOW)
    f.pin_model(db, 'a' * 64, NOW + timedelta(hours=1))
    with pytest.raises(ValueError, match='NEW_COHORT_REQUIRED'):
        f.pin_model(db, 'b' * 64, NOW + timedelta(hours=1))
    assert db.execute('SELECT hash FROM model_pin').fetchone()[0] == 'a' * 64
    with pytest.raises(sqlite3.IntegrityError):
        db.execute('DELETE FROM model_pin')


def test_outcomes_wait_72h_plus_grace_and_require_complete_future_coverage(inpe):
    db = sqlite3.connect(':memory:')
    f.initialize(db)
    row = {
        'id': 'a',
        'municipality_code': '5000203',
        'as_of': live.stamp(NOW),
        'status': 'issued',
        'probability': 0.2,
        'baseline_probability': 0.1,
        'horizon_end': live.stamp(NOW + timedelta(hours=72)),
    }
    f.record_forecast(db, row, 'm' * 64)
    assert f.evaluate_outcomes(db, inpe, NOW + timedelta(hours=77))['pending_count'] == 1
    result = f.evaluate_outcomes(db, inpe, NOW + timedelta(hours=79))
    assert result['unscorable_count'] == 1
    assert result['scored_count'] == 0
    assert result['model']['brier'] is None
    slots = f.publication_slots(NOW, NOW + timedelta(hours=78))
    seed(inpe, slots, 'NOAA-20', NOW + timedelta(hours=1), at=NOW + timedelta(hours=78))
    result = f.evaluate_outcomes(db, inpe, NOW + timedelta(hours=79))
    assert result['scored_count'] == 1
    assert result['positive_count'] == 0
    assert result['model']['average_precision'] is None
    assert result['baseline']['brier'] == pytest.approx(0.01)
    assert result['model']['brier'] == pytest.approx(0.04)
    # A genuinely late reference detection creates an outcome version, not a rewrite.
    late_slot = (NOW + timedelta(hours=79)).replace(minute=0)
    seed(inpe, [late_slot], 'AQUA_M-T', NOW + timedelta(hours=1), at=NOW + timedelta(hours=80))
    result = f.evaluate_outcomes(db, inpe, NOW + timedelta(hours=81))
    assert result['positive_count'] == 1
    assert db.execute('SELECT count(*) FROM outcome WHERE forecast_id=?', ('a',)).fetchone()[0] == 3
    with pytest.raises(sqlite3.IntegrityError):
        db.execute('DELETE FROM outcome')
    suspended = f.evaluate_outcomes(
        db, inpe, NOW + timedelta(hours=82), unavailable_reason='MODEL_GEOMETRY_UNAVAILABLE'
    )
    assert suspended['scored_count'] == 0
    assert suspended['unscorable_count'] == 1
