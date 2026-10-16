import hashlib
import json
import zipfile
from dataclasses import replace
from datetime import datetime, timedelta, timezone

import geopandas as gpd
import pytest
from shapely.geometry import box

from foresttwin_study.contracts import Detection, RawAsset
from foresttwin_study.evaluation import EvaluationReport
from foresttwin_study.export import export_evaluation, export_study_snapshot
from foresttwin_study.cli import build, _publish_directory


@pytest.fixture
def inputs(tmp_path):
    assets = []
    for key, host in [('inpe-ref-2025', 'dataserver-coids.inpe.br'), ('ibge-ms-2023', 'geoftp.ibge.gov.br')]:
        path = tmp_path / f'{key}.zip'
        path.write_bytes(key.encode())
        assets.append(RawAsset(key, hashlib.sha256(path.read_bytes()).hexdigest(), path,
                               datetime(2026, 10, 15, tzinfo=timezone.utc), f'https://{host}/{key}.zip', {}))
    frame = gpd.GeoDataFrame({'CD_MUN': ['5008305', '5000203'], 'NM_MUN': ['Três Lagoas', 'Água Clara'],
                              'geometry_version': '2023', 'area_m2': [1e10, 1e10]},
                             geometry=[box(-52, -21, -51, -20), box(-51, -21, -50, -20)], crs=4674)
    frame.attrs = {'asset_sha256': assets[1].sha256, 'source_crs': 'EPSG:4674', 'area_crs': 'EPSG:6933'}
    detections = [Detection('inside', datetime(2025, 2, 1, tzinfo=timezone.utc), -20.5, -51.5,
                            'Wrong source name', 2025, assets[0].sha256),
                  Detection('other', datetime(2025, 3, 1, tzinfo=timezone.utc), -20.5, -50.5,
                            'Água Clara', 2025, assets[0].sha256),
                  Detection('unmatched', datetime(2025, 4, 1, tzinfo=timezone.utc), -10, -40,
                            'Outside', 2025, assets[0].sha256)]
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


def test_source_change_creates_new_manifest_version(inputs, tmp_path):
    first = snapshot(inputs, tmp_path)
    detections, frame, region, assets = inputs
    path = tmp_path / 'new.zip'
    path.write_bytes(b'new official source version')
    changed = replace(assets[0], sha256=hashlib.sha256(path.read_bytes()).hexdigest(), path=path)
    second = snapshot(([replace(item, asset_sha256=changed.sha256) for item in detections], frame, region,
                       [changed, assets[1]]), tmp_path)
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
        return RawAsset(spec.key, hashlib.sha256(path.read_bytes()).hexdigest(), path,
                        datetime(2026, 10, 15, tzinfo=timezone.utc), spec.url, {})

    with pytest.raises((OSError, ValueError)):
        build(tmp_path, fetcher=fetch)
    assert (destination / 'ms-2025.json').read_text() == 'old snapshot'
    assert (destination / 'evaluation-2025.json').read_text() == 'old report'


def test_snapshot_rejects_mixed_source_versions_and_wrong_year(inputs, tmp_path):
    detections, frame, region, assets = inputs
    with pytest.raises(ValueError, match='hash|version|source'):
        snapshot(([replace(detections[0], asset_sha256='b' * 64)], frame, region, assets), tmp_path)
    with pytest.raises(ValueError, match='year'):
        snapshot(([replace(detections[0], observed_at=datetime(2024, 1, 1, tzinfo=timezone.utc))],
                  frame, region, assets), tmp_path)


def test_snapshot_filters_and_validates_year_in_utc(inputs, tmp_path):
    detections, frame, region, assets = inputs
    local_time = datetime(2025, 12, 31, 23, tzinfo=timezone(timedelta(hours=-3)))
    with pytest.raises(ValueError, match='year'):
        snapshot(([replace(detections[0], observed_at=local_time)], frame, region, assets), tmp_path)


def report():
    def metric(ap, brier):
        return {'status': 'evaluated', 'sample_count': 10, 'positive_count': 2, 'prevalence': .2,
                'pr_auc': ap, 'brier': brier, 'budget': {'precision': None, 'recall': 0}}
    return EvaluationReport(
        {'quality': {'data_origin': 'external', 'field_validated': False, 'historical_replay': False,
                     'threshold_operational': False, 'limitations': ['Overlapping orbital labels.']},
         'source_hashes': {'inpe-ref-2025': 'a' * 64}, 'report_version': 'inpe-ms-evaluation-v1'},
        {}, {}, {},
        {'temporal_test': {'model': metric(.3, .1), 'baseline': metric(.2, .12)},
         'spatial_test': {'model': metric(.1, .2), 'baseline': metric(.2, .15)}},
        [{'kind': 'prediction', 'as_of': '2025-01-01T00:00:00Z'}], {})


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
        metric['prevalence'] = .9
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
        'ms-2025.json': 'old', 'evaluation-2025.json': 'old', 'manifest.json': 'old'}
