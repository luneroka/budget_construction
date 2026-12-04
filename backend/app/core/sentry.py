import logging

import sentry_sdk
from sentry_sdk.integrations.logging import LoggingIntegration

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
            # addresses (Sentry's own mapping of send_default_pii=False).
            'http_headers': {
                'request': {
                    'mode': 'denylist',
                    'terms': ['forwarded', '-ip', 'remote-', 'via', '-user'],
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
            # Local variables stay, as in 2.x, but filtered by name: 3.x
            # no longer scrubs them unless a denylist mode is set. Its
            # built-in list covers credentials and sessions; the terms add
            # the names 2.x also scrubbed (cookies, client addresses).
            # Values nested inside a local (a dict, a model) are not
            # filtered, in 2.x or 3.x.
            'stack_frame_variables': {
                'mode': 'denylist',
                'terms': [
                    'cookie',
                    'forwarded',
                    'real_ip',
                    'ip_address',
                    'remote_addr',
                    'symfony',
                ],
            },
            'database_query_data': False,
            'queues': False,
            'graphql': {'document': False, 'variables': False},
            'gen_ai': {'inputs': False, 'outputs': False},
            'mcp': {'inputs': False, 'outputs': False},
        },
    )
    logger.info('Sentry initialized for environment=%s', settings.app_environment)
