# Keep credentials and client identity out of Sentry events

Approved 2026-12-18.

## Goal

Error events sent to Sentry must no longer carry bearer tokens, session
cookies or client IPs, and security log lines must no longer take emails
there. Debugging keeps stack traces, the user id and the other
breadcrumbs.

## Out of scope

- Exception and log message text (for example SQL parameters in database
  errors). Follow-up to open separately.
- Events already stored in Sentry, Sentry server-side scrubbing, and
  credential rotation.
- Container logs: `security:` lines keep IP and email on the server.
- API responses, database, frontend, deployment.

## Acceptance criteria

1. A test in `backend/tests/unit/` initializes Sentry through
   `init_sentry()`, captures events without network access, and triggers
   a failing request in an app carrying a synthetic bearer token, session
   cookie and client IP (connection address and `X-Forwarded-For`).
2. No synthetic value appears anywhere in any captured event. Source
   context lines are excluded from the search, since they quote the test
   itself.
3. The scenario includes the token in a local with a neutral name, a dict
   of headers, and a `security_event(...)` call with IP and email before
   the error. The email is absent from the event too.
4. Both event paths are covered: `logger.exception` and
   `capture_exception`.
5. A `uvicorn.access`-style INFO record logged during the request does
   not put the client IP in the event.
6. The new test fails on the current `sentry.py` and passes after the
   change.
7. Events still contain the exception type, stack frames (file, function,
   line, source context), the user id when set, and breadcrumbs from
   other application loggers.
8. `security` lines are still emitted to the normal log handlers,
   unchanged.
9. `test_sentry_init.py` pins the new settings, the comments in
   `sentry.py` describe the new behaviour, and the full backend suite
   passes.

## Decisions

- Stack-frame local variables are turned off, not scrubbed in
  `before_send`: scrubbing would miss neutral names, header byte pairs
  and object reprs.
- The whole `security` logger is kept out of Sentry rather than matching
  IP patterns, which removes the email too.
- `uvicorn.access` is kept out of breadcrumbs if a test confirms it can
  reach them. This was inferred from code, not measured.

## Project rules touched

- `docs/security/security_audit_2026-08-26.md` §S-13: only the user id
  identifies a user in Sentry.
- `CLAUDE.md`, "Team workflow": public repository, so only synthetic
  values and no host, ssh detail or secret; `/preflight` and qa review
  before merge; no check reported as passing unless run.
- `docs/api/errors.md`: the 500 response stays as it is.

## Risks

- Without local values, some production bugs will be harder to diagnose.
- Keeping the `security` logger out also removes its lines from the trail
  that precedes an error, and any event it would raise at ERROR level.
  Container logs still have the lines.
- A later SDK upgrade could add another collection path. The test covers
  only the paths it exercises.
