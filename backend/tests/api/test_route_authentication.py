"""Every route requires a logged-in user unless it is on the public list.

A route that forgets ``Depends(get_current_user)`` is open to the internet
and nothing else would notice: the cross-user matrix only covers the routes
it lists. This reads each route's dependency tree instead of calling it, so
a new route is checked the moment it is registered. A route that really
must be public (there is deliberately no signup) goes in ``PUBLIC_ROUTES``.

The walk relies on how FastAPI wraps included routers, which is internal
to FastAPI. Any registered route it does not recognise (a mount, a websocket route, a
new wrapper after an upgrade) fails the suite instead of being skipped, so
a protected route can never drop out of the check unnoticed.
"""

from collections.abc import Callable, Iterator, Sequence
from typing import Any

from fastapi.dependencies.models import Dependant
from fastapi.params import Depends
from fastapi.routing import APIRoute
from starlette.routing import Route

from app.dependencies.auth import get_current_admin_user, get_current_user
from app.main import app as fastapi_app

PUBLIC_ROUTES = {
    ('GET', '/health/live'),
    ('GET', '/health/ready'),
    ('POST', '/auth/login'),
    ('POST', '/auth/refresh'),
    ('POST', '/auth/logout'),
    ('POST', '/auth/forgot-password'),
    ('POST', '/auth/reset-password'),
    ('POST', '/contact-requests'),
}

# FastAPI's own docs pages: plain Starlette routes, public by design and not
# served in production (app/main.py turns them off, Caddy 404s them too).
DOCS_PATHS = {'/openapi.json', '/docs', '/docs/oauth2-redirect', '/redoc'}


def _dependency_calls(dependant: Dependant) -> set[Callable[..., Any]]:
    calls: set[Callable[..., Any]] = set()
    stack = [dependant]
    while stack:
        current = stack.pop()
        if current.call is not None:
            calls.add(current.call)
        stack.extend(current.dependencies)
    return calls


def _is_docs_route(route: Any) -> bool:
    # The endpoint check keeps a hand-written route on a docs path (free in
    # production, where the docs are off) from passing as FastAPI's own.
    return (
        type(route) is Route
        and route.path in DOCS_PATHS
        and route.endpoint.__module__ == 'fastapi.applications'
    )


def _walk(
    router: Any,
    unknown: list[str],
    prefix: str = '',
    inherited: Sequence[Depends] = (),
) -> Iterator[tuple[str, str, set[Callable[..., Any]]]]:
    """Yields (method, path, dependency calls) for every API route.

    Included routers are kept wrapped by FastAPI, with their prefix and
    router-level dependencies on the wrapper: both are carried down here.
    Any other kind of route is added to ``unknown``, including the ones
    FastAPI keeps apart in ``_low_priority_routes`` (``frontend()``).
    """
    for route in (*router.routes, *router._low_priority_routes):
        if isinstance(route, APIRoute):
            calls = _dependency_calls(route.dependant)
            calls |= {d.dependency for d in (*inherited, *route.dependencies)}
            for method in route.methods:
                yield method, prefix + route.path, calls
        elif hasattr(route, 'original_router'):
            included = route.original_router
            context = route.include_context
            yield from _walk(
                included,
                unknown,
                prefix + context.prefix,
                (*inherited, *context.dependencies, *included.dependencies),
            )
        elif not _is_docs_route(route):
            path = getattr(route, 'path', repr(route))
            unknown.append(f'{type(route).__name__} {prefix}{path}')


UNKNOWN_ROUTES: list[str] = []
ROUTES = list(_walk(fastapi_app.router, UNKNOWN_ROUTES))


def test_every_route_is_a_kind_the_walk_understands() -> None:
    # Teach _walk the new kind (and check its auth) rather than listing it
    # here: a route skipped by the walk is skipped by every check below.
    assert UNKNOWN_ROUTES == []


def test_only_the_listed_routes_are_public() -> None:
    public = {
        (method, path)
        for method, path, calls in ROUTES
        if get_current_user not in calls and get_current_admin_user not in calls
    }

    # Both directions: a new public route fails, and so does a walk that
    # silently stopped finding routes after a FastAPI upgrade.
    assert public == PUBLIC_ROUTES


def test_every_admin_route_requires_an_admin() -> None:
    admin_routes = [
        (method, path, get_current_admin_user in calls)
        for method, path, calls in ROUTES
        if path.startswith('/admin/')
    ]

    assert admin_routes, 'no /admin routes found: the route walk is broken'
    assert [route for route in admin_routes if not route[2]] == []
