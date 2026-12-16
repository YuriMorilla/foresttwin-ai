import hashlib
import io
import json
import zipfile
from datetime import datetime, timezone

import pytest

from foresttwin_study.contracts import SourceSpec
from foresttwin_study.sources import fetch_source

URL = 'https://dataserver-coids.inpe.br/focos_br_ref_2025.zip'
NOW = datetime(2026, 10, 15, tzinfo=timezone.utc)


def archive(content=b'test', name='focos.csv'):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w') as z:
        z.writestr(name, content)
    return stream.getvalue()


class Response(io.BytesIO):
    headers = {'Content-Type': 'application/zip'}

    def geturl(self):
        return URL


def fetch(tmp_path, payload, now=NOW):
    return fetch_source(
        SourceSpec('inpe-2025', URL, 10000), tmp_path, opener=lambda request: Response(payload), now=now
    )


def test_rejects_non_official_url_and_oversize_zip(tmp_path):
    for url in [
        'https://evil.test/a.zip',
        'http://dataserver-coids.inpe.br/a.zip',
        'https://user@dataserver-coids.inpe.br/a.zip',
    ]:
        with pytest.raises(ValueError):
            fetch_source(SourceSpec('bad', url, 10), tmp_path)
    with pytest.raises(ValueError, match='size'):
        fetch_source(SourceSpec('big', URL, 10), tmp_path, opener=lambda request: Response(archive()))
    with pytest.raises(ValueError, match='member'):
        fetch(tmp_path, archive(name='../escape.csv'))
    with pytest.raises(ValueError, match='ZIP'):
        fetch(tmp_path, b'not a zip')


def test_same_hash_reuses_raw_asset(tmp_path):
    payload = archive()
    first = fetch(tmp_path, payload)
    second = fetch(tmp_path, payload, datetime(2026, 10, 16, tzinfo=timezone.utc))
    assert first == second
    assert first.sha256 == hashlib.sha256(payload).hexdigest()
    assert first.path.read_bytes() == payload
    assert first.retrieved_at == NOW
    assert len((tmp_path / 'manifest.jsonl').read_text().splitlines()) == 1


def test_records_changed_hash_as_new_version(tmp_path):
    first = fetch(tmp_path, archive(b'one'))
    second = fetch(tmp_path, archive(b'two'))
    assert first.sha256 != second.sha256
    assert first.path.exists() and second.path.exists()
    entries = [json.loads(line) for line in (tmp_path / 'manifest.jsonl').read_text().splitlines()]
    assert [entry['sha256'] for entry in entries] == [first.sha256, second.sha256]


def test_rejects_redirect_and_uncompressed_bomb(tmp_path):
    class Redirect(Response):
        def geturl(self):
            return 'https://evil.test/archive.zip'

    with pytest.raises(ValueError, match='official'):
        fetch_source(SourceSpec('redirect', URL, 10000), tmp_path, opener=lambda request: Redirect(archive()))
    from urllib.request import Request

    from foresttwin_study.sources import _OfficialRedirect

    with pytest.raises(ValueError, match='official'):
        _OfficialRedirect().redirect_request(Request(URL), None, 302, '', {}, 'https://evil.test/archive.zip')
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, 'w', compression=zipfile.ZIP_DEFLATED) as z:
        z.writestr('bomb.csv', b'0' * 2_000_000)
    with pytest.raises(ValueError, match='size'):
        fetch(tmp_path, stream.getvalue())


def test_rejects_tampered_stored_asset_and_naive_time(tmp_path):
    payload = archive()
    asset = fetch(tmp_path, payload)
    asset.path.write_bytes(b'tampered')
    with pytest.raises(ValueError, match='hash'):
        fetch(tmp_path, payload)
    with pytest.raises(ValueError, match='timezone'):
        fetch(tmp_path, payload, datetime(2026, 1, 1))


def test_retrieval_time_is_after_response_is_received(tmp_path):
    class TimedResponse(Response):
        def __exit__(self, *args):
            self.received_at = datetime.now(timezone.utc)
            return super().__exit__(*args)

    response = TimedResponse(archive())
    asset = fetch_source(SourceSpec('time', URL, 10000), tmp_path, opener=lambda request: response)
    assert asset.retrieved_at >= response.received_at
