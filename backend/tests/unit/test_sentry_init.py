"""init_sentry() against the installed sentry-sdk.

The suite runs without SENTRY_DSN, so init_sentry() is a no-op everywhere
else and an option the SDK no longer accepts would only fail at production
startup (sentry-sdk 3 rejects send_default_pii with a TypeError). This test
gives it a DSN so the real init path runs here, then pins the privacy
settings the SDK resolves.
"""

from collections.abc import Iterator

import pytest
import sentry_sdk
from sentry_sdk.integrations import logging as sentry_logging

from app.core import sentry as app_sentry


@pytest.fixture
def sentry_initialized(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    # .invalid never resolves, and nothing is captured here anyway.
    monkeypatch.setattr(
        app_sentry.settings, 'sentry_dsn', 'https://public@o0.ingest.invalid/1'
    )
    # The SDK keeps its ignored loggers at module level, across clients.
    ignored_loggers = set(sentry_logging._IGNORED_LOGGERS_EVENTS)
    app_sentry.init_sentry()
    try:
        yield
    finally:
        sentry_sdk.get_client().close()
        sentry_sdk.get_global_scope().set_client(None)
        sentry_logging._IGNORED_LOGGERS_EVENTS.clear()
        sentry_logging._IGNORED_LOGGERS_EVENTS.update(ignored_loggers)


def test_init_sentry_keeps_data_collection_minimal(sentry_initialized: None) -> None:
    client = sentry_sdk.get_client()
    assert client.is_active()

    options = client.options
    data_collection = options['data_collection']
    assert data_collection['user_info'] is False
    assert data_collection['cookies']['mode'] == 'off'
    assert data_collection['http_bodies'] == []
    assert 'referer' in data_collection['http_headers']['request']['terms']
    assert data_collection['stack_frame_variables'] is False
    assert data_collection['database_query_data'] is False
    assert options['attach_stacktrace'] is False
    assert options['traces_sample_rate'] == 0.0
    assert 'logging' in client.integrations
    assert {
        'security',
        'uvicorn.access',
        'slowapi',
    } <= sentry_logging._IGNORED_LOGGERS_EVENTS
