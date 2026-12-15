import hashlib
import zipfile
from datetime import datetime, timezone

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import Point, Polygon, box

from foresttwin_study.contracts import Detection, RawAsset
from foresttwin_study.geography import (
    assign_detections,
    compare_assignments,
    load_ms_municipalities,
    study_region_ids,
    study_region_manifest,
    to_wgs84,
)


def archive(tmp_path, frame):
    directory = tmp_path / 'shape'
    directory.mkdir(exist_ok=True)
    frame = frame.drop(columns='geometry_version', errors='ignore')
    if frame.crs is None:
        with pytest.warns(UserWarning, match="'crs' was not provided"):
            frame.to_file(directory / 'municipalities.shp', encoding='UTF-8')
    else:
        frame.to_file(directory / 'municipalities.shp', encoding='UTF-8')
    path = tmp_path / 'municipalities.zip'
    with zipfile.ZipFile(path, 'w') as output:
        for member in directory.iterdir():
            output.write(member, member.name)
    return RawAsset(
        'ibge-test',
        hashlib.sha256(path.read_bytes()).hexdigest(),
        path,
        datetime(2026, 10, 15, tzinfo=timezone.utc),
        'https://geoftp.ibge.gov.br/test.zip',
        {},
    )


def municipalities(codes=('5000001', '5000002'), shapes=None, version='2019', names=None):
    return gpd.GeoDataFrame(
        {
            'CD_MUN': list(codes),
            'NM_MUN': list(names or codes),
            'geometry_version': version,
        },
        geometry=shapes or [box(-52, -21, -51, -20), box(-51, -21, -50, -20)],
        crs=4674,
    )


def detection(identifier='focus', lon=-51.5, lat=-20.5, name='5000001'):
    return Detection(identifier, datetime(2025, 1, 1, tzinfo=timezone.utc), lat, lon, name, 2025, 'a' * 64)


@pytest.mark.parametrize('invalid', ['crs', 'polygon'])
def test_rejects_missing_crs_and_invalid_polygon(tmp_path, invalid):
    frame = municipalities()
    if invalid == 'crs':
        frame = frame.set_crs(None, allow_override=True)
    else:
        frame.loc[0, 'geometry'] = Polygon([(0, 0), (1, 1), (0, 1), (1, 0), (0, 0)])
    with pytest.raises(ValueError, match='CRS|Invalid polygon'):
        load_ms_municipalities(archive(tmp_path, frame), '2019')


def test_area_uses_projected_meters(tmp_path):
    loaded = load_ms_municipalities(archive(tmp_path, municipalities()), '2019')
    # One degree square at 20 S is about 11,550 km², not one square metre.
    assert 11_000_000_000 < loaded.loc[0, 'area_m2'] < 12_000_000_000
    assert loaded.crs.to_epsg() == 4674
    assert loaded.geometry_version.tolist() == ['2019', '2019']
    assert loaded.attrs['area_crs'] == 'EPSG:6933'
    assert loaded.attrs['asset_sha256']
    assert to_wgs84(loaded).crs.to_epsg() == 4326
    assert loaded.crs.to_epsg() == 4674


@pytest.mark.parametrize('mutation', ['duplicate', 'non_ms', 'missing', 'point'])
def test_rejects_invalid_municipal_membership_and_schema(tmp_path, mutation):
    frame = municipalities()
    if mutation == 'duplicate':
        frame.loc[1, 'CD_MUN'] = '5000001'
    elif mutation == 'non_ms':
        frame.loc[1, 'CD_MUN'] = '3500001'
    elif mutation == 'missing':
        frame = frame.drop(columns='CD_MUN')
    else:
        frame.geometry = [Point(-51.5, -20.5), Point(-50.5, -20.5)]
    with pytest.raises(ValueError):
        load_ms_municipalities(archive(tmp_path, frame), '2019')


def test_region_unions_neighbors_across_versions():
    old = municipalities(('5000001', '5000002', '5000003'), [box(0, 0, 1, 1), box(1, 1, 2, 2), box(3, 0, 4, 1)])
    new = municipalities(('5000001', '5000002', '5000003'), [box(0, 0, 1, 1), box(3, 0, 4, 1), box(1, 0, 2, 1)], '2023')
    assert study_region_ids(old, new, '5000001') == {'5000001', '5000002', '5000003'}
    manifest = study_region_manifest(old, new, '5000001')
    assert manifest['tres_lagoas_code'] == '5000001'
    assert [item['code'] for item in manifest['municipalities']] == ['5000001', '5000002', '5000003']


def test_boundary_point_has_one_stable_ibge_code():
    frame = municipalities(names=('Incorrect name', '5000001'))
    rows, audit = assign_detections([detection(lon=-51, name='5000001')], frame)
    reverse, _ = assign_detections([detection(lon=-51)], frame.iloc[::-1])
    assert rows.municipality_code.tolist() == ['5000001']
    assert reverse.municipality_code.tolist() == ['5000001']
    assert rows.loc[0, 'candidate_codes'] == ('5000001', '5000002')
    assert audit.boundary_rows == 1
    assert audit.assigned_rows == 1


def test_source_municipality_disagreement_is_audited():
    rows, audit = assign_detections([detection(name='Wrong'), detection('outside', -60)], municipalities())
    assert rows.loc[0, 'source_municipality'] == 'Wrong'
    assert rows.loc[0, 'municipality_code'] == '5000001'
    assert bool(rows.loc[0, 'source_disagreement'])
    assert pd.isna(rows.loc[1, 'municipality_code'])
    assert audit.source_disagreements == 1
    assert audit.unmatched_rows == 1
    assert audit.total_rows == 2


def test_cross_version_assignment_difference_is_audited():
    detections = [detection(), detection('same', -50.5)]
    old = municipalities()
    new = municipalities(shapes=[box(-52, -21, -51.8, -20), box(-51.8, -21, -50, -20)], version='2023')
    left, _ = assign_detections(detections, old)
    right, _ = assign_detections(detections[::-1], new)
    differences = compare_assignments(left, right)
    assert differences.id.tolist() == ['focus']
    assert differences.municipality_code_2019.tolist() == ['5000001']
    assert differences.municipality_code_2023.tolist() == ['5000002']
    with pytest.raises(ValueError, match='same observations'):
        compare_assignments(left, right.iloc[:1])


def test_invalid_coordinate_exposes_audit():
    with pytest.raises(ValueError) as error:
        assign_detections([detection(lat=float('nan'))], municipalities())
    assert error.value.audit.invalid_rows == 1


def test_empty_assignments_and_unmatched_comparison():
    old, audit = assign_detections([], municipalities())
    new, _ = assign_detections([], municipalities(version='2023'))
    assert audit.total_rows == 0
    assert compare_assignments(old, new).empty
    old, _ = assign_detections([detection(lon=-60)], municipalities())
    new, _ = assign_detections([detection(lon=-60)], municipalities(version='2023'))
    assert compare_assignments(old, new).empty


def test_rejects_partial_geometry_version():
    frame = municipalities()
    frame.loc[1, 'geometry_version'] = None
    with pytest.raises(ValueError, match='geometry_version'):
        assign_detections([detection()], frame)
