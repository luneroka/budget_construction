import logging

import sentry_sdk
from sentry_sdk.integrations.logging import LoggingIntegration, ignore_logger_for_events

from app.core.settings import settings

logger = logging.getLogger(__name__)


def init_sentry() -> None:
    """Initialize Sentry for exception capture, if configured.

    A no-op when SENTRY_DSN is unset -- local development never sends
    events anywhere, and sentry_sdk.capture_exception() elsewhere in the
    app becomes a safe no-op too once no client is initialized.
    """
    if not settings.sentry_dsn:
        return

    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.app_environment,
        # Error capture only, no performance tracing -- keep this
        # deliberately off rather than sampling by default; enable later
        # if request tracing is ever wanted.
        traces_sample_rate=0.0,
        # sentry-sdk 2.x defaulted to False; 3.x turned it on. Keep it off
        # so a logged error message does not ship a stack trace.
        attach_stacktrace=False,
        # sentry-sdk 2.x enabled this integration by default, 3.x does not.
        # Same levels as 2.x: INFO and up as breadcrumbs, ERROR and up as
        # events (Resend failures are only logged), and no Sentry Logs.
        integrations=[
            LoggingIntegration(
                level=None,
                event_level=logging.ERROR,
                breadcrumb_level=logging.INFO,
            ),
        ],
        # We attach user context explicitly (see set_user in the auth
        # dependency) instead of relying on automatic IP/header/cookie
        # capture, to keep this opt-in and specific. sentry-sdk 3 replaced
        # send_default_pii=False with data_collection, whose defaults
        # collect more; each key below is pinned to what 2.x sent with
        # send_default_pii=False, or to less. 3.x also dropped 2.x's event
        # scrubber for log-record extras and breadcrumb data, which
        # data_collection does not cover; the app sets neither.
        data_collection={
            # No automatic user data (IP address and the like).
            'user_info': False,
            # 2.x sent no cookies at all without send_default_pii.
            'cookies': {'mode': 'off'},
            # Headers are sent, minus credentials, cookies and client
            # addresses (Sentry's own mapping of send_default_pii=False),
            # and minus Referer: it carries the full page URL on same-origin
            # calls, including the reset page's ?token=.
            'http_headers': {
                'request': {
                    'mode': 'denylist',
                    'terms': ['forwarded', '-ip', 'remote-', 'via', '-user', 'referer'],
                },
            },
            'url_query_params': {
                'mode': 'denylist',
                'terms': ['forwarded', '-ip', 'remote-', 'via', '-user'],
            },
            # 2.x scrubbed password/token keys out of request bodies; 3.x
            # has no scrubber and would send bodies as they are (a login
            # or password change that fails with a 500, the body of the
            # outgoing Resend call). No bodies at all.
            'http_bodies': [],
            # No local variables in stack frames. A name filter cannot
            # catch a token held in a local with a neutral name, the
            # header pairs inside the request and ASGI scope objects, or a
            # dict of headers. Frames keep file, function, line and source
            # context.
            'stack_frame_variables': False,
            'database_query_data': False,
            'queues': False,
            'graphql': {'document': False, 'variables': False},
            'gen_ai': {'inputs': False, 'outputs': False},
            'mcp': {'inputs': False, 'outputs': False},
        },
    )
    # Kept out of breadcrumbs and events, still written to the container
    # logs: `security` lines carry the client IP and, on failed logins,
    # the email; uvicorn access lines carry the client IP and land in the
    # trail of any event captured after the response started (an email
    # sent from a background task); slowapi names the client IP, its rate
    # limit key, when a limit is exceeded.
    ignore_logger_for_events('security')
    ignore_logger_for_events('uvicorn.access')
    ignore_logger_for_events('slowapi')
    logger.info('Sentry initialized for environment=%s', settings.app_environment)
