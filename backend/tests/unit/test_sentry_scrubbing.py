"""No credential or client identity reaches a Sentry event.

init_sentry() runs for real here, with a transport that keeps the events
instead of sending them. A request carrying a bearer token, a session
cookie and a client address then fails the way an unexpected error does in
production, and no captured event may contain any of those values, nor the
reset token in its Referer, nor the email of the security line logged
before the error. Every value is synthetic: addresses come from the
documentation ranges.
"""

from collections.abc import Iterator
import json
import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from httpx import ASGITransport, AsyncClient
import pytest
import sentry_sdk
from sentry_sdk.envelope import Envelope
from sentry_sdk.integrations import logging as sentry_logging
from sentry_sdk.transport import Transport

from app.core import sentry as app_sentry
from app.core.rate_limit import limiter
from app.core.security_log import security_event
from app.routers.auth import REFRESH_COOKIE_NAME

BEARER_TOKEN = 'synthetic-bearer-5c1f0e9a7d'
SESSION_COOKIE = 'synthetic-session-8b2d4a6e3f'
RESET_TOKEN = 'synthetic-reset-3e7a1c9b2f'
CLIENT_IP = '203.0.113.47'
FORWARDED_IP = '198.51.100.23'
EMAIL = 'synthetic.user@example.com'
SYNTHETIC_VALUES = (
    BEARER_TOKEN,
    SESSION_COOKIE,
    RESET_TOKEN,
    CLIENT_IP,
    FORWARDED_IP,
    EMAIL,
)

USER_ID = '4242'
BREADCRUMB_MESSAGE = 'Loaded project for the failing request'

# Lines of source quoted around each frame: they show this file itself.
SOURCE_CONTEXT_KEYS = ('pre_context', 'context_line', 'post_context')


class CapturingTransport(Transport):
    def __init__(self, options: dict[str, Any] | None = None) -> None:
        super().__init__(options)
        self.envelopes: list[Envelope] = []

    def capture_envelope(self, envelope: Envelope) -> None:
        self.envelopes.append(envelope)

    def flush(self, timeout: float, callback: Any | None = None) -> None:
        pass

    def kill(self) -> None:
        pass

    def events(self) -> list[dict[str, Any]]:
        return [
            item.payload.json
            for envelope in self.envelopes
            for item in envelope.items
            if item.type == 'event' and item.payload.json is not None
        ]


@pytest.fixture
def transport(monkeypatch: pytest.MonkeyPatch) -> Iterator[CapturingTransport]:
    capturing = CapturingTransport()
    real_init = sentry_sdk.init

    def init_with_capturing_transport(*args: Any, **kwargs: Any) -> Any:
        return real_init(*args, transport=capturing, **kwargs)

    monkeypatch.setattr(sentry_sdk, 'init', init_with_capturing_transport)
    monkeypatch.setattr(
        app_sentry.settings, 'sentry_dsn', 'https://public@o0.ingest.invalid/1'
    )
    # The app's basicConfig emits INFO in production; without it the
    # security and access records below would never reach any handler.
    root_logger = logging.getLogger()
    root_level = root_logger.level
    root_logger.setLevel(logging.INFO)
    # The SDK keeps its ignored loggers at module level, across clients.
    ignored_loggers = set(sentry_logging._IGNORED_LOGGERS_EVENTS)
    app_sentry.init_sentry()
    try:
        yield capturing
    finally:
        sentry_sdk.get_client().close()
        sentry_sdk.get_global_scope().set_client(None)
        sentry_logging._IGNORED_LOGGERS_EVENTS.clear()
        sentry_logging._IGNORED_LOGGERS_EVENTS.update(ignored_loggers)
        root_logger.setLevel(root_level)


def build_failing_app(capture_path: str) -> FastAPI:
    app = FastAPI()
    app_logger = logging.getLogger('app.main')

    # Mirrors main._internal_server_error_response, one capture path at a
    # time: it runs both, and the SDK drops the second event for the same
    # exception, so the capture_exception path is never seen there.
    async def handle_unexpected_error(request: Request, exc: Exception) -> JSONResponse:
        if capture_path == 'logger.exception':
            app_logger.exception(
                'Unhandled exception on %s %s', request.method, request.url.path
            )
        else:
            sentry_sdk.capture_exception(exc)
        return JSONResponse(
            status_code=500, content={'detail': 'Internal server error'}
        )

    app.add_exception_handler(Exception, handle_unexpected_error)

    @app.get('/projects/failing')
    async def failing_route(request: Request) -> None:
        material = request.headers['authorization'].removeprefix('Bearer ')
        incoming = dict(request.headers)
        sentry_sdk.set_user({'id': USER_ID})
        security_event('login_failed', request=request, email=EMAIL)
        logging.getLogger('app.routers.projects').info(BREADCRUMB_MESSAGE)
        logging.getLogger('uvicorn.access').info(
            '%s - "%s %s HTTP/%s" %d',
            f'{CLIENT_IP}:50000',
            'GET',
            '/projects/failing',
            '1.1',
            200,
        )
        # slowapi's own line, keyed on the client address, on its logger.
        limiter.logger.warning(
            'ratelimit %s (%s) exceeded at endpoint: %s',
            '10 per 1 minute',
            CLIENT_IP,
            'projects.failing',
        )
        raise RuntimeError(f'failed after {len(material)} and {len(incoming)}')

    return app


def without_source_context(value: Any) -> Any:
    if isinstance(value, dict):
        return {
            key: without_source_context(item)
            for key, item in value.items()
            if key not in SOURCE_CONTEXT_KEYS
        }
    if isinstance(value, list):
        return [without_source_context(item) for item in value]
    return value


@pytest.mark.parametrize('capture_path', ['logger.exception', 'capture_exception'])
async def test_sentry_events_carry_no_credential_or_client_identity(
    transport: CapturingTransport,
    caplog: pytest.LogCaptureFixture,
    capture_path: str,
) -> None:
    app = build_failing_app(capture_path)
    async with AsyncClient(
        transport=ASGITransport(
            app=app, raise_app_exceptions=False, client=(CLIENT_IP, 50000)
        ),
        base_url='http://testserver',
    ) as http_client:
        response = await http_client.get(
            '/projects/failing',
            headers={
                'Authorization': f'Bearer {BEARER_TOKEN}',
                'Cookie': f'{REFRESH_COOKIE_NAME}={SESSION_COOKIE}',
                'X-Forwarded-For': FORWARDED_IP,
                # Same-origin calls send the full page URL.
                'Referer': f'http://testserver/auth/reset-password?token={RESET_TOKEN}',
            },
        )
    assert response.status_code == 500

    events = [event for event in transport.events() if 'exception' in event]
    assert events, 'no error event was captured'

    for event in events:
        searchable = json.dumps(without_source_context(event))
        leaked = [value for value in SYNTHETIC_VALUES if value in searchable]
        assert leaked == []

    if capture_path == 'logger.exception':
        assert any(event.get('logger') == 'app.main' for event in events)

    # What debugging still gets.
    event = events[0]
    exception = event['exception']['values'][-1]
    assert exception['type'] == 'RuntimeError'
    frames = exception['stacktrace']['frames']
    route_frame = next(
        frame for frame in frames if frame['function'] == 'failing_route'
    )
    assert route_frame['filename'].endswith('test_sentry_scrubbing.py')
    assert route_frame['lineno'] > 0
    assert 'raise RuntimeError' in route_frame['context_line']
    assert 'vars' not in route_frame
    assert event['user'] == {'id': USER_ID}
    breadcrumbs = event['breadcrumbs']['values']
    assert any(
        crumb.get('category') == 'app.routers.projects'
        and crumb.get('message') == BREADCRUMB_MESSAGE
        for crumb in breadcrumbs
    )

    # The security line still reaches the ordinary log handlers, whole.
    security_lines = [
        record.getMessage() for record in caplog.records if record.name == 'security'
    ]
    assert security_lines == [f'login_failed ip={CLIENT_IP} email={EMAIL}']
