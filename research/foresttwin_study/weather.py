"""Exploratory INMET weather ablation, with matched populations and lagged inputs.

Annual archives were retrieved after the prediction dates. This is a retrospective
sensitivity experiment, never evidence of historical operational availability.
Existing published study artifacts are read-only inputs to this command.
"""

import argparse
import io
import json
import shutil
import unicodedata
import zipfile
from datetime import datetime, timezone
from hashlib import sha256
from pathlib import Path

import numpy as np
import pandas as pd
from pyproj import Geod
from sklearn.impute import SimpleImputer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss
from sklearn.preprocessing import StandardScaler

from .contracts import RawAsset
from .dataset import build_panel
from .evaluation import _confusion, _features, _threshold
from .export import atomic_json
from .geography import assign_detections, load_ms_municipalities
from .http import fetch_bytes
from .observations import parse_inpe_archive
from .sources import validate_zip

YEARS = (2021, 2022, 2023, 2025)
WEATHER = ['rain_7d_mm', 'humidity_min_24h', 'wind_max_24h_ms']
REGION = {'5000203', '5002308', '5004403', '5007802', '5008305'}
PROTOCOL = {
    'version': 'weather-retrospective-v2',
    'status': 'exploratory_retrospective',
    'target': 'municipality-day; any reference-satellite detection in (t,t+72h]',
    'train': '2021-2022 outside five regional municipalities',
    'validation': '2023 outside five regional municipalities',
    'test': '2025, already inspected in prior study; not an independent test',
    'inputs': 'calendar/geography plus nearest MS station within 150 km; weather observations strictly before t',
    'weather': 'rain previous 168h, minimum humidity and maximum wind previous 24h; >=80% valid hourly coverage required',
    'missingness': 'train-only median imputation with missing indicators',
    'selection': 'C in [0.01,0.1,1,10], minimum validation Brier; threshold maximum validation F1',
    'historical_publication': 'unknown; observed-before-cutoff is not proof of available-before-cutoff',
    'prospective': {
        'status': 'awaiting_future_data',
        'start': '2027-01-01T00:00:00Z',
        'end': '2028-01-01T00:00:00Z',
        'freeze_status': 'required_before_start',
        'eligibility': 'only inputs actually ingested by cutoff; archive every issued probability',
        'primary': 'paired Brier and AP on identical municipality-days, coverage reported separately',
        'budget': 'at most 1 regional verification per day; no operational dispatch',
    },
}
ARCHIVE_HOSTS = frozenset({'portal.inmet.gov.br', 'dataserver-coids.inpe.br', 'geoftp.ibge.gov.br'})


def download_inputs(raw: Path) -> None:
    """Fixed official HTTPS catalog. PowerShell fallback supports INMET TLS on Windows."""
    raw.mkdir(parents=True, exist_ok=True)
    catalog = [
        (f'inmet-{year}.zip', f'https://portal.inmet.gov.br/uploads/dadoshistoricos/{year}.zip') for year in YEARS
    ]
    catalog += [
        (
            f'weather-inpe-{year}.zip',
            f'https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_{year}.zip',
        )
        for year in YEARS
    ]
    catalog += [
        (
            'weather-ibge-2019.zip',
            'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/ms_municipios.zip',
        )
    ]
    for name, url in catalog:
        path = raw / name
        if path.exists():
            validate_zip(path.read_bytes())
            continue
        temporary = path.with_suffix('.part')
        try:
            payload = fetch_bytes(
                url, allowed_hosts=ARCHIVE_HOSTS, max_bytes=150_000_000, timeout=(30, 900), retries=2, backoff_seconds=5
            )
            with temporary.open('wb') as destination:
                destination.write(payload)
            if temporary.stat().st_size > 150_000_000:
                raise ValueError('Annual source exceeds 150 MB')
            validate_zip(temporary.read_bytes())
            temporary.replace(path)
        finally:
            temporary.unlink(missing_ok=True)


def plain(value: str) -> str:
    return ''.join(c for c in unicodedata.normalize('NFKD', value) if not unicodedata.combining(c)).upper()


def read_station(payload: bytes) -> tuple[dict, pd.DataFrame]:
    """Decode one official hourly CSV; preserve missing observations as NaN."""
    text = payload.decode('utf-8-sig', errors='replace')
    if '\ufffd' in text:
        text = payload.decode('latin1')
    lines = text.splitlines()
    header = next(i for i, line in enumerate(lines) if plain(line).startswith('DATA;'))
    metadata = {}
    for line in lines[:header]:
        parts = line.split(';', 1)
        if len(parts) == 2:
            metadata[plain(parts[0]).strip(': ')] = parts[1].strip()
    frame = pd.read_csv(
        io.StringIO('\n'.join(lines[header:])), sep=';', decimal=',', na_values=[-9999, '-9999', ''], low_memory=False
    )
    frame.columns = [plain(c) for c in frame.columns]
    date = frame.iloc[:, 0].astype(str).str.replace('/', '-', regex=False)
    hour_text = frame.iloc[:, 1].astype(str)
    if not hour_text.str.fullmatch(r'(?:[01][0-9]|2[0-3])00 UTC').all():
        raise ValueError('INMET hour requires HH00 UTC')
    hour = hour_text.str.slice(0, 2)
    times = pd.to_datetime(date + ' ' + hour + ':00', utc=True, errors='raise')

    def field(prefix):
        name = next((c for c in frame if c.startswith(prefix)), None)
        if name is None:
            raise ValueError(f'INMET missing column {prefix}')
        return pd.to_numeric(frame[name], errors='raise').to_numpy()

    values = pd.DataFrame(
        {
            'rain': field('PRECIPITACAO TOTAL'),
            'humidity': field('UMIDADE RELATIVA DO AR, HORARIA'),
            'wind': field('VENTO, VELOCIDADE HORARIA'),
        },
        index=times,
    )
    values.loc[~values.rain.between(0, 1000), 'rain'] = np.nan
    values.loc[~values.humidity.between(0, 100), 'humidity'] = np.nan
    values.loc[~values.wind.between(0, 100), 'wind'] = np.nan
    if values.index.duplicated().any():
        raise ValueError('Duplicate station-hour')
    return {
        'code': metadata['CODIGO (WMO)'],
        'name': metadata['ESTACAO'],
        'latitude': float(metadata['LATITUDE'].replace(',', '.')),
        'longitude': float(metadata['LONGITUDE'].replace(',', '.')),
    }, values


def lagged_weather(hours: pd.DataFrame, year: int) -> pd.DataFrame:
    """At 00 UTC use [t-168h,t), [t-24h,t); never current/future hours."""
    index = pd.date_range(f'{year}-01-01', f'{year + 1}-01-01', freq='h', inclusive='left', tz='UTC')
    h = hours.reindex(index)
    lag = h.shift(1)
    result = pd.DataFrame(index=index)
    for name, column, width, operation in [
        ('rain_7d_mm', 'rain', 168, 'sum'),
        ('humidity_min_24h', 'humidity', 24, 'min'),
        ('wind_max_24h_ms', 'wind', 24, 'max'),
    ]:
        rolling = lag[column].rolling(width, min_periods=int(np.ceil(width * 0.8)))
        result[name] = getattr(rolling, operation)()
    return result.loc[result.index.hour == 0]


def metric(y, probability, threshold):
    labels = np.asarray(y, dtype=int)
    selected = probability >= threshold
    confusion = _confusion(labels, selected)
    return {
        'samples': len(labels),
        'positives': int(labels.sum()),
        'ap': float(average_precision_score(labels, probability)) if len(set(labels)) == 2 else None,
        'brier': float(brier_score_loss(labels, probability)),
        'threshold': threshold,
        'confusion': confusion,
        'precision': confusion['tp'] / (confusion['tp'] + confusion['fp']) if selected.any() else None,
        'recall': confusion['tp'] / int(labels.sum()) if labels.sum() else None,
    }


def paired_intervals(frame, y, calendar, weather):
    """Paired time-block sensitivity intervals preserve overlapping 72h labels."""
    block_ids = ((frame.as_of - pd.Timestamp('2025-01-01', tz='UTC')).dt.days // 14).to_numpy()
    blocks = [np.flatnonzero(block_ids == value) for value in np.unique(block_ids)]
    rng = np.random.default_rng(42)
    deltas = []
    for _ in range(200):
        indices = np.concatenate([blocks[i] for i in rng.integers(0, len(blocks), len(blocks))])
        if len(np.unique(y[indices])) < 2:
            continue
        deltas.append(
            [
                average_precision_score(y[indices], weather[indices])
                - average_precision_score(y[indices], calendar[indices]),
                brier_score_loss(y[indices], weather[indices]) - brier_score_loss(y[indices], calendar[indices]),
            ]
        )
    intervals = np.quantile(deltas, [0.025, 0.975], axis=0) if deltas else np.full((2, 2), np.nan)
    return {
        'method': 'paired 14-day temporal block bootstrap, fixed fitted models',
        'resamples': len(deltas),
        'delta_ap_95': intervals[:, 0].tolist(),
        'delta_brier_95': intervals[:, 1].tolist(),
        'limitations': 'Conditional on fitted models, not selection uncertainty; exploratory 2025 already seen.',
    }


def build(root: Path):
    raw = root / 'research/data/raw'
    out = root / 'public/weather'
    out.mkdir(parents=True, exist_ok=True)
    protocol_path = out / 'protocol.json'
    if protocol_path.exists() and json.loads(protocol_path.read_text(encoding='utf8')) != PROTOCOL:
        previous = json.loads(protocol_path.read_text(encoding='utf8'))
        archive_path = out / f'protocol-{previous["version"]}.json'
        if archive_path.exists() and json.loads(archive_path.read_text(encoding='utf8')) != previous:
            raise ValueError('Prior protocol archive differs')
        if not archive_path.exists():
            atomic_json(previous, archive_path)
    atomic_json(PROTOCOL, protocol_path)
    download_inputs(raw)
    retrieved = datetime.now(timezone.utc)
    sources = []

    def asset(filename, key, url, metadata=None):
        path = raw / filename
        digest = sha256(path.read_bytes()).hexdigest()
        record = raw / 'weather' / digest / 'manifest.json'
        if record.exists():
            entry = json.loads(record.read_text(encoding='utf8'))
            if sha256((record.parent / 'original.zip').read_bytes()).hexdigest() != digest:
                raise ValueError('Immutable raw source hash mismatch')
        else:
            entry = {
                'id': key,
                'url': url,
                'sha256': digest,
                'retrieved_at': datetime.now(timezone.utc).isoformat(),
                'retrieval_basis': 'conservative_first_validation',
                'filename': filename,
            }
            record.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, record.parent / 'original.zip')
            atomic_json(entry, record)
        audit_path = record.parent / 'conservative-availability.json'
        if not audit_path.exists():
            atomic_json(
                {
                    'retrieved_at': datetime.now(timezone.utc).isoformat(),
                    'retrieval_basis': 'conservative_first_validation',
                },
                audit_path,
            )
        entry = {**entry, **json.loads(audit_path.read_text(encoding='utf8'))}
        sources.append(entry)
        return RawAsset(key, digest, path, retrieved, url, metadata or {})

    ibge = asset(
        'weather-ibge-2019.zip',
        'ibge-ms-2019',
        'https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_municipais/municipio_2019/UFs/MS/ms_municipios.zip',
        {'last-modified': 'Wed, 20 May 2020 13:01:00 GMT'},
    )
    source_manifest = json.loads((root / 'public/study/manifest.json').read_text(encoding='utf8'))
    previous_ibge = next(s for s in source_manifest['sources'] if s['id'] == 'ibge-ms-2019')
    if ibge.sha256 != previous_ibge['sha256']:
        raise ValueError('IBGE 2019 bytes differ from audited historical publication source')
    municipalities = load_ms_municipalities(ibge, '2019')
    observations = []
    for year in YEARS:
        a = asset(
            f'weather-inpe-{year}.zip',
            f'inpe-{year}',
            f'https://dataserver-coids.inpe.br/queimadas/queimadas/focos/csv/anual/Brasil_sat_ref/focos_br_ref_{year}.zip',
        )
        observations.extend(parse_inpe_archive(a)[0])
    assignments, _ = assign_detections(observations, municipalities)
    panel = build_panel(assignments, municipalities, YEARS, REGION)
    station_catalog = {}
    yearly_features = {}
    coverage = []
    for year in YEARS:
        a = asset(
            f'inmet-{year}.zip', f'inmet-{year}', f'https://portal.inmet.gov.br/uploads/dadoshistoricos/{year}.zip'
        )
        yearly_features[year] = {}
        with zipfile.ZipFile(a.path) as archive:
            validate_zip(a.path.read_bytes())
            for name in sorted(archive.namelist()):
                if '_MS_' not in name.upper() or not name.lower().endswith('.csv'):
                    continue
                station, hours = read_station(archive.read(name))
                station_catalog.setdefault(station['code'], station)
                features = lagged_weather(hours, year)
                yearly_features[year][station['code']] = features
                coverage.append(
                    {
                        'year': year,
                        'station': station['code'],
                        'name': station['name'],
                        'hour_count': len(hours),
                        'valid_rain_hours': int(hours.rain.notna().sum()),
                        'valid_humidity_hours': int(hours.humidity.notna().sum()),
                        'valid_wind_hours': int(hours.wind.notna().sum()),
                    }
                )
    # Restrict station choice to sites observed in first training year. No future selection.
    allowed = sorted(yearly_features[2021])
    geod = Geod(ellps='WGS84')
    stations = [station_catalog[c] for c in allowed]
    mappings = []
    blocks = []
    for code, rows in panel.groupby('municipality_code', sort=True):
        lon, lat = rows.iloc[0][['centroid_longitude', 'centroid_latitude']]
        distances = [geod.inv(lon, lat, s['longitude'], s['latitude'])[2] for s in stations]
        nearest = int(np.argmin(distances))
        station = stations[nearest]
        distance = distances[nearest]
        mappings.append(
            {'municipality_code': code, 'station': station, 'distance_m': distance, 'eligible': distance <= 150_000}
        )
        for year, subset in rows.groupby(rows.as_of.dt.year):
            features = yearly_features[year].get(station['code'])
            subset = subset.copy()
            subset['_panel_index'] = subset.index
            for column in WEATHER:
                subset[column] = (
                    features[column].reindex(pd.DatetimeIndex(subset.as_of)).to_numpy()
                    if features is not None and distance <= 150_000
                    else np.nan
                )
            blocks.append(subset)
    frame = pd.concat(blocks, ignore_index=True).sort_values('_panel_index').reset_index(drop=True)
    masks = {split: frame.split.eq(split).to_numpy() for split in frame.split.unique()}
    train, val = masks['train'], masks['validation']
    y = frame.label_fire_detection_72h.to_numpy()
    seasonal = frame.loc[train].groupby('month').label_fire_detection_72h.agg(['sum', 'count'])
    baseline = frame.month.map((seasonal['sum'] + 1) / (seasonal['count'] + 2)).to_numpy()
    probabilities = {'monthly': baseline}
    thresholds = {'monthly': _threshold(y[val], baseline[val])}
    models = {}
    calendar = _features(frame)
    for name in ('calendar', 'weather'):
        x = calendar
        imputer = None
        if name == 'weather':
            imputer = SimpleImputer(strategy='median', add_indicator=True, keep_empty_features=True)
            imputer.fit(frame.loc[train, WEATHER])
            weather = imputer.transform(frame[WEATHER])
            x = np.column_stack([calendar, weather])
        scaler = StandardScaler().fit(x[train])
        transformed = scaler.transform(x)
        candidates = []
        for c in (0.01, 0.1, 1.0, 10.0):
            model = LogisticRegression(C=c, max_iter=2000, random_state=42, tol=1e-8).fit(transformed[train], y[train])
            if model.n_iter_[0] >= model.max_iter:
                raise ValueError('Logistic regression failed to converge')
            score = brier_score_loss(y[val], model.predict_proba(transformed[val])[:, 1])
            candidates.append((float(score), c, model))
        _, c, model = min(candidates, key=lambda v: (v[0], v[1]))
        p = model.predict_proba(transformed)[:, 1]
        probabilities[name] = p
        thresholds[name] = _threshold(y[val], p[val])
        models[name] = {
            'C': c,
            'coefficients': model.coef_[0].tolist(),
            'intercept': float(model.intercept_[0]),
            'scaler_mean': scaler.mean_.tolist(),
            'scaler_scale': scaler.scale_.tolist(),
            'imputer_statistics': imputer.statistics_.tolist() if imputer else None,
            'missing_indicator_features': imputer.indicator_.features_.tolist() if imputer else None,
            'validation_brier': min(v[0] for v in candidates),
        }
    results = {}
    errors = {}
    uncertainty = {}
    complete_case_metrics = {}
    for split in ('temporal_test', 'spatial_test'):
        mask = masks[split]
        results[split] = {name: metric(y[mask], p[mask], thresholds[name]) for name, p in probabilities.items()}
        complete = mask & frame[WEATHER].notna().all(axis=1).to_numpy()
        complete_case_metrics[split] = (
            {name: metric(y[complete], p[complete], thresholds[name]) for name, p in probabilities.items()}
            if complete.any()
            else None
        )
        uncertainty[split] = paired_intervals(
            frame.loc[mask], y[mask], probabilities['calendar'][mask], probabilities['weather'][mask]
        )
        errors[split] = {}
        for name, p in probabilities.items():
            groups = {}
            for field in ('municipality_code', 'month'):
                groups[field] = [
                    {'group': str(k), **metric(y[g.index], p[g.index], thresholds[name])}
                    for k, g in frame.loc[mask].groupby(field)
                ]
            # Evaluate a fixed one-check/day budget within the five reserved municipalities.
            ranked = frame.loc[mask, ['as_of', 'municipality_code']].copy()
            ranked['probability'] = p[mask]
            chosen = (
                ranked.sort_values(['as_of', 'probability', 'municipality_code'], ascending=[True, False, True])
                .groupby('as_of')
                .head(1)
                .index
            )
            groups['one_check_per_day'] = {
                'selected': len(chosen),
                'positives_found': int(y[chosen].sum()),
                'precision': float(y[chosen].mean()),
                'recall': float(y[chosen].sum() / y[mask].sum()),
            }
            errors[split][name] = groups
    episodes = []
    for code, rows in frame.loc[masks['spatial_test']].groupby('municipality_code'):
        positive = rows.loc[rows.label_fire_detection_72h.eq(1)].copy()
        positive['episode'] = positive.as_of.diff().gt(pd.Timedelta(days=1)).cumsum()
        for _, group in positive.groupby('episode'):
            episodes.append(
                {
                    'municipality_code': code,
                    'start': group.as_of.min().isoformat(),
                    'end': group.as_of.max().isoformat(),
                    'positive_windows': len(group),
                    'weather_max_probability': float(probabilities['weather'][group.index].max()),
                    'weather_found': bool((probabilities['weather'][group.index] >= thresholds['weather']).any()),
                }
            )
    summary = []
    for code, rows in frame.groupby('municipality_code'):
        for year, subset in rows.groupby(rows.as_of.dt.year):
            summary.append(
                {
                    'municipality_code': code,
                    'year': int(year),
                    'days': len(subset),
                    'complete_weather_days': int(subset[WEATHER].notna().all(axis=1).sum()),
                    'valid_days': {c: int(subset[c].notna().sum()) for c in WEATHER},
                }
            )
    improvements = {
        split: results[split]['weather']['ap'] > results[split]['calendar']['ap']
        and results[split]['weather']['brier'] < results[split]['calendar']['brier']
        for split in results
    }
    result = {
        'schema_version': '1.0',
        'kind': 'weather_experiment',
        'data_origin': 'external',
        'generated_at': datetime.now(timezone.utc).isoformat(),
        'protocol': PROTOCOL,
        'sources': sources,
        'sample_count': len(frame),
        'features': WEATHER,
        'metrics': results,
        'complete_case_metrics': complete_case_metrics,
        'models': models,
        'errors': errors,
        'episodes': episodes,
        'uncertainty': uncertainty,
        'station_mapping': mappings,
        'hourly_coverage': coverage,
        'daily_coverage': summary,
        'conclusion': {
            'weather_improves_calendar': improvements,
            'operationally_validated': False,
            'independent_test_completed': False,
            'text': 'Análise retrospectiva exploratória. Disponibilidade histórica por registro INMET desconhecida. Teste prospectivo pendente.',
        },
    }
    result['model_fingerprint'] = sha256(
        json.dumps(
            {
                'models': models,
                'mapping': mappings,
                'features': WEATHER,
                'code_sha256': sha256(Path(__file__).read_bytes()).hexdigest(),
            },
            sort_keys=True,
        ).encode()
    ).hexdigest()
    atomic_json(result, out / 'experiment.json')
    versions = root / 'research/data/builds/weather'
    versions.mkdir(parents=True, exist_ok=True)
    digest = sha256((out / 'experiment.json').read_bytes()).hexdigest()
    atomic_json(result, versions / f'{digest}.json')
    print(json.dumps({'metrics': results, 'improves': improvements, 'samples': len(frame)}, ensure_ascii=False))
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--repo-root', type=Path, default=Path('.'))
    build(parser.parse_args().repo_root.resolve())
