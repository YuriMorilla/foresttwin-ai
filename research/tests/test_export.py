import hashlib
import json
import zipfile
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import geopandas as gpd
import pandas as pd
import pytest
from shapely.geometry import box

from foresttwin_study.cli import _publish_directory, _quality_rows, build
from foresttwin_study.contracts import Detection, RawAsset
from foresttwin_study.evaluation import EvaluationReport
from foresttwin_study.export import export_evaluation, export_study_snapshot, json_bytes


@pytest.fixture
def inputs(tmp_path):
    assets = []
    for key, host in [('inpe-ref-2025', 'dataserver-coids.inpe.br'), ('ibge-ms-2023', 'geoftp.ibge.gov.br')]:
        path = tmp_path / f'{key}.zip'
        path.write_bytes(key.encode())
        assets.append(
            RawAsset(
                key,
                hashlib.sha256(path.read_bytes()).hexdigest(),
                path,
                datetime(2026, 10, 15, tzinfo=timezone.utc),
                f'https://{host}/{key}.zip',
                {},
            )
        )
    frame = gpd.GeoDataFrame(
        {
            'CD_MUN': ['5008305', '5000203'],
            'NM_MUN': ['Três Lagoas', 'Água Clara'],
            'geometry_version': '2023',
            'area_m2': [1e10, 1e10],
        },
        geometry=[box(-52, -21, -51, -20), box(-51, -21, -50, -20)],
        crs=4674,
    )
    frame.attrs = {'asset_sha256': assets[1].sha256, 'source_crs': 'EPSG:4674', 'area_crs': 'EPSG:6933'}
    detections = [
        Detection(
            'inside',
            datetime(2025, 2, 1, tzinfo=timezone.utc),
            -20.5,
            -51.5,
            'Wrong source name',
            2025,
            assets[0].sha256,
        ),
        Detection(
            'other', datetime(2025, 3, 1, tzinfo=timezone.utc), -20.5, -50.5, 'Água Clara', 2025, assets[0].sha256
        ),
        Detection('unmatched', datetime(2025, 4, 1, tzinfo=timezone.utc), -10, -40, 'Outside', 2025, assets[0].sha256),
    ]
    return detections, frame, {'5008305'}, assets


def snapshot(inputs, tmp_path):
    target = tmp_path / 'ms.json'
    export_study_snapshot(*inputs, target)
    return json.loads(target.read_text(encoding='utf-8'))


def test_snapshot_has_real_sources_no_farm_or_plot(inputs, tmp_path):
    result = snapshot(inputs, tmp_path)
    assert result['schema_version'] == '1.0'
    assert result['data_origin'] == 'external'
    assert result['year'] == 2025
    assert [point['id'] for point in result['detections']] == ['inside']
    point = result['detections'][0]
    assert point['kind'] == 'orbital_unconfirmed'
    assert point['municipality_code'] == '5008305'
    assert point['source_id'] == 'inpe-ref-2025'
    assert point['data_origin'] == 'external'
    assert point['source_municipality'] == 'Wrong source name'
    assert point['source_disagreement'] is True
    assert len(result['municipalities']) == 1
    assert result['municipalities'][0]['geometry']['type'] in ('Polygon', 'MultiPolygon')
    assert result['municipalities'][0]['geometry_version'] == '2023'
    assert all(len(source['sha256']) == 64 for source in result['sources'])
    assert 'centro do pixel' in result['caveats']['pixel_center']
    assert not {'farm', 'plots', 'dangers', 'priorities'}.intersection(result)
    assert result['audits']['map_assignment']['unmatched_rows'] == 1
    assert result['audits']['map_assignment']['source_disagreements'] == 1
    assert result['audits']['regional_detection_count'] == 1


def test_observed_available_ingested_as_of_order(inputs, tmp_path):
    result = snapshot(inputs, tmp_path)
    point = result['detections'][0]
    assert point['observed_at'] < point['available_at'] == point['ingested_at'] <= result['as_of']
    assert point['available_at'] == '2026-10-15T00:00:00Z'
    assert result['historical'] is True
    assert result['caveats']['historical_replay'] is False
    changed = list(inputs)
    changed[3] = [replace(asset, retrieved_at=datetime(2024, 1, 1, tzinfo=timezone.utc)) for asset in inputs[3]]
    with pytest.raises(ValueError, match='retrieval|available|observation'):
        snapshot(changed, tmp_path)


def test_export_is_deterministic_for_same_inputs(inputs, tmp_path):
    first, second = tmp_path / 'first.json', tmp_path / 'second.json'
    export_study_snapshot(*inputs, first)
    reordered = [inputs[0][::-1], inputs[1].iloc[::-1], inputs[2], inputs[3][::-1]]
    export_study_snapshot(*reordered, second)
    assert first.read_bytes() == second.read_bytes()


@pytest.mark.parametrize('missing', [None, float('nan'), pd.NA])
def test_quality_records_serialize_missing_codes_as_null_without_dropping_rows(missing):
    rows = pd.DataFrame(
        [
            {
                'id': 'unmatched',
                'asset_sha256': 'a' * 64,
                'municipality_code': missing,
                'source_municipality': 'Outside',
                'source_disagreement': False,
                'on_boundary': False,
            },
            {
                'id': 'disagreement',
                'asset_sha256': 'a' * 64,
                'municipality_code': '5000203',
                'source_municipality': 'Other name',
                'source_disagreement': True,
                'on_boundary': False,
            },
            {
                'id': 'boundary',
                'asset_sha256': 'a' * 64,
                'municipality_code': '5008305',
                'source_municipality': 'Três Lagoas',
                'source_disagreement': False,
                'on_boundary': True,
            },
            {
                'id': 'clean',
                'asset_sha256': 'a' * 64,
                'municipality_code': '5008305',
                'source_municipality': 'Três Lagoas',
                'source_disagreement': False,
                'on_boundary': False,
            },
        ]
    )
    payload = json_bytes(_quality_rows(rows))
    records = json.loads(payload)
    assert [row['id'] for row in records] == ['boundary', 'disagreement', 'unmatched']
    assert [row['municipality_code'] for row in records] == ['5008305', '5000203', None]
    assert records[-1]['source_municipality'] == 'Outside'
    assert payload == json_bytes(_quality_rows(rows.iloc[::-1]))


def test_build_preserves_unmatched_and_cross_version_null_codes_offline(tmp_path):
    # Keep the complete pipeline real; only official network acquisition is replaced.
    assets = {}

    def fetch(spec, raw_root):
        if spec.key in assets:
            return assets[spec.key]
        directory = tmp_path / 'fixtures' / spec.key
        directory.mkdir(parents=True)
        path = directory / 'source.zip'
        if spec.key.startswith('inpe-'):
            year = int(spec.key[-4:])
            points = [('training', -48.75, 'Other')]
            if year == 2025:
                points += [
                    ('inside', -51.5, 'Três Lagoas'),
                    ('lost', -48.25, 'Other'),
                    ('gained', -49.25, 'Other'),
                    ('unmatched', -40, 'Outside'),
                ]
            text = 'id_bdq,foco_id,lat,lon,data_pas,pais,estado,municipio,bioma\n'
            text += ''.join(
                f'{index},{name}-{year},-20.5,{lon},{year}-02-01T12:00:00Z,BR,MS,{municipality},Cerrado\n'
                for index, (name, lon, municipality) in enumerate(points)
            )
            with zipfile.ZipFile(path, 'w') as archive:
                archive.writestr('detections.csv', text)
        else:
            other = box(-49, -21, -48, -20) if spec.key.endswith('2019') else box(-49.5, -21, -48.5, -20)
            frame = gpd.GeoDataFrame(
                {'CD_MUN': ['5008305', '5000203'], 'NM_MUN': ['Três Lagoas', 'Other']},
                geometry=[box(-52, -21, -51, -20), other],
                crs=4674,
            )
            frame.to_file(directory / 'municipalities.shp', encoding='UTF-8')
            with zipfile.ZipFile(path, 'w') as archive:
                for member in sorted(directory.glob('municipalities.*')):
                    archive.write(member, member.name)
        assets[spec.key] = RawAsset(
            spec.key,
            hashlib.sha256(path.read_bytes()).hexdigest(),
            path,
            datetime(2026, 10, 15, tzinfo=timezone.utc),
            spec.url,
            {'last-modified': 'Wed, 20 May 2020 13:01:00 GMT'},
        )
        return assets[spec.key]

    result = build(tmp_path, fetcher=fetch)
    published = tmp_path / 'public/study'
    snapshot = json.loads((published / 'ms-2025.json').read_bytes())
    version = tmp_path / 'research/data/builds' / result['build_id']
    model_quality = json.loads((version / 'assignment-2019-quality.json').read_bytes())
    assert [(row['id'], row['municipality_code']) for row in model_quality] == [
        ('gained-2025', None),
        ('unmatched-2025', None),
    ]
    assert [(row['id'], row['municipality_code']) for row in snapshot['audits']['map_quality_records']] == [
        ('lost-2025', None),
        ('unmatched-2025', None),
    ]
    assert snapshot['audits']['cross_version']['changed_count'] == 2
    assert snapshot['audits']['cross_version']['changes'] == [
        {
            'id': 'gained-2025',
            'asset_sha256': assets['inpe-ref-2025'].sha256,
            'municipality_code_2019': None,
            'municipality_code_2023': '5000203',
        },
        {
            'id': 'lost-2025',
            'asset_sha256': assets['inpe-ref-2025'].sha256,
            'municipality_code_2019': '5000203',
            'municipality_code_2023': None,
        },
    ]
    assert snapshot['audits']['map_assignment']['unmatched_rows'] == 2
    assert snapshot['audits']['model_assignment_2019']['unmatched_rows'] == 2
    assert [row['id'] for row in snapshot['detections']] == ['inside-2025']
    dataset_audit = json.loads((version / 'dataset-audit.json').read_bytes())
    assert dataset_audit['unmatched_assignments_by_year']['2025'] == 2
    first = {item.name: item.read_bytes() for item in published.iterdir()}
    assert build(tmp_path, fetcher=fetch)['build_id'] == result['build_id']
    assert {item.name: item.read_bytes() for item in published.iterdir()} == first


def test_source_change_creates_new_manifest_version(inputs, tmp_path):
    first = snapshot(inputs, tmp_path)
    detections, frame, region, assets = inputs
    path = tmp_path / 'new.zip'
    path.write_bytes(b'new official source version')
    changed = replace(assets[0], sha256=hashlib.sha256(path.read_bytes()).hexdigest(), path=path)
    second = snapshot(
        ([replace(item, asset_sha256=changed.sha256) for item in detections], frame, region, [changed, assets[1]]),
        tmp_path,
    )
    assert first['artifact_version'] != second['artifact_version']
    assert first['source_manifest_sha256'] != second['source_manifest_sha256']
    assert assets[0].path.read_bytes() == b'inpe-ref-2025'


@pytest.mark.parametrize('failure', ['download', 'schema'])
def test_missing_download_or_bad_schema_stops_build(tmp_path, failure):
    destination = tmp_path / 'public' / 'study'
    destination.mkdir(parents=True)
    (destination / 'ms-2025.json').write_text('old snapshot')
    (destination / 'evaluation-2025.json').write_text('old report')

    def fetch(spec, raw_root):
        if failure == 'download':
            raise OSError('official source unavailable')
        path = tmp_path / f'{spec.key}.zip'
        with zipfile.ZipFile(path, 'w') as archive:
            archive.writestr('invalid.csv', 'unexpected,columns\n1,2\n')
        return RawAsset(
            spec.key,
            hashlib.sha256(path.read_bytes()).hexdigest(),
            path,
            datetime(2026, 10, 15, tzinfo=timezone.utc),
            spec.url,
            {},
        )

    with pytest.raises((OSError, ValueError)):
        build(tmp_path, fetcher=fetch)
    assert (destination / 'ms-2025.json').read_text() == 'old snapshot'
    assert (destination / 'evaluation-2025.json').read_text() == 'old report'


def test_snapshot_rejects_mixed_source_versions_and_wrong_year(inputs, tmp_path):
    detections, frame, region, assets = inputs
    with pytest.raises(ValueError, match='hash|version|source'):
        snapshot(([replace(detections[0], asset_sha256='b' * 64)], frame, region, assets), tmp_path)
    with pytest.raises(ValueError, match='year'):
        snapshot(
            ([replace(detections[0], observed_at=datetime(2024, 1, 1, tzinfo=timezone.utc))], frame, region, assets),
            tmp_path,
        )


def test_snapshot_filters_and_validates_year_in_utc(inputs, tmp_path):
    detections, frame, region, assets = inputs
    local_time = datetime(2025, 12, 31, 23, tzinfo=timezone(timedelta(hours=-3)))
    with pytest.raises(ValueError, match='year'):
        snapshot(([replace(detections[0], observed_at=local_time)], frame, region, assets), tmp_path)


def report():
    def metric(ap, brier):
        return {
            'status': 'evaluated',
            'sample_count': 10,
            'positive_count': 2,
            'prevalence': 0.2,
            'pr_auc': ap,
            'brier': brier,
            'budget': {'precision': None, 'recall': 0},
        }

    return EvaluationReport(
        {
            'quality': {
                'data_origin': 'external',
                'field_validated': False,
                'historical_replay': False,
                'threshold_operational': False,
                'limitations': ['Overlapping orbital labels.'],
            },
            'source_hashes': {'inpe-ref-2025': 'a' * 64},
            'report_version': 'inpe-ms-evaluation-v1',
        },
        {},
        {},
        {},
        {
            'temporal_test': {'model': metric(0.3, 0.1), 'baseline': metric(0.2, 0.12)},
            'spatial_test': {'model': metric(0.1, 0.2), 'baseline': metric(0.2, 0.15)},
        },
        [{'kind': 'prediction', 'as_of': '2025-01-01T00:00:00Z'}],
        {},
    )


def test_evaluation_preserves_bad_results_nulls_without_browser_prediction_rows(tmp_path):
    target = tmp_path / 'evaluation.json'
    export_evaluation(report(), target)
    content = json.loads(target.read_text(encoding='utf-8'))
    assert content['conclusion']['g2_passed'] is False
    assert content['conclusion']['temporal_improvement'] is True
    assert content['conclusion']['spatial_improvement'] is False
    assert content['metrics']['spatial_test']['model']['budget']['precision'] is None
    assert content['prediction_count'] == 1
    assert 'predictions' not in content
    assert content['data_origin'] == 'external'


def test_evaluation_nan_does_not_replace_previous_output(tmp_path):
    target = tmp_path / 'evaluation.json'
    target.write_text('previous')
    original = report()
    original.metrics['spatial_test']['model']['pr_auc'] = float('nan')
    with pytest.raises(ValueError):
        export_evaluation(original, target)
    assert target.read_text() == 'previous'


@pytest.mark.parametrize('mutation', ['range', 'count', 'prevalence'])
def test_evaluation_rejects_invalid_aggregate_metrics(tmp_path, mutation):
    original = report()
    metric = original.metrics['spatial_test']['model']
    if mutation == 'range':
        metric['pr_auc'] = 1.5
    elif mutation == 'count':
        metric['positive_count'] = 11
    else:
        metric['prevalence'] = 0.9
    with pytest.raises(ValueError, match='metric|count|prevalence'):
        export_evaluation(original, tmp_path / 'evaluation.json')


def test_publication_error_restores_whole_previous_bundle(tmp_path, monkeypatch):
    stage, destination = tmp_path / 'stage', tmp_path / 'study'
    stage.mkdir()
    destination.mkdir()
    for name in ('ms-2025.json', 'evaluation-2025.json', 'manifest.json'):
        (destination / name).write_text('old')
        (stage / name).write_text('new')
    import foresttwin_study.cli as cli

    real_replace = cli.os.replace

    def fail_install(source, target):
        if source == stage:
            raise OSError('injected publication error')
        return real_replace(source, target)

    monkeypatch.setattr(cli.os, 'replace', fail_install)
    with pytest.raises(OSError, match='publication error'):
        _publish_directory(stage, destination)
    assert {item.name: item.read_text() for item in destination.iterdir()} == {
        'ms-2025.json': 'old',
        'evaluation-2025.json': 'old',
        'manifest.json': 'old',
    }
