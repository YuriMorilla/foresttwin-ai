"""Reduced, versioned public artifacts; raw observations stay in the research store."""

import json
import math
import os
import re
import tempfile
from collections.abc import Sequence
from dataclasses import asdict
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path

import geopandas as gpd
from shapely.geometry import mapping

from .contracts import Detection, RawAsset
from .evaluation import EvaluationReport
from .geography import _version, assign_detections, to_wgs84
from .sources import _validate_url

SCHEMA_VERSION = '1.0'
PIXEL_CAVEAT = (
    'A coordenada representa o centro do pixel do satélite e pode não coincidir '
    'com a localização do fogo. Detecção orbital não confirma incêndio, área queimada ou dano.'
)


def json_bytes(content: object) -> bytes:
    return (
        json.dumps(content, ensure_ascii=False, sort_keys=True, separators=(',', ':'), allow_nan=False) + '\n'
    ).encode('utf-8')


def content_hash(content: object) -> str:
    return sha256(json_bytes(content)).hexdigest()


def _utc(value: datetime) -> str:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError('Timestamps require an explicit timezone')
    return value.astimezone(timezone.utc).isoformat().replace('+00:00', 'Z')


def atomic_json(content: object, output: Path) -> None:
    """Serialize/validate fully before replacing a single file."""
    payload = json_bytes(content)
    output = Path(output)
    output.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(prefix='.study-', dir=output.parent)
    try:
        with os.fdopen(descriptor, 'wb') as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(name, output)
    finally:
        Path(name).unlink(missing_ok=True)


def source_entries(assets: Sequence[RawAsset]) -> list[dict]:
    rows, keys = [], set()
    for asset in sorted(assets, key=lambda item: item.key):
        if asset.key in keys:
            raise ValueError('Select exactly one source version per key')
        keys.add(asset.key)
        _validate_url(asset.source_url)
        if not re.fullmatch('[0-9a-f]{64}', asset.sha256):
            raise ValueError('Invalid raw source hash')
        if sha256(asset.path.read_bytes()).hexdigest() != asset.sha256:
            raise ValueError('Raw source hash mismatch')
        rows.append(
            {
                'id': asset.key,
                'sha256': asset.sha256,
                'url': asset.source_url,
                'retrieved_at': _utc(asset.retrieved_at),
                'http_metadata': dict(asset.http_metadata),
                'attribution': 'INPE Programa Queimadas' if asset.key.startswith('inpe-') else 'IBGE',
                'license': 'Public official source; retain provider attribution and verify reuse terms',
            }
        )
    return rows


def export_study_snapshot(
    detections: Sequence[Detection],
    municipalities_2023: gpd.GeoDataFrame,
    region_ids: set[str],
    assets: Sequence[RawAsset],
    output: Path,
) -> None:
    """2025 points assigned on original 2023 polygons; simplified display only.

    Optional ``study_audits``/``study_region`` frame attrs carry the CLI's paired
    2019/2023 audit and region evidence. A direct export marks unavailable paired
    evidence explicitly; the build command always supplies it.
    """
    sources = source_entries(assets)
    by_key = {asset.key: asset for asset in assets}
    if not {'inpe-ref-2025', 'ibge-ms-2023'}.issubset(by_key):
        raise ValueError('Snapshot requires INPE reference 2025 and IBGE 2023 sources')
    source, geometry_source = by_key['inpe-ref-2025'], by_key['ibge-ms-2023']
    if _version(municipalities_2023) != '2023':
        raise ValueError('Map requires 2023 geometry version')
    if municipalities_2023.attrs.get('asset_sha256') != geometry_source.sha256:
        raise ValueError('Geometry hash does not match selected source version')
    if not region_ids or not region_ids.issubset(set(municipalities_2023.CD_MUN)):
        raise ValueError('Region has missing/unknown municipality codes')
    selected = []
    for detection in detections:
        _utc(detection.observed_at)
        if detection.observed_at.astimezone(timezone.utc).year != detection.source_year:
            raise ValueError('Observation year does not match archive year')
        if detection.source_year != 2025:
            continue
        if detection.asset_sha256 != source.sha256:
            raise ValueError('Detection hash does not match selected source version')
        if detection.observed_at > source.retrieved_at:
            raise ValueError('Observation cannot follow retrieval/available_at')
        selected.append(detection)
    assignments, audit = assign_detections(selected, municipalities_2023)
    points = []
    for row in assignments.sort_values(['observed_at', 'id']).itertuples(index=False):
        if row.municipality_code not in region_ids:
            continue
        points.append(
            {
                'id': row.id,
                'kind': 'orbital_unconfirmed',
                'data_origin': 'external',
                'source_id': source.key,
                'asset_sha256': source.sha256,
                'observed_at': _utc(row.observed_at),
                'available_at': _utc(source.retrieved_at),
                'ingested_at': _utc(source.retrieved_at),
                'latitude': row.latitude,
                'longitude': row.longitude,
                'municipality_code': row.municipality_code,
                'geometry_version': '2023',
                'source_municipality': row.source_municipality,
                'source_disagreement': bool(row.source_disagreement),
                'on_boundary': bool(row.on_boundary),
            }
        )
    regional = municipalities_2023.loc[municipalities_2023.CD_MUN.isin(region_ids)].sort_values('CD_MUN').copy()
    # Equal-area metric simplification affects display only, never assignment/features.
    display = regional.to_crs(6933)
    display.geometry = display.geometry.simplify(100, preserve_topology=True)
    display = to_wgs84(display)
    if not display.geometry.is_valid.all():
        raise ValueError('Invalid display geometry after simplification')
    municipalities = []
    for row in display.itertuples(index=False):
        if not math.isfinite(row.area_m2) or row.area_m2 <= 0:
            raise ValueError('Municipality requires positive projected area')
        municipalities.append(
            {
                'code': row.CD_MUN,
                'name': row.NM_MUN,
                'geometry_version': '2023',
                'geometry': mapping(row.geometry),
                'srid': 4326,
                'area_m2': float(row.area_m2),
                'area_crs': 'EPSG:6933',
                'source_id': geometry_source.key,
                'asset_sha256': geometry_source.sha256,
                'data_origin': 'external',
            }
        )
    supplemental = municipalities_2023.attrs.get('study_audits', {})
    content = {
        'schema_version': SCHEMA_VERSION,
        'artifact_kind': 'study_snapshot',
        'data_origin': 'external',
        'historical': True,
        'year': 2025,
        'as_of': _utc(max(asset.retrieved_at for asset in assets)),
        'source_manifest_sha256': content_hash(sources),
        'sources': sources,
        'region': municipalities_2023.attrs.get(
            'study_region', {'municipality_codes': sorted(region_ids), 'definition': 'Explicit caller-provided region'}
        ),
        'municipalities': municipalities,
        'detections': points,
        'display_geometry': {
            'crs': 'EPSG:4326',
            'simplification_crs': 'EPSG:6933',
            'simplification_tolerance_m': 100,
            'assignment_uses_original': True,
        },
        'audits': {
            **supplemental,
            'map_assignment': asdict(audit),
            'regional_detection_count': len(points),
            'regional_by_municipality': {
                code: sum(point['municipality_code'] == code for point in points) for code in sorted(region_ids)
            },
            'cross_version': supplemental.get('cross_version', {'status': 'not_supplied'}),
        },
        'caveats': {
            'pixel_center': PIXEL_CAVEAT,
            'historical_replay': False,
            'availability': 'available_at and ingested_at use first full archive retrieval; per-row historical publication is unknown.',
            'field_validated': False,
            'unit': 'IBGE municipality; no plantation or corporate attribution.',
        },
    }
    content['artifact_version'] = content_hash(content)
    atomic_json(content, output)


def export_evaluation(report: EvaluationReport, output: Path) -> None:
    """Preserve all aggregate results/error tables and nulls, omit prediction rows."""
    content = {key: value for key, value in report.to_dict().items() if key != 'predictions'}
    improvements = {}
    for split in ('temporal_test', 'spatial_test'):
        model, baseline = (content['metrics'][split][kind] for kind in ('model', 'baseline'))
        for metric in (model, baseline):
            n, positives = metric['sample_count'], metric['positive_count']
            if type(n) is not int or type(positives) is not int or not 0 <= positives <= n:
                raise ValueError('Invalid evaluation sample/positive count')
            expected = positives / n if n else None
            if metric['prevalence'] != expected:
                raise ValueError('Evaluation prevalence differs from sample counts')
            for field in (
                'pr_auc',
                'brier',
                'prevalence',
                'threshold_precision',
                'threshold_recall',
                'calibration_ece',
                'experimental_threshold',
            ):
                value = metric.get(field)
                if value is not None and (not math.isfinite(value) or not 0 <= value <= 1):
                    raise ValueError(f'Invalid evaluation metric: {field}')
        if (model['sample_count'], model['positive_count']) != (baseline['sample_count'], baseline['positive_count']):
            raise ValueError('Model and baseline counts differ')
        values = [model['pr_auc'], baseline['pr_auc'], model['brier'], baseline['brier']]
        if any(value is not None and not math.isfinite(value) for value in values):
            raise ValueError('Evaluation metrics must be finite or null')
        improvements[split] = (
            None
            if any(value is None for value in values)
            else model['pr_auc'] > baseline['pr_auc'] and model['brier'] < baseline['brier']
        )
    content.update(
        schema_version=SCHEMA_VERSION,
        artifact_kind='study_evaluation',
        data_origin='external',
        prediction_count=len(report.predictions),
        conclusion={
            'temporal_improvement': improvements['temporal_test'],
            'spatial_improvement': improvements['spatial_test'],
            'g2_passed': all(value is True for value in improvements.values()),
            'criterion': 'Higher AP and lower Brier in both tests; descriptive point estimates, not a paired significance test.',
            'operational_validation': False,
        },
    )
    content['artifact_version'] = content_hash(content)
    atomic_json(content, output)
