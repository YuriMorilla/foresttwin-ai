"""Portable, bounded HTTPS transport for the research collectors.

Replaces the previous curl/PowerShell subprocesses (Windows only) with
the standard library. It uses ``http.client`` (the layer under
``urllib.request``) directly, so redirects are never followed and every read can
be bounded by the total deadline. Guarantees:

* HTTPS only; host in an explicit allow-list; optional path allow-list;
* no user, password, explicit port or fragment in the URL;
* zero redirects: any 3xx is refused and its target is never requested;
* the size limit is enforced while streaming (and against Content-Length first);
* separate connection timeout and total deadline for the whole attempt;
* a bounded number of retries, with exponential backoff, only for transient
  statuses and network timeouts/disconnections.

Errors stay within the families callers already handle: policy and size errors
are ``ValueError``; HTTP status, timeout and network errors are ``OSError``.
"""
from __future__ import annotations

from collections.abc import Callable, Collection
import http.client
import ssl
import time
from urllib.parse import urlsplit

TRANSIENT_STATUSES = frozenset({408, 429, 500, 502, 503, 504})
CHUNK_BYTES = 64 * 1024
USER_AGENT = 'foresttwin-study (research collector)'

Connect = Callable[[str, float], http.client.HTTPConnection]


class FetchPolicyError(ValueError):
    """The URL breaks the transport policy; nothing was sent."""


class RedirectRefused(FetchPolicyError):
    def __init__(self, status: int, location: str | None):
        super().__init__(f'Redirect HTTP {status} refused (Location: {location!r})')
        self.status = status
        self.location = location


class ResponseTooLarge(ValueError):
    def __init__(self, max_bytes: int):
        super().__init__(f'Response exceeds the {max_bytes}-byte limit')
        self.max_bytes = max_bytes


class HTTPStatusError(OSError):
    def __init__(self, status: int, payload: bytes = b''):
        super().__init__(f'HTTP {status}')
        self.status = status
        self.payload = payload


def _https(host: str, timeout: float) -> http.client.HTTPConnection:
    return http.client.HTTPSConnection(host, 443, timeout=timeout,
                                       context=ssl.create_default_context())


def validate_url(url: str, allowed_hosts: Collection[str],
                 allowed_paths: Collection[str] | None = None):
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError as exc:
        raise FetchPolicyError(f'Malformed URL: {exc}') from exc
    if parsed.scheme != 'https':
        raise FetchPolicyError('Only HTTPS URLs are allowed')
    if parsed.username is not None or parsed.password is not None or '@' in parsed.netloc:
        raise FetchPolicyError('Credentials in the URL are not allowed')
    if port is not None or parsed.netloc.endswith(':'):
        raise FetchPolicyError('An explicit port in the URL is not allowed')
    if parsed.fragment:
        raise FetchPolicyError('Fragments are not allowed')
    if parsed.hostname is None or parsed.hostname not in allowed_hosts:
        raise FetchPolicyError(f'Host not in the allow-list: {parsed.hostname!r}')
    if allowed_paths is not None and parsed.path not in allowed_paths:
        raise FetchPolicyError(f'Path not in the allow-list: {parsed.path!r}')
    return parsed


def fetch_bytes(url: str, *, allowed_hosts: Collection[str], max_bytes: int,
                timeout: tuple[float, float], retries: int = 0,
                allowed_paths: Collection[str] | None = None,
                retry_statuses: Collection[int] = TRANSIENT_STATUSES,
                backoff_seconds: float = 2.0,
                sleep: Callable[[float], None] = time.sleep,
                connect: Connect = _https) -> bytes:
    """GET ``url`` and return the body of a 2xx response.

    ``timeout`` is ``(connect_seconds, total_seconds)`` for each attempt.
    ``retries`` is the number of extra attempts (0 = one attempt in total);
    the wait before retry *n* is ``backoff_seconds * 2**n``.
    """
    if max_bytes <= 0 or retries < 0:
        raise ValueError('max_bytes must be positive and retries non-negative')
    connect_timeout, total_timeout = timeout
    if connect_timeout <= 0 or total_timeout <= 0:
        raise ValueError('Timeouts must be positive')
    parsed = validate_url(url, allowed_hosts, allowed_paths)
    target = (parsed.path or '/') + (f'?{parsed.query}' if parsed.query else '')
    for attempt in range(retries + 1):
        try:
            return _attempt(parsed.hostname, target, max_bytes, connect_timeout,
                            total_timeout, connect)
        except HTTPStatusError as exc:
            if exc.status not in retry_statuses or attempt == retries:
                raise
        except (TimeoutError, ConnectionError):
            if attempt == retries:
                raise
        sleep(backoff_seconds * 2 ** attempt)
    raise AssertionError('unreachable')


def _attempt(host: str, target: str, max_bytes: int, connect_timeout: float,
             total_timeout: float, connect: Connect) -> bytes:
    deadline = time.monotonic() + total_timeout

    def remaining() -> float:
        left = deadline - time.monotonic()
        if left <= 0:
            raise TimeoutError(f'Total time limit of {total_timeout}s exceeded')
        return left

    connection = connect(host, min(connect_timeout, total_timeout))
    try:
        connection.request('GET', target, headers={
            'Host': host, 'User-Agent': USER_AGENT, 'Accept': '*/*',
            'Accept-Encoding': 'identity', 'Connection': 'close'})
        sock = connection.sock

        def bound_next_read() -> None:
            # The server may close the socket once the body is complete.
            if sock is not None and sock.fileno() != -1:
                sock.settimeout(remaining())
            else:
                remaining()

        bound_next_read()
        response = connection.getresponse()
        status = response.status
        if 300 <= status < 400:
            raise RedirectRefused(status, response.getheader('Location'))
        declared = response.getheader('Content-Length')
        if declared is not None and declared.strip().isdigit() and int(declared) > max_bytes:
            raise ResponseTooLarge(max_bytes)
        body = bytearray()
        while not response.isclosed():
            bound_next_read()
            chunk = response.read1(CHUNK_BYTES)
            if not chunk:
                break
            body += chunk
            if len(body) > max_bytes:
                raise ResponseTooLarge(max_bytes)
        remaining()
        if not 200 <= status < 300:
            raise HTTPStatusError(status, bytes(body))
        return bytes(body)
    except http.client.HTTPException as exc:
        raise ConnectionError(f'Invalid HTTP response: {exc!r}') from exc
    finally:
        connection.close()
