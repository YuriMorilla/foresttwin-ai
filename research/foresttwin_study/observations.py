"""Strict INPE annual reference parser. Invalid input stops the stage."""

import csv
import hashlib
import io
import math
import zipfile
from datetime import datetime, timezone

from .contracts import Detection, ParseAudit, ParseError, RawAsset
from .sources import validate_zip

COLUMNS = ('id_bdq', 'foco_id', 'lat', 'lon', 'data_pas', 'pais', 'estado', 'municipio', 'bioma')


def _stable_order(item):
    return (item.observed_at, item.latitude, item.longitude, item.source_municipality)


def parse_inpe_archive(asset: RawAsset) -> tuple[list[Detection], ParseAudit]:
    payload = asset.path.read_bytes()
    if hashlib.sha256(payload).hexdigest() != asset.sha256:
        raise ValueError('Raw asset SHA-256 mismatch')
    members = validate_zip(payload)
    csv_members = [member for member in members if member.filename.lower().endswith('.csv') and not member.is_dir()]
    if len(csv_members) != 1:
        raise ValueError('Expected exactly one CSV member in INPE archive')
    with zipfile.ZipFile(io.BytesIO(payload)) as archive:
        try:
            content = archive.read(csv_members[0])
        except (zipfile.BadZipFile, RuntimeError, NotImplementedError) as error:
            raise ValueError('Cannot read INPE ZIP member') from error
    try:
        text = content.decode('utf-8-sig')
        encoding = 'utf-8'
    except UnicodeDecodeError:
        text = content.decode('latin-1')
        encoding = 'latin-1'
    reader = csv.DictReader(io.StringIO(text, newline=''), strict=True)
    columns = tuple(reader.fieldnames or ())
    if columns != COLUMNS:
        raise ValueError(f'Unexpected INPE schema: {columns!r}; expected {COLUMNS!r}')
    detections: dict[str, Detection] = {}
    total = duplicates = filtered = 0
    try:
        for row in reader:
            total += 1
            try:
                if None in row or any(value is None or not value.strip() for value in row.values()):
                    raise ValueError('missing or extra value')
                latitude, longitude = float(row['lat']), float(row['lon'])
                if not (
                    math.isfinite(latitude)
                    and math.isfinite(longitude)
                    and -90 <= latitude <= 90
                    and -180 <= longitude <= 180
                ):
                    raise ValueError('invalid coordinate')
                observed = datetime.fromisoformat(row['data_pas'].replace('Z', '+00:00'))
                # INPE data_pas is UTC passage time, never publication/availability.
                observed = (
                    observed.replace(tzinfo=timezone.utc)
                    if observed.tzinfo is None
                    else observed.astimezone(timezone.utc)
                )
                detection = Detection(
                    row['foco_id'].strip(),
                    observed,
                    latitude,
                    longitude,
                    row['municipio'].strip(),
                    observed.year,
                    asset.sha256,
                )
            except (ValueError, TypeError) as error:
                raise ParseError(
                    f'Invalid INPE row {reader.line_num}: {error}',
                    ParseAudit(
                        total, len(detections), duplicates, filtered, 1, encoding, columns, csv_members[0].filename
                    ),
                ) from error
            if row['estado'].strip().upper() not in {'MATO GROSSO DO SUL', 'MS'}:
                filtered += 1
                continue
            previous = detections.get(detection.id)
            if previous is not None:
                duplicates += 1
                # Stable lexicographic minimum; independent of CSV row ordering.
                detection = min(previous, detection, key=_stable_order)
            detections[detection.id] = detection
    except csv.Error as error:
        raise ParseError(
            f'Malformed INPE CSV at line {reader.line_num}',
            ParseAudit(total + 1, len(detections), duplicates, filtered, 1, encoding, columns, csv_members[0].filename),
        ) from error
    result = [detections[key] for key in sorted(detections)]
    return result, ParseAudit(total, len(result), duplicates, filtered, 0, encoding, columns, csv_members[0].filename)
