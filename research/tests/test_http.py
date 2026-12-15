"""Portable bounded HTTPS transport (replaces curl.exe).

The tests talk to a real local socket server. The connection factory is
swapped so the URL policy still sees ``https://`` while bytes travel over a
plain local socket; streaming, timeouts, redirects and retries are exercised
for real, not mocked.
"""

import threading
import time
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from foresttwin_study.http import FetchPolicyError, HTTPStatusError, RedirectRefused, ResponseTooLarge, fetch_bytes

HOST = 'api.open-meteo.com'
SECONDS = (2.0, 5.0)


class Server:
    def __init__(self):
        self.routes = {}
        self.hits = []
        server = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def do_GET(self):  # noqa: N802 - stdlib API
                server.hits.append(self.path)
                route = server.routes.get(self.path.split('?')[0])
                if route is None:
                    self.send_response(404)
                    self.send_header('Content-Length', '0')
                    self.end_headers()
                    return
                route(self, len([hit for hit in server.hits if hit == self.path]))

            def log_message(self, *args):
                pass

        self.httpd = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        self.httpd.daemon_threads = True
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def connect(self, host, timeout):
        assert host == HOST
        return HTTPConnection('127.0.0.1', self.httpd.server_address[1], timeout=timeout)

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    instance = Server()
    yield instance
    instance.close()


def reply(handler, status, body=b'', headers=()):
    handler.send_response(status)
    for name, value in headers:
        handler.send_header(name, value)
    handler.send_header('Content-Length', str(len(body)))
    handler.end_headers()
    handler.wfile.write(body)


def fetch(server, path='/v1/forecast', **kwargs):
    options = {
        'allowed_hosts': {HOST},
        'max_bytes': 1_000_000,
        'timeout': SECONDS,
        'retries': 0,
        'connect': server.connect,
        'sleep': lambda seconds: None,
    }
    options.update(kwargs)
    return fetch_bytes(f'https://{HOST}{path}', **options)


def test_returns_body_and_sends_original_host(server):
    seen = {}

    def ok(handler, _):
        seen['host'] = handler.headers['Host']
        reply(handler, 200, b'{"ok": true}')

    server.routes['/v1/forecast'] = ok
    assert fetch(server, '/v1/forecast?a=1') == b'{"ok": true}'
    assert server.hits == ['/v1/forecast?a=1']
    assert seen['host'] == HOST


@pytest.mark.parametrize('status', [200, 400])
def test_server_closing_the_connection_after_the_body_is_handled(server, status):
    # Real APIs send "Connection: close"; the socket is gone once the body is read.
    server.routes['/v1/forecast'] = lambda handler, _: reply(
        handler, status, b'{"reason": "x"}', headers=[('Connection', 'close')]
    )
    if status == 200:
        assert fetch(server) == b'{"reason": "x"}'
    else:
        with pytest.raises(HTTPStatusError) as error:
            fetch(server)
        assert error.value.payload == b'{"reason": "x"}'


def test_no_content_is_an_empty_success_not_invented_data(server):
    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 204)
    assert fetch(server) == b''


@pytest.mark.parametrize(
    'url',
    [
        'http://api.open-meteo.com/v1/forecast',
        'ftp://api.open-meteo.com/v1/forecast',
        'https://evil.invalid/v1/forecast',
        'https://api.open-meteo.com.evil.invalid/v1/forecast',
        'https://user@api.open-meteo.com/v1/forecast',
        'https://user:secret@api.open-meteo.com/v1/forecast',
        'https://api.open-meteo.com@evil.invalid/v1/forecast',
        'https://api.open-meteo.com:443/v1/forecast',
        'https://api.open-meteo.com:444/v1/forecast',
        'https://api.open-meteo.com/v1/forecast#fragment',
        'https://api.open-meteo.com/other',
    ],
)
def test_refuses_unapproved_urls_before_any_connection(url):
    def never(host, timeout):
        raise AssertionError('connected despite policy violation')

    with pytest.raises(FetchPolicyError):
        fetch_bytes(
            url,
            allowed_hosts={HOST},
            allowed_paths={'/v1/forecast'},
            max_bytes=10,
            timeout=SECONDS,
            retries=0,
            connect=never,
        )


@pytest.mark.parametrize('status', [301, 302, 303, 307, 308])
def test_refuses_redirects_and_never_follows_them(server, status):
    server.routes['/v1/forecast'] = lambda handler, _: reply(
        handler, status, headers=[('Location', f'https://{HOST}/v1/elsewhere')]
    )
    server.routes['/v1/elsewhere'] = lambda handler, _: reply(handler, 200, b'followed')
    with pytest.raises(RedirectRefused):
        fetch(server, retries=2)
    assert server.hits == ['/v1/forecast']


def test_declared_oversize_is_refused_before_reading_body(server):
    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 200, b'x' * 2_000)
    with pytest.raises(ResponseTooLarge):
        fetch(server, max_bytes=1_000)


def test_undeclared_oversize_is_aborted_during_streaming(server):
    def stream(handler, _):
        handler.send_response(200)
        handler.send_header('Transfer-Encoding', 'chunked')
        handler.end_headers()
        chunk = b'x' * 65_536
        try:
            for _ in range(4):
                handler.wfile.write(b'%x\r\n%s\r\n' % (len(chunk), chunk))
                handler.wfile.flush()
            time.sleep(4)  # a post-hoc check would wait for this
            handler.wfile.write(b'0\r\n\r\n')
        except OSError:
            pass

    server.routes['/v1/forecast'] = stream
    started = time.monotonic()
    with pytest.raises(ResponseTooLarge):
        fetch(server, max_bytes=100_000, timeout=(2.0, 30.0))
    assert time.monotonic() - started < 3


def test_total_timeout_bounds_a_slow_trickle(server):
    def trickle(handler, _):
        handler.send_response(200)
        handler.send_header('Content-Length', '1000')
        handler.end_headers()
        try:
            for _ in range(1000):
                handler.wfile.write(b'x')
                handler.wfile.flush()
                time.sleep(0.1)
        except OSError:
            pass

    server.routes['/v1/forecast'] = trickle
    started = time.monotonic()
    with pytest.raises(TimeoutError):
        fetch(server, timeout=(2.0, 1.0))
    assert time.monotonic() - started < 2.5


def test_connect_timeout_is_passed_to_the_connection():
    seen = []

    def refuse(host, timeout):
        seen.append(timeout)
        raise TimeoutError('connect timed out')

    with pytest.raises(TimeoutError):
        fetch_bytes(
            f'https://{HOST}/v1/forecast',
            allowed_hosts={HOST},
            max_bytes=10,
            timeout=(3.0, 20.0),
            retries=0,
            connect=refuse,
        )
    assert seen == [3.0]


def test_retries_transient_status_with_bounded_backoff(server):
    server.routes['/v1/forecast'] = lambda handler, n: reply(
        handler, 503 if n < 3 else 200, b'busy' if n < 3 else b'done'
    )
    waits = []
    assert fetch(server, retries=2, backoff_seconds=1.5, sleep=waits.append) == b'done'
    assert waits == [1.5, 3.0]
    assert len(server.hits) == 3


def test_gives_up_after_the_retry_budget_with_status_and_payload(server):
    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 429, b'slow down')
    with pytest.raises(HTTPStatusError) as error:
        fetch(server, retries=1)
    assert error.value.status == 429
    assert error.value.payload == b'slow down'
    assert len(server.hits) == 2
    assert isinstance(error.value, OSError)


def test_does_not_retry_permanent_errors(server):
    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 400, b'bad request')
    with pytest.raises(HTTPStatusError) as error:
        fetch(server, retries=3)
    assert error.value.status == 400
    assert len(server.hits) == 1


def test_retry_statuses_can_be_narrowed(server):
    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 503)
    with pytest.raises(HTTPStatusError):
        fetch(server, retries=3, retry_statuses={429})
    assert len(server.hits) == 1


def test_retries_network_timeouts_then_succeeds(server):
    calls = []

    def flaky(host, timeout):
        calls.append(timeout)
        if len(calls) == 1:
            raise TimeoutError('connect timed out')
        return server.connect(host, timeout)

    server.routes['/v1/forecast'] = lambda handler, _: reply(handler, 200, b'ok')
    assert fetch(server, retries=1, connect=flaky) == b'ok'
    assert len(calls) == 2


def test_errors_stay_inside_the_exception_families_callers_already_handle():
    assert issubclass(FetchPolicyError, ValueError)
    assert issubclass(RedirectRefused, ValueError)
    assert issubclass(ResponseTooLarge, ValueError)
    assert issubclass(HTTPStatusError, OSError)


def test_no_module_shells_out_to_curl():
    from pathlib import Path

    package = Path(__file__).resolve().parents[1] / 'foresttwin_study'
    offenders = [
        path.name
        for path in package.glob('*.py')
        if 'curl.exe' in path.read_text(encoding='utf8') or "'pwsh'" in path.read_text(encoding='utf8')
    ]
    assert offenders == []
