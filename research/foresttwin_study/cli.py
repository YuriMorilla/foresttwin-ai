"""One-command official-source build. Publish only a complete validated bundle."""

import argparse
import json
import os
import shutil
import tempfile
from dataclasses import asdict
from hashlib import sha256
from pathlib import Path

import pandas as pd

from .contracts import SourceSpec
from .dataset import build_panel
from .evaluation import evaluate
from .export import atomic_json, content_hash, export_evaluation, export_study_snapshot, source_entries
from .geography import (
    assign_detections,
    compare_assignments,
    load_ms_municipalities,
    study_region_ids,
    study_region_manifest,
)
from .observations import parse_inpe_archive
from .sources import fetch_source

YEARS = (2021, 2022, 2023, 2025)
SOURCE_SPECS = tuple(
    [
        SourceSpec(
            f'inpe-ref-{year}',
            f'https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_{year}.zip',
            100_000_000,
        )
        for year in (2021, 2022, 2023, 2024, 2025)
    ]
    + [
        SourceSpec(
            'ibge-ms-2019',
            'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/ms_municipios.zip',
            100_000_000,
        ),
        SourceSpec(
            'ibge-ms-2023',
            'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2023/UFs/MS/MS_Municipios_2023.zip',
            100_000_000,
        ),
    ]
)


def _publish_directory(stage: Path, destination: Path) -> None:
    """Swap the complete directory, restoring the old bundle on a replace error.

    Directory replacement on Windows needs two renames: readers may briefly
    receive a missing resource. Every document shares build_id so a client can
    reject a pair spanning the renames. No files are replaced individually.
    """
    backup = destination.parent / f'{stage.name}-previous'
    had_previous = destination.exists()
    if had_previous:
        os.replace(destination, backup)
    try:
        os.replace(stage, destination)
    except BaseException:
        if had_previous:
            os.replace(backup, destination)
        raise
    # A cleanup failure cannot turn a successful publication into a failed build.
    if had_previous:
        shutil.rmtree(backup, ignore_errors=True)


def _quality_rows(frame: pd.DataFrame) -> list[dict]:
    return [
        {
            'id': row.id,
            'asset_sha256': row.asset_sha256,
            'municipality_code': None if pd.isna(row.municipality_code) else row.municipality_code,
            'source_municipality': row.source_municipality,
            'source_disagreement': bool(row.source_disagreement),
            'on_boundary': bool(row.on_boundary),
        }
        for row in frame.loc[frame.municipality_code.isna() | frame.source_disagreement | frame.on_boundary]
        .sort_values(['asset_sha256', 'id'])
        .itertuples(index=False)
    ]


def build(repo_root: Path, *, fetcher=None) -> dict:
    """Fetch all seven official archives; 2024 is audited but excluded from modeling."""
    root = Path(repo_root).resolve()
    public = root / 'public'
    public.mkdir(parents=True, exist_ok=True)
    lock = public / '.study-build.lock'
    try:
        stream = lock.open('x')
    except FileExistsError as error:
        raise RuntimeError('Another build owns the study publication lock') from error
    stage = None
    try:
        acquire = fetcher or fetch_source
        assets = [acquire(spec, root / 'research/data/raw') for spec in SOURCE_SPECS]
        # Validate each returned key/URL; a caller cannot substitute a source silently.
        for asset, spec in zip(assets, SOURCE_SPECS):
            if asset.key != spec.key or asset.source_url != spec.url:
                raise ValueError(f'Fetched source identity differs from catalog: {spec.key}')
        sources = source_entries(assets)
        by_key = {asset.key: asset for asset in assets}
        detections, parse_audits = {}, {}
        for year in (2021, 2022, 2023, 2024, 2025):
            observations, audit = parse_inpe_archive(by_key[f'inpe-ref-{year}'])
            if any(item.source_year != year for item in observations):
                raise ValueError(f'Annual archive {year} contains another observation year')
            detections[year], parse_audits[str(year)] = observations, asdict(audit)
        old = load_ms_municipalities(by_key['ibge-ms-2019'], '2019')
        new = load_ms_municipalities(by_key['ibge-ms-2023'], '2023')
        region = study_region_ids(old, new, '5008305')
        observations = [item for year in YEARS for item in detections[year]]
        assignments, old_audit = assign_detections(observations, old)
        old_2025, old_2025_audit = assign_detections(detections[2025], old)
        map_assignments, map_audit = assign_detections(detections[2025], new)
        changes = compare_assignments(old_2025, map_assignments)
        cross_version = {
            'status': 'audited',
            'scope': 'all MS-filtered 2025 detections',
            'changed_count': len(changes),
            'changes': [
                {
                    'id': row.id,
                    'asset_sha256': row.asset_sha256,
                    'municipality_code_2019': (
                        None if pd.isna(row.municipality_code_2019) else row.municipality_code_2019
                    ),
                    'municipality_code_2023': (
                        None if pd.isna(row.municipality_code_2023) else row.municipality_code_2023
                    ),
                }
                for row in changes.itertuples(index=False)
            ],
        }
        new.attrs['study_region'] = study_region_manifest(old, new, '5008305')
        new.attrs['study_audits'] = {
            'annual_parse': parse_audits,
            'model_assignment_2019': asdict(old_audit),
            'assignment_2019_2025': asdict(old_2025_audit),
            'cross_version': cross_version,
            'map_quality_records': _quality_rows(map_assignments),
            'boundary_rule': 'covers; smallest seven-digit IBGE code wins',
            'model_years': list(YEARS),
            'excluded_years': [2024],
        }
        panel = build_panel(assignments, old, YEARS, region)
        hashes = {asset.key: asset.sha256 for asset in assets if asset.key != 'inpe-ref-2024'}
        report = evaluate(panel, hashes)
        stage = Path(tempfile.mkdtemp(prefix='.study-stage-', dir=public))
        export_study_snapshot(detections[2025], new, region, assets, stage / 'ms-2025.json')
        export_evaluation(report, stage / 'evaluation-2025.json')
        documents = {
            name: json.loads((stage / name).read_text(encoding='utf-8'))
            for name in ('ms-2025.json', 'evaluation-2025.json')
        }
        build_id = content_hash({name: document['artifact_version'] for name, document in documents.items()})
        for name, document in documents.items():
            document['build_id'] = build_id
            atomic_json(document, stage / name)
        manifest = {
            'schema_version': '1.0',
            'build_id': build_id,
            'sources': sources,
            'evaluation_excluded_sources': ['inpe-ref-2024'],
            'artifacts': {
                name: {
                    'sha256': sha256((stage / name).read_bytes()).hexdigest(),
                    'artifact_version': document['artifact_version'],
                }
                for name, document in documents.items()
            },
        }
        atomic_json(manifest, stage / 'manifest.json')
        # Full report/predictions and dataset audit are versioned outside public/Git.
        versions = root / 'research/data/builds'
        versions.mkdir(parents=True, exist_ok=True)
        version = versions / build_id
        if version.exists():
            if (version / 'manifest.json').read_bytes() != (stage / 'manifest.json').read_bytes():
                raise ValueError('Existing immutable build manifest differs')
        else:
            archive = Path(tempfile.mkdtemp(prefix='.build-', dir=versions))
            try:
                for item in stage.iterdir():
                    shutil.copyfile(item, archive / item.name)
                atomic_json(report.to_dict(), archive / 'full-evaluation.json')
                atomic_json(panel.attrs, archive / 'dataset-audit.json')
                atomic_json(_quality_rows(assignments), archive / 'assignment-2019-quality.json')
                os.replace(archive, version)
            finally:
                if archive.exists():
                    shutil.rmtree(archive)
        _publish_directory(stage, public / 'study')
        stage = None
        return {
            'build_id': build_id,
            'regional_detection_count': len(documents['ms-2025.json']['detections']),
            'municipality_count': len(region),
            'prediction_count': len(report.predictions),
            'map_assignment': asdict(map_audit),
            'cross_version_changed_count': len(changes),
            'conclusion': documents['evaluation-2025.json']['conclusion'],
            'artifacts': manifest['artifacts'],
        }
    finally:
        if stage is not None and stage.exists():
            shutil.rmtree(stage)
        stream.close()
        lock.unlink()


def main() -> int:
    parser = argparse.ArgumentParser(description='Build the retrospective INPE/IBGE MS research bundle')
    subcommands = parser.add_subparsers(dest='command', required=True)
    command = subcommands.add_parser('build')
    command.add_argument('--repo-root', type=Path, default=Path('.'))
    arguments = parser.parse_args()
    try:
        print(json.dumps(build(arguments.repo_root), ensure_ascii=False, sort_keys=True, allow_nan=False))
    except (OSError, ValueError, RuntimeError) as error:
        parser.exit(1, f'Study build failed: {error}\n')
    return 0
