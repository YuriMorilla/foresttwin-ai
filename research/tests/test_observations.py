from datetime import timezone

import pytest
from test_sources import archive, fetch

from foresttwin_study.observations import parse_inpe_archive

HEADER = 'id_bdq,foco_id,lat,lon,data_pas,pais,estado,municipio,bioma\n'
ROW = '1,abc,-20.75,-51.68,2025-01-02 03:04:05,Brasil,MATO GROSSO DO SUL,TRÊS LAGOAS,Cerrado\n'


def test_parses_2025_header_and_latin1(tmp_path):
    asset = fetch(tmp_path, archive((HEADER + ROW).encode('latin-1')))
    detections, audit = parse_inpe_archive(asset)
    assert len(detections) == 1
    detection = detections[0]
    assert detection.id == 'abc'
    assert detection.observed_at.isoformat() == '2025-01-02T03:04:05+00:00'
    assert detection.observed_at.tzinfo == timezone.utc
    assert detection.source_municipality == 'TRÊS LAGOAS'
    assert detection.source_year == 2025
    assert detection.asset_sha256 == asset.sha256
    assert audit.encoding == 'latin-1' and audit.invalid_rows == 0
    assert audit.total_rows == 1 and audit.accepted_rows == 1


@pytest.mark.parametrize(
    'content',
    [HEADER.replace('lat,', '') + ROW, HEADER + ROW.replace('-20.75', 'nan'), HEADER + ROW.replace('-51.68', '181')],
)
def test_rejects_missing_column_and_invalid_coordinate(tmp_path, content):
    asset = fetch(tmp_path, archive(content.encode('latin-1')))
    with pytest.raises(ValueError):
        parse_inpe_archive(asset)


def test_deduplicates_foco_id_with_audit(tmp_path):
    asset = fetch(
        tmp_path,
        archive(
            (HEADER + ROW + ROW + ROW.replace('abc', 'other').replace('MATO GROSSO DO SUL', 'SÃO PAULO')).encode(
                'latin-1'
            )
        ),
    )
    detections, audit = parse_inpe_archive(asset)
    assert [d.id for d in detections] == ['abc']
    assert audit.duplicate_rows == 1 and audit.filtered_rows == 1
    assert audit.total_rows == 3 and audit.accepted_rows == 1


def test_invalid_row_exposes_counted_audit(tmp_path):
    asset = fetch(tmp_path, archive((HEADER + ROW + ROW.replace('-20.75', '91')).encode('utf-8')))
    with pytest.raises(ValueError) as failure:
        parse_inpe_archive(asset)
    assert failure.value.audit.invalid_rows == 1
    assert failure.value.audit.total_rows == 2


def test_utf8_duplicate_rule_is_independent_of_order(tmp_path):
    changed = ROW.replace('-20.75', '-20.80')
    first = fetch(tmp_path, archive((HEADER + ROW + changed).encode('utf-8')))
    second = fetch(tmp_path, archive((HEADER + changed + ROW).encode('utf-8')))
    a, audit = parse_inpe_archive(first)
    b, _ = parse_inpe_archive(second)
    assert a[0].latitude == b[0].latitude == -20.80
    assert audit.encoding == 'utf-8' and audit.duplicate_rows == 1


def test_rejects_tampered_asset_before_parsing(tmp_path):
    asset = fetch(tmp_path, archive((HEADER + ROW).encode('utf-8')))
    asset.path.write_bytes(b'changed')
    with pytest.raises(ValueError, match='SHA-256'):
        parse_inpe_archive(asset)
