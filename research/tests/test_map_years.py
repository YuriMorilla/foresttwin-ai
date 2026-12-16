"""Map-only yearly slices (ADR 0014): parsing, filters, provenance, partial-year rules."""

from datetime import date, datetime, timezone

import pytest

from foresttwin_study import map_years
from foresttwin_study.contracts import Detection

HEADER = (
    'id,lat,lon,data_hora_gmt,satelite,municipio,estado,pais,municipio_id,estado_id,pais_id,'
    'numero_dias_sem_chuva,precipitacao,risco_fogo,bioma,frp\n'
)


def row(id_, lat, lon, when, sat='AQUA_M-T', state='MATO GROSSO DO SUL', city='TRÊS LAGOAS'):
    return f'{id_},{lat},{lon},{when},{sat},{city},{state},Brasil,5008305,50,33,1,0.0,0.5,Cerrado,10.0\n'


def test_all_satellite_csv_keeps_only_reference_satellite_in_ms():
    payload = (
        HEADER
        + row('a', -20.7, -51.7, '2026-08-01 17:40:00')
        + row('b', -20.7, -51.7, '2026-08-01 17:40:00', sat='NOAA-20')
        + row('c', -10.0, -40.0, '2026-08-01 17:40:00', state='CEARÁ')
        + row('a', -20.7, -51.7, '2026-08-01 17:40:00')
    ).encode('utf-8')
    detections, audit = map_years.parse_all_satellite_csv(payload, 'f' * 64, year=2026)
    assert [d.id for d in detections] == ['a']
    assert detections[0].observed_at == datetime(2026, 8, 1, 17, 40, tzinfo=timezone.utc)
    assert detections[0].asset_sha256 == 'f' * 64
    assert audit == {'total_rows': 4, 'reference_ms_rows': 2, 'accepted_rows': 1, 'duplicate_rows': 1}


def test_all_satellite_csv_rejects_other_year_and_bad_schema():
    with pytest.raises(ValueError, match='year'):
        map_years.parse_all_satellite_csv(
            (HEADER + row('a', -20, -51, '2025-12-31 23:59:00')).encode(), 'f' * 64, year=2026
        )
    with pytest.raises(ValueError, match='schema'):
        map_years.parse_all_satellite_csv(b'id,lat\n1,2\n', 'f' * 64, year=2026)


def test_files_for_current_year_use_monthly_then_daily_after_monthly_coverage():
    today = date(2026, 12, 15)
    monthly = map_years.monthly_urls(today)
    assert monthly[0].endswith('/mensal/Brasil/focos_mensal_br_202601.csv')
    assert monthly[-1].endswith('/mensal/Brasil/focos_mensal_br_202612.csv')
    assert len(monthly) == 12
    daily = map_years.daily_urls(last_covered=date(2026, 12, 14), today=today)
    assert [u.rsplit('_', 1)[1] for u in daily] == ['20261215.csv']
    assert map_years.daily_urls(last_covered=date(2026, 12, 15), today=today) == []


def test_month_cache_is_reused_only_when_settled():
    now = datetime(2026, 12, 15, tzinfo=timezone.utc)
    old = datetime(2026, 9, 1, tzinfo=timezone.utc)
    recent = datetime(2026, 12, 14, tzinfo=timezone.utc)
    # A month that ended long ago keeps its first settled copy.
    assert map_years.month_is_settled(2026, 1, retrieved_at=old, now=now)
    # The current month and a month retrieved before it settled are refetched.
    assert not map_years.month_is_settled(2026, 12, retrieved_at=recent, now=now)
    assert not map_years.month_is_settled(2026, 8, retrieved_at=datetime(2026, 9, 2, tzinfo=timezone.utc), now=now)
    assert map_years.month_is_settled(2026, 8, retrieved_at=datetime(2026, 11, 5, tzinfo=timezone.utc), now=now)


class _Frame:
    """Stand-in for the IBGE frame: assign_detections is monkeypatched below."""


def test_year_document_keeps_region_points_with_provenance(monkeypatch):
    import pandas as pd

    detections = [
        Detection('in', datetime(2026, 8, 1, 17, 40, tzinfo=timezone.utc), -20.7, -51.7, 'TRÊS LAGOAS', 2026, 'a' * 64),
        Detection(
            'out', datetime(2026, 8, 2, 17, 40, tzinfo=timezone.utc), -21.5, -54.0, 'CAMPO GRANDE', 2026, 'a' * 64
        ),
    ]

    def fake_assign(items, frame):
        return pd.DataFrame(
            [
                {**d.__dict__, 'municipality_code': code, 'on_boundary': False, 'source_disagreement': False}
                for d, code in zip(items, ['5008305', '5002704'])
            ]
        ), None

    monkeypatch.setattr(map_years, 'assign_detections', fake_assign)
    retrieved = datetime(2026, 12, 15, 10, tzinfo=timezone.utc)
    sources = [
        {
            'id': 'inpe-mensal-202608',
            'kind': 'monthly',
            'url': 'https://dataserver-coids.inpe.br/x.csv',
            'sha256': 'a' * 64,
            'retrieved_at': retrieved,
        }
    ]
    doc = map_years.year_document(
        2026,
        detections,
        _Frame(),
        {'5008305'},
        sources,
        coverage_through=date(2026, 12, 15),
        as_of=retrieved,
    )
    assert doc['schema_version'] == 'foresttwin.study-year.v1'
    assert doc['status'] == 'partial_provisional'
    assert doc['role'] == 'outside_protocol'
    assert doc['coverage'] == {'from': '2026-01-01', 'through': '2026-12-15'}
    assert [p['id'] for p in doc['detections']] == ['in']
    point = doc['detections'][0]
    assert point['source_id'] == 'inpe-mensal-202608'
    assert point['available_at'] == '2026-12-15T10:00:00Z'
    assert point['kind'] == 'orbital_unconfirmed'
    assert doc['sources'][0]['retrieved_at'] == '2026-12-15T10:00:00Z'
    assert map_years.digest_ok(doc)


def test_year_roles_follow_the_protocol():
    assert map_years.ROLES == {
        2021: 'training',
        2022: 'training',
        2023: 'validation',
        2024: 'excluded',
        2025: 'test',
    }
    assert map_years.role_for(2026) == 'outside_protocol'
