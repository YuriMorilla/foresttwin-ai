"""Bounded HTTPS ingestion with immutable bytes and an append-only manifest."""

import hashlib
import io
import json
import stat
import zipfile
from datetime import datetime, timezone
from pathlib import Path, PurePosixPath
from typing import Callable
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from .contracts import RawAsset, SourceSpec

HOSTS = frozenset({'dataserver-coids.inpe.br', 'geoftp.ibge.gov.br'})
MAX_UNCOMPRESSED_BYTES = 2_000_000_000


def _validate_url(url: str) -> None:
    parsed = urlsplit(url)
    if (
        parsed.scheme != 'https'
        or parsed.hostname not in HOSTS
        or parsed.username is not None
        or parsed.password is not None
        or parsed.port not in (None, 443)
        or parsed.fragment
    ):
        raise ValueError('Source must use HTTPS on an approved official INPE/IBGE host')


class _OfficialRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def validate_zip(payload: bytes) -> list[zipfile.ZipInfo]:
    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            members = archive.infolist()
            if not members or len(members) > 1000:
                raise ValueError('Invalid ZIP member count')
            names = set()
            total = 0
            for member in members:
                name = member.filename
                path = PurePosixPath(name)
                if (
                    name in names
                    or '\\' in name
                    or path.is_absolute()
                    or '..' in path.parts
                    or ':' in name
                    or stat.S_ISLNK(member.external_attr >> 16)
                    or member.flag_bits & 1
                ):
                    raise ValueError(f'Unsafe ZIP member: {name}')
                names.add(name)
                total += member.file_size
                if total > MAX_UNCOMPRESSED_BYTES or member.file_size > max(1, member.compress_size) * 1000:
                    raise ValueError('ZIP uncompressed size exceeds limit')
            return members
    except zipfile.BadZipFile as error:
        raise ValueError('Invalid ZIP archive') from error


def fetch_source(
    spec: SourceSpec, raw_root: Path, *, opener: Callable | None = None, now: datetime | None = None
) -> RawAsset:
    _validate_url(spec.url)
    if not spec.key.strip() or spec.max_bytes <= 0:
        raise ValueError('Source key and positive size limit are required')
    retrieved = now if now is not None else datetime.now(timezone.utc)
    if retrieved.tzinfo is None or retrieved.utcoffset() is None:
        raise ValueError('retrieved_at must be timezone-aware')
    retrieved = retrieved.astimezone(timezone.utc)
    open_response = opener or (lambda request: build_opener(_OfficialRedirect()).open(request, timeout=120))
    with open_response(Request(spec.url, headers={'User-Agent': 'ForestTwin-Study/0.1'})) as response:
        _validate_url(response.geturl())
        headers = {str(k).lower(): str(v) for k, v in response.headers.items()}
        if 'content-length' in headers and int(headers['content-length']) > spec.max_bytes:
            raise ValueError('Response size exceeds limit')
        content_type = headers.get('content-type', '').split(';')[0].strip().lower()
        if content_type and content_type not in {
            'application/zip',
            'application/x-zip-compressed',
            'application/octet-stream',
        }:
            raise ValueError('Response content type is not ZIP')
        chunks = []
        size = 0
        while chunk := response.read(min(1024 * 1024, spec.max_bytes + 1 - size)):
            size += len(chunk)
            if size > spec.max_bytes:
                raise ValueError('Response size exceeds limit')
            chunks.append(chunk)
    # Availability is conservatively recorded after receiving the entire response.
    if now is None:
        retrieved = datetime.now(timezone.utc)
    payload = b''.join(chunks)
    validate_zip(payload)
    digest = hashlib.sha256(payload).hexdigest()
    raw_root = Path(raw_root).resolve()
    raw_root.mkdir(parents=True, exist_ok=True)
    lock = raw_root / '.ingestion.lock'
    try:
        lock_stream = lock.open('x')
    except FileExistsError as error:
        raise RuntimeError('Another ingestion owns the raw manifest lock') from error
    try:
        manifest = raw_root / 'manifest.jsonl'
        entries = (
            [json.loads(line) for line in manifest.read_text(encoding='utf-8').splitlines()]
            if manifest.exists()
            else []
        )
        path = raw_root / digest / 'original.zip'
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise ValueError('Stored raw asset hash mismatch')
        # Same bytes keep their FIRST recorded retrieval, including across source keys.
        previous = next((entry for entry in entries if entry['sha256'] == digest), None)
        if previous:
            if not path.exists():
                raise ValueError('Manifest references missing raw bytes')
            return RawAsset(
                previous['key'],
                digest,
                path,
                datetime.fromisoformat(previous['retrieved_at']),
                previous['source_url'],
                previous['http_metadata'],
            )
        path.parent.mkdir(parents=True, exist_ok=True)
        if not path.exists():
            with path.open('xb') as stream:
                stream.write(payload)
        metadata = {
            key: value
            for key, value in headers.items()
            if key in {'content-type', 'content-length', 'last-modified', 'etag'}
        }
        entry = {
            'key': spec.key,
            'sha256': digest,
            'path': f'{digest}/original.zip',
            'retrieved_at': retrieved.isoformat(),
            'source_url': spec.url,
            'http_metadata': metadata,
            'attribution': 'INPE Programa Queimadas'
            if urlsplit(spec.url).hostname == 'dataserver-coids.inpe.br'
            else 'IBGE',
            'license': 'Public official source; retain provider attribution and verify reuse terms',
        }
        with manifest.open('a', encoding='utf-8', newline='\n') as stream:
            stream.write(json.dumps(entry, ensure_ascii=False, sort_keys=True) + '\n')
        return RawAsset(spec.key, digest, path, retrieved, spec.url, metadata)
    finally:
        lock_stream.close()
        lock.unlink()
