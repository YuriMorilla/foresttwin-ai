"""Versioned IBGE units and auditable spatial assignment of orbital observations.

Areas use the equal-area EPSG:6933 projection. Native geometry is retained;
``to_wgs84`` creates the display copy. A point on a shared edge/vertex is
assigned to the lexicographically smallest seven-digit IBGE code among all
polygons covering it. Names are used only for source-quality comparison.
"""

import hashlib
import io
import math
import re
import unicodedata
from dataclasses import asdict, dataclass
from pathlib import PurePosixPath
from typing import Literal, Sequence

import geopandas as gpd
import pandas as pd
from shapely.geometry import Point

from .contracts import Detection, RawAsset
from .sources import validate_zip


@dataclass(frozen=True)
class SpatialAudit:
    total_rows: int
    assigned_rows: int
    unmatched_rows: int
    boundary_rows: int
    source_disagreements: int
    invalid_rows: int
    geometry_version: str


class SpatialAssignmentError(ValueError):
    """Fatal coordinate error; audit counts describe progress, no partial output."""

    def __init__(self, message: str, audit: SpatialAudit):
        super().__init__(message)
        self.audit = audit


def _validate_municipalities(frame: gpd.GeoDataFrame) -> None:
    if frame.crs is None:
        raise ValueError('Municipal geometry requires a CRS')
    if not {'CD_MUN', 'NM_MUN'}.issubset(frame.columns):
        raise ValueError('IBGE schema requires CD_MUN and NM_MUN')
    if frame.empty:
        raise ValueError('No MS municipalities')
    if not frame.CD_MUN.map(lambda code: isinstance(code, str) and re.fullmatch(r'50\d{5}', code) is not None).all():
        raise ValueError('Municipalities must have seven-digit MS IBGE codes')
    if frame.CD_MUN.duplicated().any():
        raise ValueError('Duplicate IBGE municipal code')
    if not frame.NM_MUN.map(lambda name: isinstance(name, str) and bool(name.strip())).all():
        raise ValueError('Missing IBGE municipality name')
    if (
        frame.geometry.isna().any()
        or frame.geometry.is_empty.any()
        or not frame.geometry.is_valid.all()
        or not frame.geom_type.isin(['Polygon', 'MultiPolygon']).all()
    ):
        raise ValueError('Invalid polygon in municipal geometry')


def _version(frame: gpd.GeoDataFrame) -> str:
    if 'geometry_version' not in frame or frame.geometry_version.isna().any() or frame.geometry_version.nunique() != 1:
        raise ValueError('Exactly one geometry_version is required')
    version = frame.geometry_version.iloc[0]
    if version not in ('2019', '2023'):
        raise ValueError('Unsupported geometry_version')
    return version


def load_ms_municipalities(asset: RawAsset, geometry_version: Literal['2019', '2023']) -> gpd.GeoDataFrame:
    """Read one validated IBGE shapefile from immutable ZIP bytes, without extraction."""
    if geometry_version not in ('2019', '2023'):
        raise ValueError('Unsupported geometry_version')
    payload = asset.path.read_bytes()
    if hashlib.sha256(payload).hexdigest() != asset.sha256:
        raise ValueError('Raw asset SHA-256 mismatch')
    members = validate_zip(payload)
    shapes = [PurePosixPath(member.filename) for member in members if member.filename.lower().endswith('.shp')]
    if len(shapes) != 1:
        raise ValueError('Expected exactly one IBGE shapefile')
    names = {member.filename.lower() for member in members}
    if any(str(shapes[0].with_suffix(suffix)).lower() not in names for suffix in ('.shx', '.dbf', '.prj')):
        raise ValueError('Shapefile requires SHX, DBF and PRJ with CRS')
    frame = gpd.read_file(io.BytesIO(payload), encoding='UTF-8')
    _validate_municipalities(frame)
    frame = frame.sort_values('CD_MUN').reset_index(drop=True)
    projected = frame.to_crs(6933)
    if not projected.geometry.is_valid.all():
        raise ValueError('Invalid polygon after EPSG:6933 transformation')
    frame['geometry_version'] = geometry_version
    frame['area_m2'] = projected.area
    if not frame.area_m2.map(lambda area: math.isfinite(area) and area > 0).all():
        raise ValueError('Invalid projected municipal area')
    frame.attrs = {
        'geometry_version': geometry_version,
        'source_crs': frame.crs.to_string(),
        'area_crs': 'EPSG:6933',
        'display_crs': 'EPSG:4326',
        'asset_sha256': asset.sha256,
        'source_url': asset.source_url,
        'retrieved_at': asset.retrieved_at.isoformat(),
        'http_metadata': dict(asset.http_metadata),
        'columns': list(frame.columns),
        'attribution': 'IBGE',
    }
    return frame


def to_wgs84(municipalities: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """Produce a WGS84 display copy, retaining the projected area and provenance."""
    _validate_municipalities(municipalities)
    return municipalities.to_crs(4326)


def study_region_ids(
    geometry_2019: gpd.GeoDataFrame, geometry_2023: gpd.GeoDataFrame, tres_lagoas_code: str
) -> set[str]:
    """Union the focal code and polygons touching its boundary in either version."""
    result = {tres_lagoas_code}
    for frame, expected in ((geometry_2019, '2019'), (geometry_2023, '2023')):
        _validate_municipalities(frame)
        if _version(frame) != expected:
            raise ValueError(f'Expected geometry_version {expected}')
        selected = frame.loc[frame.CD_MUN == tres_lagoas_code]
        if len(selected) != 1:
            raise ValueError('Focal IBGE code missing from geometry version')
        result.update(frame.loc[frame.geometry.touches(selected.geometry.iloc[0]), 'CD_MUN'])
    return result


def study_region_manifest(
    geometry_2019: gpd.GeoDataFrame, geometry_2023: gpd.GeoDataFrame, tres_lagoas_code: str
) -> dict:
    """JSON-serializable region definition for the pipeline's immutable manifest."""
    codes = study_region_ids(geometry_2019, geometry_2023, tres_lagoas_code)
    names = {
        version: dict(zip(frame.CD_MUN, frame.NM_MUN))
        for version, frame in (('2019', geometry_2019), ('2023', geometry_2023))
    }
    return {
        'tres_lagoas_code': tres_lagoas_code,
        'predicate': 'touches (shared boundary or vertex); union of 2019 and 2023 plus focal code',
        'boundary_rule': 'covers; smallest seven-digit IBGE code wins',
        'municipalities': [
            {'code': code, 'names': {version: values.get(code) for version, values in names.items()}}
            for code in sorted(codes)
        ],
        'sources': {'2019': dict(geometry_2019.attrs), '2023': dict(geometry_2023.attrs)},
    }


def _normalized_name(name: str) -> str:
    return ' '.join(
        ''.join(character for character in unicodedata.normalize('NFKD', name) if not unicodedata.combining(character))
        .upper()
        .split()
    )


ASSIGNMENT_COLUMNS = [
    *Detection.__dataclass_fields__,
    'municipality_code',
    'municipality_name',
    'geometry_version',
    'candidate_codes',
    'on_boundary',
    'source_disagreement',
]


def assign_detections(
    detections: Sequence[Detection], municipalities: gpd.GeoDataFrame
) -> tuple[pd.DataFrame, SpatialAudit]:
    """Assign by point coverage, retaining unmatched rows and INPE name discrepancies."""
    _validate_municipalities(municipalities)
    version = _version(municipalities)
    display = to_wgs84(municipalities).reset_index(drop=True)
    index = display.sindex
    rows = []
    assigned = unmatched = boundary = disagreement = 0
    seen = set()
    for detection in detections:
        if not (
            math.isfinite(detection.latitude)
            and math.isfinite(detection.longitude)
            and -90 <= detection.latitude <= 90
            and -180 <= detection.longitude <= 180
        ):
            raise SpatialAssignmentError(
                f'Invalid coordinate for detection {detection.id}',
                SpatialAudit(len(rows) + 1, assigned, unmatched, boundary, disagreement, 1, version),
            )
        key = detection.id, detection.asset_sha256
        if key in seen:
            raise ValueError('Duplicate observation identity (id, asset_sha256)')
        seen.add(key)
        point = Point(detection.longitude, detection.latitude)
        candidates = display.iloc[index.query(point, predicate='intersects')].sort_values('CD_MUN')
        code = name = None
        on_boundary = source_disagreement = False
        if len(candidates):
            selected = candidates.iloc[0]
            code, name = selected.CD_MUN, selected.NM_MUN
            on_boundary = not selected.geometry.contains(point)
            source_disagreement = _normalized_name(detection.source_municipality) != _normalized_name(name)
            assigned += 1
            boundary += int(on_boundary)
            disagreement += int(source_disagreement)
        else:
            unmatched += 1
        rows.append(
            {
                **asdict(detection),
                'municipality_code': code,
                'municipality_name': name,
                'geometry_version': version,
                'candidate_codes': tuple(candidates.CD_MUN),
                'on_boundary': on_boundary,
                'source_disagreement': source_disagreement,
            }
        )
    result = pd.DataFrame(rows, columns=ASSIGNMENT_COLUMNS)
    result.attrs['geometry_version'] = version
    return result, SpatialAudit(len(rows), assigned, unmatched, boundary, disagreement, 0, version)


def compare_assignments(assignments_2019: pd.DataFrame, assignments_2023: pd.DataFrame) -> pd.DataFrame:
    """Return only changed codes, joining observation identities rather than row order."""
    keys = ['id', 'asset_sha256']
    for frame, version in ((assignments_2019, '2019'), (assignments_2023, '2023')):
        if not frame.empty and set(frame.geometry_version) != {version}:
            raise ValueError(f'Expected geometry_version {version}')
    comparison = assignments_2019.merge(
        assignments_2023, on=keys, how='outer', suffixes=('_2019', '_2023'), validate='one_to_one', indicator=True
    )
    if not comparison['_merge'].eq('both').all():
        raise ValueError('Both geometry assignments must contain the same observations')
    left, right = comparison.municipality_code_2019, comparison.municipality_code_2023
    same = left.eq(right) | (left.isna() & right.isna())
    return comparison.loc[~same].drop(columns='_merge').sort_values(keys).reset_index(drop=True)
