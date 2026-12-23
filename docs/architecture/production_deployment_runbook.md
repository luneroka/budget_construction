# Production Deployment Runbook

## Target Architecture

- Provider: Hetzner Cloud
- VPS: CX23 (2 vCPU, 4 GB RAM, 40 GB SSD, Intel/AMD)
- **Actual:** CX23 since 2026-10-01. The server was provisioned on
  2026-07-13 as a CPX12 (2 vCPU, 2 GB RAM) because the Cost-Optimized (CX)
  tier was unavailable at signup time, then rescaled to the CX23 with "CPU
  and RAM only", so the original disk was kept. See "VPS Information" below
  and the 2026-10-01 row of the Deployment History.
- OS: Ubuntu 24.04 LTS
- Reverse proxy: Caddy
- Containers: Docker Compose
- Backend: FastAPI
- Database: PostgreSQL (Docker)
- Storage: Cloudflare R2
- HTTPS: Let's Encrypt (via Caddy)

## Responsibilities

| Phase   | Owner | Description                                                         |
| ------- | ----- | ------------------------------------------------------------------- |
| Chunk 0 | Codex | Review deployment architecture only. No code changes.               |
| Chunk 1 | Codex | Prepare the repository for production deployment.                   |
| Chunk 2 | You   | Provision the Hetzner VPS (account, CX23, Ubuntu, SSH).             |
| Chunk 3 | You   | Secure and prepare the server (updates, firewall, Docker, Compose). |
| Chunk 4 | Both  | Deploy the application and validate containers.                     |
| Chunk 5 | Both  | Configure the domain, DNS and HTTPS.                                |
| Chunk 6 | You   | Execute the production smoke test and validate the application.     |

## Sequence

1.  Chunk 0 (Codex): deployment architecture review.
2.  Chunk 1 (Codex): production repository preparation.
3.  Provision the VPS.
4.  Secure the server.
5.  Deploy the application.
6.  Configure the domain and HTTPS.
7.  Validate production.

## Delivery Status

- [x] Chunk 0 — deployment architecture review completed on 2026-07-10.
- [x] Chunk 1 — production repository preparation completed on 2026-07-10.
- [x] Chunk 2 — VPS provisioning completed on 2026-07-13.
- [x] Chunk 3 — server hardening and Docker setup completed on 2026-07-13.
- [x] Chunk 4 — first deployment and container validation completed on 2026-07-13.
- [x] Chunk 5 — domain, DNS, and HTTPS configuration completed on 2026-07-13.
- [x] Chunk 6 — production smoke test completed on 2026-07-13.

# CODEX Prompt -- Chunk 0

Review the repository from a production deployment perspective.

Do NOT modify any files.

Audit: - Dockerfiles - docker-compose - environment variables - backend
configuration - frontend configuration - networking - persistent
volumes - PostgreSQL - Cloudflare R2 - SMTP - health checks - reverse
proxy strategy

Output: 1. Current architecture. 2. Production gaps. 3. Recommended
architecture. 4. Files that will need modification during Chunk 1. 5.
Deployment checklist.

## Chunk 0 Audit (2026-07-10)

Scope: repository review only. No application or deployment files were changed
for this audit; this runbook section is the requested audit output.

### 1. Current architecture

The repository contains a development-only Compose stack:

- `frontend` builds `frontend/Dockerfile`, bind-mounts the source tree, and
  runs the Vite development server on host port `5173`.
- `backend` builds `backend/Dockerfile`, bind-mounts the source tree, and runs
  `fastapi dev` on host port `8000`. It reads `.env` and has its development
  `APP_URL` forcibly set to `http://localhost:5173`.
- `db` uses `postgres:15`, persists data to the named `db_data` volume, and is
  exposed on host port `5434`. `db-test` is also part of the default stack and
  is exposed on `5435` with fixed test credentials.
- The backend uses async SQLAlchemy/asyncpg and validates connectivity at
  application startup with a simple query. Alembic migrations exist but are
  not invoked by Compose or the container startup command.
- The frontend's API URL is a build-time Vite variable,
  `VITE_API_BASE_URL`, defaulting to `http://127.0.0.1:8000`. The existing
  `.env.example` instead documents `VITE_API_URL`, which is not consumed.
- CORS is configured for local Vite origins only. No Caddy configuration,
  proxy routing, TLS configuration, or production networking policy exists.
- Documents are stored remotely in Cloudflare R2 through boto3 using an
  account endpoint, access key, secret, and bucket. Downloads use five-minute
  presigned URLs. PostgreSQL stores document metadata; no document files are
  stored in the VPS volume.
- Email is sent through Resend's HTTPS API (not SMTP), using `RESEND_API_KEY`
  and `RESEND_FROM`; issue reports optionally use `SUPPORT_EMAIL`. Password
  reset URLs derive from `APP_URL`.
- JWT signing settings are required at backend import time, but their settings
  model defaults are optional. The checked-in example supplies them.

### 2. Production gaps

| Area                | Finding and consequence                                                                                                                                                                                                                                                     |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Images              | Both Dockerfiles run development servers; the backend uses `fastapi dev`, and the frontend neither builds static assets nor serves them from a production web server. The backend also has no `.dockerignore`.                                                              |
| Compose/networking  | The current file bind-mounts source code, exposes frontend, API, production DB, and test DB ports, and starts a test database in normal deployments. It has no isolated production network or restart policy.                                                               |
| Reverse proxy/TLS   | No Caddyfile or certificate-state volumes exist. Direct port exposure would bypass the intended HTTPS entry point.                                                                                                                                                          |
| Database            | PostgreSQL has persistence, but no health check, migration job, resource/log rotation policy, backup/restore procedure, or tested restore. `depends_on` only means the DB container started, not that it is ready.                                                          |
| Health/operations   | There is no unauthenticated liveness/readiness endpoint and no container health checks. `/openapi.json` being available is not a database readiness check.                                                                                                                  |
| Configuration       | Production CORS origins are not configurable in the example, `VITE_API_URL` is a stale variable name, and `APP_URL` can be incorrectly overridden by Compose. Required secrets and production-safe defaults are not documented as such.                                     |
| R2                  | The basic client implementation is appropriate, but the deployment has no documented least-privilege R2 credentials, bucket policy/CORS decision, lifecycle policy, or upload/download smoke test. R2 configuration is only checked when a document operation is attempted. |
| Email               | Resend is configured in code, but domain verification, sender identity, support inbox, and production reset-link verification are not in the runbook. The requested SMTP audit therefore finds SMTP is not used.                                                            |
| Resilience/security | There is no documented secret-management process, database backup target/retention, image-update procedure, firewall policy, or log/monitoring plan. A 4 GB VPS also needs conservative service limits and log rotation.                                                    |

### 3. Recommended architecture

Use a separate `docker-compose.prod.yml` that does not reuse development
bind mounts, dev commands, or host port mappings.

```text
Internet (80/443 only)
        |
      Caddy ── serves built React SPA
        |\
        | \─ /api/* (strip /api) ──> FastAPI :8000 (internal only)
        |
        └── automatic Let's Encrypt certificates

FastAPI ──> PostgreSQL :5432 (internal only; named persistent volume)
        ├──> Cloudflare R2 (HTTPS)
        └──> Resend API (HTTPS)
```

- Build the frontend once and let Caddy serve the static SPA with a fallback to
  `index.html`. Configure `VITE_API_BASE_URL=/api` at build time. Caddy should
  use `handle_path /api/*` so the backend keeps its existing root-level route
  paths. Do not expose the backend or database to the host.
- Run FastAPI with a production ASGI command (not reload/dev mode), as a
  non-root user, with one or two workers appropriate to the CX23. Add a
  lightweight liveness endpoint and a readiness endpoint that checks the DB.
- Give PostgreSQL a `pg_isready` health check. Run Alembic as an explicit,
  one-shot `migrate` service/job before enabling the API, and make the API
  depend on a healthy DB. Never run seed scripts in production startup.
- Use same-origin browser traffic through Caddy. Set CORS explicitly to the
  production HTTPS origin (and only any intentional additional origins); it
  should not retain localhost defaults in production.
- Persist Caddy's `/data` and `/config` plus PostgreSQL data. Back up the
  PostgreSQL database off-host daily (encrypted, retained, and restore-tested);
  Docker volumes alone are not backups. R2 documents remain external and need
  their own lifecycle/retention decision.
- Store real production values only in an ignored server-side `.env.production`
  (or an equivalent secret manager), chmod it to `600`, and commit only a
  redacted `.env.production.example`. Generate a high-entropy JWT secret;
  set a HTTPS `APP_URL`; use scoped R2 credentials; and use a verified Resend
  sender/domain.

### 4. Files that need modification in Chunk 1

| File                            | Required Chunk 1 change                                                                                                                                                                       |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docker-compose.prod.yml` (new) | Production services for Caddy, frontend/static assets, backend, migration job, and PostgreSQL; internal networking, named volumes, health checks, restart policies, and no host DB/API ports. |
| `backend/Dockerfile`            | Production image/command, dependency-only runtime, non-root user, and no dev server.                                                                                                          |
| `backend/.dockerignore` (new)   | Exclude `.env*`, virtual environments, caches, tests, and local artifacts from the build context.                                                                                             |
| `frontend/Dockerfile`           | Multi-stage production build that accepts `VITE_API_BASE_URL` and produces static assets for Caddy.                                                                                           |
| `Caddyfile` (new)               | HTTPS site, SPA fallback, `/api` reverse proxy with prefix stripping, and safe proxy headers.                                                                                                 |
| `.env.production.example` (new) | Correct variable names and all required production configuration, with placeholders only. Include `VITE_API_BASE_URL=/api`, production CORS origin, R2, Resend, and database settings.        |
| `.env.example`                  | Correct the stale `VITE_API_URL` name, or clearly limit this file to local development and point production users to the new example.                                                         |
| `backend/app/core/settings.py`  | Make production CORS configuration explicit and fail clearly for required production settings rather than relying on localhost defaults.                                                      |
| `backend/app/main.py`           | Add liveness/readiness endpoints and production metadata/configuration needed by the Compose health check.                                                                                    |
| `README.md`                     | It is currently empty; add the deployment, backup/restore, upgrade, rollback, and validation instructions required by Chunk 1.                                                                |
| `.gitignore`                    | Ensure server production env files and any backup artifacts cannot be committed (the existing `.env` rule does not cover a root `.env.production` by name).                                   |

No changes to business routers, domain services, migration history, or R2
storage semantics are required for Chunk 1.

### 5. Deployment checklist

- [ ] Provision Ubuntu 24.04 CX23; configure SSH keys, a non-root sudo user,
      unattended security updates, and a firewall allowing only SSH, HTTP, and
      HTTPS. Install Docker Engine and the Compose plugin.
- [ ] Configure Docker log rotation and automatic image cleanup to prevent disk exhaustion over time.
- [ ] Register the production domain and create DNS A/AAAA records for the
      VPS. Confirm ports 80 and 443 are reachable before starting Caddy.
- [ ] Complete Chunk 1 and review the generated production Compose
      configuration with `docker compose --env-file .env.production -f
docker-compose.prod.yml config`.
- [ ] Create the production secret file outside version control with a strong
      `SECRET_KEY`, correct database password/URL, HTTPS `APP_URL`, exact CORS
      origin, and R2/Resend credentials. Restrict its file permissions.
- [ ] Create the R2 bucket and least-privilege API token; verify upload,
      presigned download, deletion, and the intended bucket lifecycle/retention.
- [ ] Verify the Resend domain/sender and support recipient; test password
      reset and an issue-report email from the public HTTPS site.
- [ ] Start PostgreSQL, wait for its health check, run Alembic migration once,
      then start the API, frontend, and Caddy. Confirm no backend or DB port is
      reachable from the public internet.
- [ ] Verify `/api/health/live` and `/api/health/ready`, login, authenticated
      API calls, SPA refresh/deep links, document upload/download, email flows,
      and automatic HTTPS renewal.
- [ ] Schedule encrypted off-host PostgreSQL backups with retention; perform
      and document a restore test before accepting production traffic.
- [ ] Record the deployed image revision, retain the prior image/revision for
      rollback, and monitor container health, disk space, DB volume growth, Caddy
      certificate renewal, and external-service failures.

# CODEX Prompt -- Chunk 1

Prepare the repository for production deployment.

Edit only the repository.

Implement: - docker-compose.prod.yml - production-ready Dockerfiles
where needed - Caddyfile - .env.production.example - health checks -
production configuration - README deployment section

Do NOT deploy anything. Do NOT modify business logic.

At the end output: 1. Files changed. 2. Production architecture. 3.
Remaining manual VPS steps.

**Note:** The repository `README.md` is currently empty. Chunk 1 must create a complete README including instructions for local development, production deployment, architecture overview, environment variables, backup/restore, upgrade procedure, and rollback procedure.

## VPS Information

Provider, plan, IP addresses, OS and software versions, and the two provisioning
notes that used to be recorded here were moved to the gitignored
`docs/untracked/vps_information.md` on 2026-09-14, before the repository was made
public again. The public-facing facts: an Ubuntu 24.04 VPS in Germany running
Docker Compose, serving `batibudget.com`.

## Chunk 3 Result (2026-07-13)

Server hardening and Docker setup completed manually via SSH, in this order:

1. `apt update && apt upgrade -y`, followed by a reboot to load kernel
   `6.8.0-134-generic`.
2. Created non-root sudo user `deploy` (`adduser deploy`,
   `usermod -aG sudo deploy`).
3. Copied the SSH key/`authorized_keys` from `root` to `deploy` via
   `rsync --archive --chown=deploy:deploy ~/.ssh /home/deploy`; verified
   key-based login and `sudo` access as `deploy` before proceeding.
4. Hardened `/etc/ssh/sshd_config`: `PermitRootLogin no` and
   `PasswordAuthentication no`, then `systemctl restart ssh`. Verified
   `deploy` key login still works and direct `root` SSH login is refused.
5. Configured UFW: allowed OpenSSH, `80/tcp`, and `443/tcp` (IPv4 and
   IPv6), then `ufw enable`. No other inbound ports are reachable.
6. **Deviation from target architecture:** added a 2 GB swap file
   (`/swapfile`, persisted in `/etc/fstab`) as a safety margin against
   out-of-memory conditions, since the provisioned CPX12 has 2 GB RAM
   versus the 4 GB assumed for the CX23 in the Target Architecture
   section. Confirmed active via `free -h`. The swap file was kept when
   the server was rescaled to the CX23 (4 GB RAM) on 2026-10-01.
7. Installed and enabled `unattended-upgrades` for automatic security
   patching.
8. Installed Docker Engine and the Compose plugin via Docker's official
   install script; added `deploy` to the `docker` group; verified with
   `docker run hello-world` (no `sudo` required).
9. Configured Docker log rotation in `/etc/docker/daemon.json`
   (`json-file` driver, `max-size: 10m`, `max-file: 3`) to prevent
   unbounded log growth on the 40 GB disk; restarted Docker and
   re-verified with `docker run hello-world`.

No application containers were deployed in this chunk. The server is
hardened, firewalled, swap-enabled, and Docker-ready for Chunk 4.

## Chunk 4 Result (2026-07-13)

Application deployed and validated on the VPS via SSH, in this order:

1. Cloned the repository to `~/budget_construction` on the VPS as `deploy`
   (public repo, plain `git clone` over HTTPS). **Superseded 2026-08-26:**
   the repository was made private and the VPS switched to pulling over SSH
   with a read-only deploy key — see "GitHub access from the VPS" below.
   The repository was made public again on 2026-09-14; the VPS keeps the
   same SSH deploy-key setup, which works regardless of visibility.
2. Created `.env.production` from `.env.production.example` with real secrets
   (domain `batibudget.com`, generated `POSTGRES_PASSWORD`/`SECRET_KEY`, R2
   and Resend credentials), `chmod 600`. **Incident:** early secret values
   were inadvertently pasted into this chat session via a screenshot; every
   exposed secret (Postgres password, JWT secret, R2 API token, Resend API
   key) was rotated before deployment continued. Lesson for future chunks:
   never screenshot or paste `.env.production` contents anywhere outside the
   server — verify with `grep`/line counts only.
3. Validated `docker compose --env-file .env.production -f
   docker-compose.prod.yml config --quiet` — passed silently.
4. Built the `migrate`, `backend`, and `frontend` images.
5. Started services in dependency order — `db` → `migrate` → `backend` →
   `frontend` → `caddy` — verifying health or exit status at each step
   individually rather than a single `up -d`, since this was the first
   production start.
6. Verified full-stack health: `docker compose ps -a` shows `db`/`backend`/
   `caddy` healthy and `migrate`/`frontend` exited `(0)`; `curl -I
   https://batibudget.com` returns `200`; `/api/health/live` and
   `/api/health/ready` both return `{"status":"ok"}`; the SPA loads correctly
   in a browser with a valid certificate; `backend`'s port `8000` is
   confirmed unreachable from the public internet.
7. Captured a RAM baseline under live load: `free -h` showed ~830 MB used,
   ~1.1 GB available out of 1.9 GB total, with swap barely touched (63 MB of
   2 GB — no sustained memory pressure). `docker stats --no-stream` showed
   `backend` ~322 MB, `db` ~36 MB, `caddy` ~18 MB. No change was needed to
   the 2-worker FastAPI configuration decided in the Step 1 pre-flight
   review; the 2 GB RAM budget (vs. the 4 GB originally targeted) held up
   fine under this load. (Baseline taken on the CPX12; the server has had
   4 GB since the 2026-10-01 rescale to the CX23.)

### Deviations and fixes made to the repository during this chunk

The following issues were only discoverable by actually building and running
the production image — they didn't surface in Chunk 1's build-only
validation. All were fixed via commits directly to `main`:

1. **`ENV UV_NO_CACHE=1`** (commit `a283a37`) — `uv run --no-sync` still
   attempted to create a cache directory at `/app/.cache/uv`, which the
   non-root `app` user couldn't write to.
2. **`RUN chown -R app:app /app`** (commit `a84e15e`) — `/app/.venv` was
   created by `uv sync` while still running as `root` (before the `app` user
   existed), so it stayed root-owned even after the later `COPY --chown`
   step, which only covers files copied from the build context, not
   directories created by earlier `RUN` steps.
3. **`ENV UV_PYTHON_INSTALL_DIR=/app/.uv-python`** (commit `1abe845`) — this
   base image ships no system Python; `uv sync` auto-downloads one to satisfy
   `requires-python`, and it defaulted to installing under root's home
   directory (`/root`, permission `700`), unreachable for `app` even after
   the chown fix above.
4. **`ln -s /app/.venv/bin/python3 /usr/local/bin/python`** (commit
   `51aa81b`) — the container healthcheck runs `python -c "..."` directly
   (not via `uv run`), and with no system Python on `PATH`, the healthcheck
   failed even though the FastAPI app itself started and ran correctly.
5. **Analytics SQL packaging** (commit `ad7df40`) — 5 migrations load SQL
   files from a path computed as 3 directories above the migration file,
   which resolves to the repo root in local dev but only to `/` inside the
   container, since the backend image's build context is scoped to
   `./backend` and never includes the repo-root `analytics/` directory.
   **Deviation:** rather than changing the build context to the repo root
   (which would require relocating `.dockerignore` and would bloat the build
   context on this resource-constrained VPS), the SQL files were duplicated
   into `backend/analytics/sql/` and the path depth adjusted accordingly.
   **Known tradeoff, flagged for follow-up:** `analytics/sql/` now exists in
   two places (repo root and `backend/`); a future cleanup should either
   symlink them or move to a repo-root build context to avoid the two
   copies drifting apart.

### Note on Chunk 5 overlap

DNS for `batibudget.com` (A/AAAA records pointed at the VPS) was configured
during this chunk, ahead of its nominal Chunk 5 slot, because
`.env.production` needed a real `DOMAIN` value and Caddy's automatic HTTPS
needed DNS live before `caddy` could start. Caddy obtained its Let's Encrypt
certificate successfully on the first attempt, no workaround needed. See the
Chunk 5 Result section below for how the related `batibudget.fr`/`www`
domains were subsequently handled. `www.batibudget.com` itself still shows
OVH's default placeholder page and was left unresolved — a future chunk
should decide whether it should also serve the app or redirect to the apex
domain.

## Chunk 5 Result (2026-07-13)

Domain, DNS, and HTTPS configuration completed, partly ahead of schedule
during Chunk 4 (see note above) and finished afterward:

1. `batibudget.com` — apex A/AAAA records point at the VPS; Caddy obtained
   and serves a Let's Encrypt certificate automatically (see Chunk 4 Result).
2. `batibudget.fr` and `www.batibudget.fr` — set up to redirect to
   `https://batibudget.com`, with one detour worth recording:
   - First attempt used OVH's built-in domain "Web Redirection" product
     (visible, permanent/301). This worked correctly over plain HTTP, but
     **OVH's redirect service has no TLS listener on port 443 at all** —
     `https://batibudget.fr` failed to connect outright rather than
     redirecting. Since most browsers try HTTPS first by default, this
     redirect would have silently failed for most visitors.
   - **Fix:** removed the OVH redirection entries, pointed
     `batibudget.fr`/`www.batibudget.fr`'s A/AAAA records directly at the
     VPS instead (via OVH's "redirect to an IP" DNS wizard, which sidesteps
     a "target already configured" conflict that blocked adding the A
     record through the plain DNS zone editor directly), and added a second
     Caddy site block (commit `d3f33aa`) that gets its own Let's Encrypt
     certificate for both hostnames and issues the redirect itself:
     `redir https://batibudget.com{uri} permanent`.
   - **Deployment gotcha:** after pushing the new `Caddyfile` and `git
     pull`-ing on the VPS, `caddy reload` reported `"config is unchanged"`
     and `cat`-ing the file inside the running container showed the *old*
     content. Cause: Docker's single-file bind mount
     (`./Caddyfile:/etc/caddy/Caddyfile:ro`) locks onto a specific inode at
     container-creation time; `git pull` replaces files via write-temp-then-
     rename rather than editing in place, which swaps in a new inode at that
     path and orphans the one Docker had mounted. A plain `restart` doesn't
     fix this since Compose only recreates containers when it detects a
     config change. **Fix:** `docker compose up -d --force-recreate caddy`
     to force a fresh bind mount. Worth remembering for any future
     `Caddyfile`-only change: `--force-recreate` is required, not just
     `restart` or `caddy reload`.
   - Verified end-to-end after the fix: `https://batibudget.fr` and
     `https://www.batibudget.fr` both return `301` to
     `https://batibudget.com/`, then `200`, with valid Caddy-issued certs.

## Chunk 6 Result (2026-07-13)

Production smoke test performed manually against the live site by the
project owner. Verified:

- Core app flow: registration via `POST /api/auth/register` (no signup form
  exists in the frontend yet — this was called directly), login, promotion
  to admin via direct SQL, authenticated API calls, project creation from
  the "Maison Plain-Pied" template (see the template seed script added
  earlier this session, commit `deeead3`), SPA navigation.
- Document upload and download, exercising the Cloudflare R2 integration.
- Email flows (password reset and/or issue report), exercising the Resend
  integration.
- `/api/health/live` and `/api/health/ready` were already verified during
  Chunk 4's container validation.
- Automatic HTTPS renewal was not directly testable (certificates were just
  issued), but Caddy's logs confirm the renewal-scheduling mechanism is
  active — it computed renewal windows for every certificate immediately
  after issuance.

**Not yet covered, flagged as open work:** encrypted off-host PostgreSQL
backups with a tested restore procedure. The `Rollback` and
`Disaster Recovery` sections below are still placeholders. The original
Chunk 0 deployment checklist treats backups as required "before accepting
production traffic," so this should be prioritized next despite the
application itself now being validated end-to-end.

## GitHub access from the VPS (deploy key, 2026-08-26)

The repository was made private during the 2026-08-26 security pass
(`docs/security/security_audit_2026-08-26.md`, S-12). An anonymous HTTPS
`git pull` then starts prompting for a GitHub username, so the VPS was
switched to SSH with a **read-only deploy key**: a key pair that lives only
on the server, is registered on the repository (not on a personal account),
cannot push, and can be revoked from the repo's settings page at any time.

**Update 2026-09-14:** the repository is public again (the infrastructure
details that motivated S-12 now live in the gitignored `docs/untracked/`).
Nothing below changes: deploy keys work on public repositories too, so the
VPS keeps pulling over SSH exactly as configured here.

Done once, as `deploy` (the same user that runs `git pull`; the folder does
not matter for the first two blocks because `~/.ssh` is per-user):

```sh
# 1. Key pair on the VPS. Copy ONLY the .pub line (starts with "ssh-ed25519",
#    ends with the comment) into GitHub -> repo Settings -> Deploy keys ->
#    Add deploy key, title "batibudget-vps", "Allow write access" UNCHECKED.
ssh-keygen -t ed25519 -C "batibudget-vps-deploy" -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub

# 2. Make SSH use that key for github.com.
cat >> ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config

# 3. First connection asks to trust GitHub's host key. Compare the
#    fingerprint with https://api.github.com/meta (ssh_key_fingerprints ->
#    SHA256_ED25519 = +DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU at the time
#    of writing), then answer "yes". The success message ends with
#    "GitHub does not provide shell access" -- that is normal.
ssh -T git@github.com

# 4. Point the existing clone at the SSH remote.
cd ~/budget_construction
git remote set-url origin git@github.com:luneroka/budget_construction.git
git pull
```

Rotation/revocation: delete the key on GitHub (repo Settings -> Deploy keys)
and repeat step 1 with a new pair. If the server is ever rebuilt, this
section is part of the one-time setup, before the first `git clone`
(`git clone git@github.com:luneroka/budget_construction.git`).

## Deployment Commands

Standard deploy of a new revision, run as `deploy` in `~/budget_construction`
on the VPS. This procedure was used and verified for the refresh-token
release on 2026-07-13.

```sh
cd ~/budget_construction

# 1. Record the current revision as a rollback target.
git rev-parse HEAD | tee ~/last-deploy-revision.txt
git pull origin main

# 2. Back up the database first. Always do this before a deploy that runs a
#    migration. This is the same encrypted, R2-mirrored backup the daily
#    timer makes (backups/db-<timestamp>.sql.gz.enc); it is pruned
#    automatically after 7 days locally and 30 days in R2. Do NOT write a
#    plain `pg_dump | gzip` file into backups/ -- it is unencrypted and
#    nothing ever cleans it up.
./scripts/backup_db.sh
ls -lh backups/   # the newest db-*.sql.gz.enc is the rollback point

# 3. Build and start. Compose's dependency order handles it safely:
#    db (stays up, data preserved) -> migrate (alembic upgrade head)
#    -> backend (only after migrate succeeds) -> frontend (re-copies the
#    SPA bundle) -> caddy. --pull always also refreshes the postgres and
#    caddy base images.
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build --pull always

# 4. Verify.
docker compose --env-file .env.production -f docker-compose.prod.yml ps -a
docker compose --env-file .env.production -f docker-compose.prod.yml logs migrate | tail -5
curl -fsS https://batibudget.com/api/health/live && echo
curl -fsS https://batibudget.com/api/health/ready && echo

# 5. Reclaim disk. Every --build adds to the build cache and leaves the
#    replaced images dangling: by 2026-10-01 the cache held 19.6 GB of the
#    38 GB disk. Keep only the 3 GB of cache used most recently (about the
#    last two builds, so the next deploy and a rollback still build
#    quickly) and remove the dangling images. Nothing a running container
#    uses is touched.
docker builder prune -f --max-used-space 3GB
docker image prune -f
df -h /
```

Expect `migrate` and `frontend` to show `Exited (0)` (one-shot services);
`db`, `backend`, and `caddy` should be `Up ... (healthy)`. Then do a browser
smoke test: log in, reload a few times (confirms the refresh-token session
survives), and log out. After step 5, `df -h /` should stay around a
quarter used (24%, 8.5 GB, after the first cleanup on 2026-10-01). If it
creeps up, `docker system df` shows what grew.

### Caddyfile-only change

The Caddyfile is bind-mounted read-only into the `caddy` container, so a
change to it needs no image rebuild and no backup: pull, validate the new
file with the running container's own binary, and restart only Caddy (about
two seconds of downtime). Used for the CSP enforcement and the cache/CORP
headers on 2026-09-15.

```sh
cd ~/budget_construction
git pull origin main
docker compose --env-file .env.production -f docker-compose.prod.yml exec caddy caddy validate --config /etc/caddy/Caddyfile
# Only if the line above ends with "Valid configuration":
docker compose --env-file .env.production -f docker-compose.prod.yml restart caddy
curl -sI https://batibudget.com/ | grep -iE "content-security|cross-origin|cache-control"
```

A bad file is harmless until the restart: the running Caddy keeps its loaded
config, so a failed validation just means "fix and pull again".

### One-time: PostgreSQL 15 → 18

A major version changes the on-disk format, so this is a dump and restore, not
a tag bump. The 18 image also moved its data path: `PGDATA` is now
`/var/lib/postgresql/18/docker` and the volume is declared at
`/var/lib/postgresql`, which is why 18 runs on a **new** volume,
`postgres18_data`. The PostgreSQL 15 volume, `postgres_data`, is left exactly as
it was and is no longer declared in the compose file, so `down -v` cannot remove
it: it is the rollback target.

A plain deploy of the 18 revision is safe to attempt by mistake: `db` would
start empty, and `migrate` refuses to build a schema over a database that has
never been migrated (`ALEMBIC_REFUSE_EMPTY_DATABASE`, see
`backend/alembic/env.py`), so the backend never starts and nothing is served.

```sh
cd ~/budget_construction
C="docker compose --env-file .env.production -f docker-compose.prod.yml"

# 1. Rollback point. Stop the API first so nothing writes after the backup.
git rev-parse HEAD | tee ~/last-deploy-revision.txt
$C stop backend

# 2. Final PostgreSQL 15 backup: this exact file is what gets restored.
./scripts/backup_db.sh           # note backups/db-<timestamp>.sql.gz.enc

# 3. Switch to the 18 revision and start only the new, empty db.
git pull origin main
$C up -d db

# 4. Restore. The backup carries no roles or privileges, so only if the API
#    connects as the least-privilege role (DATABASE_URL user != POSTGRES_USER)
#    recreate it; the superuser itself is created by the image on first start.
scripts/restore_db.sh backups/db-<timestamp>.sql.gz.enc --yes
# APP_DB_PASSWORD='<password in DATABASE_URL, URL-decoded>' scripts/create_db_app_role.sh

# 5. Check row counts against step 2, then bring everything up as usual.
$C up -d --build --pull always
```

**Done 2026-09-19**, 2571eef → f28850b. The API was down for about 94 seconds
(images were pre-built with `$C build` while the site was still up, so the
window covered only the backup, restore and restart). A row-count and object
snapshot taken after stopping the API matched exactly on 18: 15 tables, 516
rows, 6 analytics views, 14 sequences, 62 indexes, same alembic head, and every
sequence at or past its column's max. The API connects as the superuser, so
step 4's role script was not needed. Rehearsed on dev first, where it also
surfaced the broken `create_db_app_role.sh` (fixed in 39e96e1).

Rollback: `git checkout "$(cat ~/last-deploy-revision.txt)"` then
`$C up -d --build`. That brings PostgreSQL 15 back on the untouched
`postgres_data`, and nothing is lost because the API was stopped before the
backup. Once 18 has run cleanly for a while, `docker volume rm
budget_construction_postgres_data` reclaims the space.

## Rollback

Code-only rollback (the common case — a bad application revision, database
schema intact):

```sh
cd ~/budget_construction
git checkout "$(cat ~/last-deploy-revision.txt)"
docker compose --env-file .env.production -f docker-compose.prod.yml up -d --build
```

Migrations in this project are additive (e.g. the `refresh_tokens` table is
unused by older code), so a code rollback generally needs **no** database
downgrade — the newer schema is harmless to the older code. Only restore a
backup if the database itself is actually damaged (see Disaster Recovery).
Do not run `alembic downgrade` in production unless the specific migration
has a reviewed downgrade and a tested restore plan.

To restore the pre-deploy backup (the `db-*.sql.gz.enc` file written by
step 2) onto an empty database, use the restore script — it handles the
decryption and expects the same `BACKUP_ENCRYPTION_PASSPHRASE` the backup used:

```sh
scripts/restore_db.sh backups/db-YYYYMMDDTHHMMSSZ.sql.gz.enc --yes
```

See "Disaster Recovery" below for the full procedure (including restoring
from R2 with `--from-r2`) and the restore validation that was run.

**Note:** the code-only rollback path is documented and low-risk but has
not been exercised against production. Until 2026-08-27 this step recorded
a plain `pg_dump | gzip` dump under `backups/pre-deploy-*.sql.gz`; those
files were unencrypted and outside the retention rule and have been
deleted — do not recreate them.

## Disaster Recovery

Automated encrypted PostgreSQL backups were implemented on 2026-07-13
(`scripts/backup_db.sh` / `scripts/restore_db.sh`). The backup/restore cycle
was tested end-to-end against a full database copy (see "Restore validation"
below).

### What is and isn't protected

- **PostgreSQL** — covered by the daily encrypted backup below (on-host copy
  plus an off-host copy in Cloudflare R2).
- **Cloudflare R2 documents** — covered by a separate daily one-way mirror
  (`scripts/backup_documents.sh`, see "Documents mirror" below), in addition
  to the PostgreSQL metadata that references them (backed up as part of the
  database above).
- **Secrets** — `.env.production` is **not** in any backup (by design). It
  must be recreated from the values in your password manager during a
  rebuild. The `BACKUP_ENCRYPTION_PASSPHRASE` in particular must be stored
  off the VPS, or every backup is unrecoverable.

### Objectives

- **RPO (max data loss):** ~24 h — backups run daily. Lower it by making the
  timer more frequent (e.g. `OnCalendar=*-*-* *:00:00` for hourly).
- **RTO (time to restore):** minutes — the database is small; a restore is a
  single decrypt-and-load pipeline.

### How the backup works

`scripts/backup_db.sh` streams `pg_dump | gzip | openssl AES-256` to a
timestamped `db-<UTC>.sql.gz.enc` under `./backups`, then uploads it to the
`BACKUP_R2_BUCKET` via `rclone` and prunes copies older than the retention
windows (local `BACKUP_LOCAL_RETENTION_DAYS`, default 7; remote
`BACKUP_REMOTE_RETENTION_DAYS`, default 30). Plaintext never touches disk. A
`pg_dump` failure aborts the whole pipeline (via `pipefail`) so a truncated
file is never promoted to a real backup, and the script exits non-zero on any
error so the systemd job is marked failed. All backup config lives in
`.env.production` (see `.env.production.example`).

**Failure alerting (2026-07-13).** Any failure -- a bad DB connection, a
missing dependency, an R2 upload error -- sends an email via Resend (reusing
the app's own `RESEND_API_KEY`/`RESEND_FROM`, no separate config) to
`BACKUP_ALERT_EMAIL` (defaults to `SUPPORT_EMAIL`), via `set -Eeuo pipefail`
plus an `ERR` trap so it fires for both explicit checks (`die()`) and
unexpected pipeline failures. The alert itself is fully best-effort: if
Resend is unreachable or misconfigured, the script logs a warning and still
exits non-zero rather than masking the original failure or crashing on the
alert path itself. Verified locally: a clean run sends no email; a real
failure (missing `rclone`) sent and Resend accepted a real alert email; a
simulated failure with an intentionally invalid Resend key logged a warning
and still exited non-zero, with no partial backup file left behind. No
success/heartbeat email is sent -- only failures page you, by design.

### Documents mirror (2026-07-13)

**R2 has no object or bucket versioning.** This was checked directly against
Cloudflare's current docs and release notes: the only "versioning" reference
is a compatibility shim from 2022 that makes `GetBucketVersioning` return a
plausible-looking S3 response without actually versioning anything, and
there is an open, unresolved community feature request for real versioning.
So a permanent delete of an R2 object -- whether from an app bug or a
compromised account -- is genuinely unrecoverable by any R2-native means.

**The substitute:** `scripts/backup_documents.sh` runs `rclone copy` (never
`rclone sync`) from the live documents bucket (`R2_BUCKET_NAME`) to a
separate, dedicated mirror bucket (`DOCS_BACKUP_R2_BUCKET`) daily.
`rclone copy` is one-way and additive-only -- it uploads new/changed objects
but **never** deletes anything from the destination, even when the source
object is deleted or the sync direction would suggest it should. This means
a deleted (or overwritten) document remains recoverable from the mirror
bucket even after it's gone from the live bucket. Retention on the mirror
side is enforced natively by an **R2 Object Lifecycle Rule** on the mirror
bucket itself (age-based expiration, not something this script does), so the
mirror doesn't grow forever while still giving a real undelete window.
Uses a dedicated R2 API token scoped to Object Read & Write on only the live
documents bucket and the mirror bucket (not the database-backups bucket).
Failure alerting works identically to `backup_db.sh` (same shared library,
`scripts/lib/backup_common.sh`, factored out of both scripts to avoid
duplicating the Resend-alert logic).

Since rclone performs a server-side copy between two buckets on the same R2
account, this does not consume VPS disk space or meaningfully use its
bandwidth for the file contents. Scheduled at 06:45 UTC daily (`Persistent`),
offset 45 minutes after the 06:00 UTC database backup so the two jobs don't
contend for VPS resources.

**Recommended lifecycle rule on the mirror bucket:** age-based expiration at
30 days (matches the retention window originally intended for versioning).
Set this directly on the mirror bucket via the Cloudflare dashboard --
R2 → select the mirror bucket → Settings → Object Lifecycle Rules → Add
rule → "Delete objects" after 30 days of the object's age. This can also be
set via `wrangler r2 bucket lifecycle add` or the S3 `putBucketLifecycleConfiguration`
API if preferred.

### One-time VPS setup

1. **Create a dedicated R2 backups bucket** (e.g. `budget-construction-backups`)
   and an API token scoped to **only** that bucket (do not reuse the documents
   bucket or its token).
2. **Install rclone** (used for the R2 upload/prune):
   `sudo -v ; curl https://rclone.org/install.sh | sudo bash`. `openssl` and
   `gzip` are already present on Ubuntu.
3. **Fill the backup settings in `.env.production`** (see the "Database
   backups" block in `.env.production.example`): a strong
   `BACKUP_ENCRYPTION_PASSPHRASE` (**also save it in your password manager,
   off the VPS**), `BACKUP_R2_BUCKET`, `BACKUP_R2_ENDPOINT` (same account
   endpoint as `R2_ENDPOINT_URL`), and the scoped
   `BACKUP_R2_ACCESS_KEY_ID` / `BACKUP_R2_SECRET_ACCESS_KEY`.
4. **Run one backup by hand and confirm it lands in R2:**
   ```sh
   cd ~/budget_construction
   ./scripts/backup_db.sh
   # then, using the same rclone env, confirm the object exists:
   RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
   RCLONE_CONFIG_R2_ENDPOINT="$(grep ^BACKUP_R2_ENDPOINT= .env.production | cut -d= -f2-)" \
   RCLONE_CONFIG_R2_ACCESS_KEY_ID="$(grep ^BACKUP_R2_ACCESS_KEY_ID= .env.production | cut -d= -f2-)" \
   RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$(grep ^BACKUP_R2_SECRET_ACCESS_KEY= .env.production | cut -d= -f2-)" \
   rclone ls "R2:$(grep ^BACKUP_R2_BUCKET= .env.production | cut -d= -f2-)"
   ```
5. **Schedule it** with the provided systemd units:
   ```sh
   sudo cp deploy/systemd/batibudget-db-backup.service /etc/systemd/system/
   sudo cp deploy/systemd/batibudget-db-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now batibudget-db-backup.timer
   systemctl list-timers batibudget-db-backup.timer   # confirm next run
   ```
   (The unit files assume the repo is at `/home/deploy/budget_construction`
   and run as user `deploy`; edit them if your paths differ.) A plain cron
   entry calling the script daily works too if you prefer cron over systemd.
6. **Documents mirror, separately:** create a dedicated
   `budget-construction-documents-backup` bucket, an API token scoped to
   Object Read & Write on **only** the live documents bucket + this mirror
   bucket, an Object Lifecycle Rule on the mirror bucket (30-day age-based
   expiration -- Settings → Object Lifecycle Rules → Add rule on the mirror
   bucket), then fill the `DOCS_BACKUP_R2_*` values in `.env.production`, run
   `./scripts/backup_documents.sh` by hand once and confirm with `rclone ls`
   the same way as step 4, then enable
   `deploy/systemd/batibudget-docs-mirror.{service,timer}` the same way as
   step 5.

### Restore procedure

To restore a backup into a database, use `scripts/restore_db.sh`. For a real
recovery you restore into a **fresh, empty** database (a new `postgres18_data`
volume), then bring the app up against it.

```sh
cd ~/budget_construction
# Restore the latest local backup into the production database name.
# (Target must be empty; add --create if the database does not exist yet.)
./scripts/restore_db.sh backups/db-<UTC>.sql.gz.enc --yes

# Or pull a specific backup straight from R2 first:
./scripts/restore_db.sh --from-r2 db-<UTC>.sql.gz.enc --yes
```

Full VPS-loss recovery outline: provision + harden a new server (Chunks 2-3),
clone the repo, recreate `.env.production` from your password manager
(including `BACKUP_ENCRYPTION_PASSPHRASE`), `docker compose ... up -d db`,
`./scripts/restore_db.sh --from-r2 <latest> --create --yes`, then start
`migrate`/`backend`/`frontend`/`caddy`. R2 document files are untouched by a
VPS-loss outage and need no restore in that scenario.

**Recovering a single deleted/overwritten document** (not a VPS-loss
scenario -- an accidental or malicious delete of one R2 object): the object
still exists in the mirror bucket (`DOCS_BACKUP_R2_BUCKET`) until its
lifecycle rule expires it. Copy it back manually, e.g.:
```sh
RCLONE_CONFIG_R2_TYPE=s3 RCLONE_CONFIG_R2_PROVIDER=Cloudflare \
RCLONE_CONFIG_R2_ENDPOINT="$(grep ^DOCS_BACKUP_R2_ENDPOINT= .env.production | cut -d= -f2-)" \
RCLONE_CONFIG_R2_ACCESS_KEY_ID="$(grep ^DOCS_BACKUP_R2_ACCESS_KEY_ID= .env.production | cut -d= -f2-)" \
RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="$(grep ^DOCS_BACKUP_R2_SECRET_ACCESS_KEY= .env.production | cut -d= -f2-)" \
rclone copy "R2:$(grep ^DOCS_BACKUP_R2_BUCKET= .env.production | cut -d= -f2-)/<object-key>" \
  "R2:$(grep ^R2_BUCKET_NAME= .env.production | cut -d= -f2-)/"
```
The `<object-key>` is the document's `file_path` column in the `documents`
table (or the equivalent for a permanently-deleted row, from a database
backup taken before the deletion).

### Restore validation

The backup-and-restore cycle was verified end-to-end on 2026-07-13 against a
full copy of a populated database (dev stack, 14 tables incl. `users`,
`projects`, `transactions`, `budget_lines`, `refresh_tokens`): a backup was
taken, restored into a scratch database, and every table matched the original
row-for-row. A restore with the wrong passphrase was confirmed to fail loudly
(non-zero exit, no partial/garbage load) rather than silently corrupt.

**Production validation completed 2026-07-13.** The dedicated
`budget-construction-backups` R2 bucket and a bucket-scoped API token were
created, rclone installed, and `.env.production` filled with the `BACKUP_*`
settings (passphrase saved off-VPS in the password manager). A real backup
was taken and confirmed present in R2 via `rclone ls`. A full restore drill
was then run **pulling that backup back down from R2** (not the local copy)
into a scratch `restore_drill` database on the VPS; `users` row counts
matched the live production database exactly, and the scratch database was
dropped afterward. `batibudget-db-backup.timer` is installed and enabled
(`systemctl list-timers` confirms it, next run 2026-07-14 03:31 UTC). The
backup system is fully operational: encrypted, off-host, scheduled, and its
restore path proven against production data.


## Chunk 1 Result (2026-07-10)

### 1. Files changed

- Added `docker-compose.prod.yml` with production-only PostgreSQL, one-shot
  Alembic migration, FastAPI, frontend asset-build, and Caddy services. Only
  Caddy exposes ports `80` and `443`; all service logs use Docker's bounded
  local log driver.
- Added `Caddyfile` for automatic HTTPS, static SPA fallback, security
  response headers, and `/api` prefix stripping before proxying to FastAPI.
- Updated `backend/Dockerfile` to install runtime dependencies only, run as a
  non-root user, and use the production FastAPI runner with two workers;
  added `backend/.dockerignore`.
- Updated `frontend/Dockerfile` with retained `development`, `build`, and
  `assets` stages. The existing development Compose file now explicitly targets
  the development stage, preserving the local workflow.
- Added `.env.production.example`; corrected the Vite variable and documented
  local CORS/configuration in `.env.example`; protected production env and
  backup artifacts in `.gitignore`.
- Added strict production settings validation plus `/health/live` and
  database-backed `/health/ready` endpoints in the backend. These are
  operational configuration only; no domain/business behavior changed.
- Replaced the empty `README.md` with local development, production,
  configuration, validation, backup/restore, upgrade, and rollback guidance.

### 2. Production architecture

`caddy` is the sole public container. It obtains and stores Let's Encrypt state
in named volumes, serves the React build from the `frontend_assets` volume, and
forwards `/api/*` to the internal FastAPI service after removing `/api`.

`db` runs PostgreSQL 18 and stores its data in `postgres18_data`, mounted at
`/var/lib/postgresql` (the 18 image keeps `PGDATA` at
`/var/lib/postgresql/18/docker` under it). It must pass `pg_isready`.
`migrate` runs `alembic upgrade head` exactly once after that check; `backend`
starts only after it succeeds and exposes liveness/readiness checks for Caddy
and operations. The backend connects outward to R2 and Resend over HTTPS.

### 3. Remaining manual VPS steps

1. Provision and harden the Hetzner Ubuntu server, install Docker/Compose,
   configure SSH access, firewall, updates, and Docker log rotation.
2. Point the production domain's A/AAAA records at the VPS and allow inbound
   TCP `80` and `443` before first Caddy startup.
3. Copy `.env.production.example` to the server as `.env.production`, replace
   every placeholder with real secret values, and set permissions to `600`.
   Verify the R2 credentials are bucket-scoped and the Resend sender domain is
   verified.
4. Run `docker compose --env-file .env.production -f
docker-compose.prod.yml config`, then `up -d --build`, and check the
   migration service, container health, TLS, application smoke tests, and
   public health endpoints.
5. Configure encrypted off-host PostgreSQL backups and retention, then perform
   and record a restore test before production acceptance.

### Validation performed

- `docker compose --env-file .env.production.example -f
docker-compose.prod.yml config --quiet` completed successfully (with
  `ENV_FILE=.env.production.example` for the checked-in example path).
- Backend Ruff and Python compilation checks passed, including production
  settings validation against `.env.production.example`.
- The frontend production build passed. Vite reported an existing advisory
  that the generated JavaScript bundle exceeds 500 kB; this is a performance
  follow-up and does not block deployment correctness.
- Production backend and frontend container images built successfully. No
  containers were started or deployed.

## Deployment History

| Date       | Version    | Description                                                                                                                                      |
| ---------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-07-10 | v1.0.0-rc1 | Release Candidate created. Production architecture reviewed, production repository prepared, database audit completed, security audit completed. |

| Date       | Version | Description                                                                                                                                            |
| ---------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-07-13 | rc1     | First production deployment: all containers running and healthy, database migrated, HTTPS live at batibudget.com. Chunks 5 (DNS/HTTPS polish) and 6 (smoke test) still pending. |
| 2026-07-13 | v1.0.0  | Chunks 5 and 6 completed: batibudget.fr/www redirect fixed to use Caddy-issued HTTPS instead of OVH's HTTP-only redirect; catalog and "Maison Plain-Pied" template seeded; first admin user created; production smoke test passed (core app flow, document upload/download via R2, email flows via Resend). Off-host database backups still outstanding. |
| 2026-07-13 | v1.1.0  | Rotating refresh-token auth deployed (commit `b348585`): short-lived in-memory access token + httpOnly `SameSite=Lax` refresh cookie, 30-day sliding session, atomic rotation with reuse-detection, server-side revocation on logout/password-reset. Migration `a1b2c3d4e5f6` (`refresh_tokens` table) applied cleanly; all containers healthy; health endpoints green. Also shipped: backend Dockerfile split into dev/prod stages and a dev-only cross-site cookie fix (no prod impact). Pre-deploy DB dump taken (on-host). Off-host backups still outstanding. |
| 2026-07-13 | v1.2.0  | Automated encrypted off-host database backups deployed (commit `bd5bab9`): dedicated R2 backups bucket + scoped token created, rclone installed, `.env.production` configured, `batibudget-db-backup.timer` enabled (daily 03:30 UTC + `Persistent=true`). Verified on the VPS: real backup uploaded and confirmed present in R2 via `rclone ls`; full restore drill pulling that backup back from R2 matched production `users` row count exactly. **Original launch punch list (backups, in particular) is now fully closed.** |
| 2026-07-13 | v1.3.0  | Backup failure alerting (commit `1f5cdf2`) and R2 documents mirror (commit `a95c858`) deployed. Any `backup_db.sh`/`backup_documents.sh` failure now emails `BACKUP_ALERT_EMAIL` via Resend (verified with a real accepted alert and a simulated-outage case). R2 has no native versioning (confirmed against current Cloudflare docs), so `scripts/backup_documents.sh` substitutes a daily one-way `rclone copy` (never `sync`) of the live documents bucket into a dedicated `budget-construction-documents-backup` mirror bucket, retained via a 30-day R2 Object Lifecycle Rule. VPS setup completed: mirror bucket + scoped token + lifecycle rule created, a real uploaded document confirmed mirrored (`Copied (server-side copy)`), `batibudget-docs-mirror.timer` enabled (daily 04:16 UTC, alongside the 03:33 DB backup). **Closes the original Chunk 0 audit's open R2 lifecycle/retention item.** |
| 2026-07-14 | v1.3.1  | Fixed `www.batibudget.com`, unresolved since Chunk 4: its DNS still pointed at an OVH redirect/parking IP that reset the TLS handshake (perceived as the site "crashing"), and Caddy had no site block for the host regardless. Added it to the existing `.fr` redirect block (commit `5189774`), project owner repointed DNS at the VPS in OVH, deployed with `--force-recreate caddy`. Verified: `301` to `https://batibudget.com/` then `200`, valid certificate. |
| 2026-07-14 | v1.4.0  | Sentry error monitoring deployed (commit `801a1a2`): unhandled exceptions are caught, logged, and reported with user context via a generic exception handler; healthcheck requests filtered out of the access log. Verified with real test exceptions in both `development` and `production` Sentry environments after a `.env.production` DSN + backend rebuild. Incidental fix: `gitleaks-action` CI was failing on an unauthenticated GitHub API rate limit (not a real secret leak); fixed by passing `GITHUB_TOKEN` to the step. |
| 2026-09-14 | v1.5.0  | Repository made public (commit `813662a`: portfolio README, MIT license, VPS details moved to the gitignored `docs/untracked/`; full-history gitleaks scan clean). Dependabot backlog merged and deployed: FastAPI 0.141, SQLAlchemy 2.0.52, Sentry 2.68, TypeScript 7, Vitest 5, React 19.2.8, checkout/setup-node/setup-uv v7, gitleaks-action v3 (Node 20 runner removal on 2026-09-16); bcrypt kept at 4.0.1 because passlib 1.7.4 fails against bcrypt 5, and ruff's rule set pinned to the pre-0.16 defaults. Postgres 15→18 bump closed (needs a dump/restore, not a compose edit). Pending kernel updates applied and the VPS rebooted (6.8.0-139); all containers came back on their own. |
| 2026-09-15 | v1.5.1  | Content-Security-Policy switched from Report-Only to enforced (commit `d86a1a6`; `connect-src` also allows Google Fonts for html-to-image captures). OWASP ZAP scans: baseline (passive) against production, 0 failures; authenticated API scan (active) against the local stack, 0 failures and one bug — ids beyond the 32-bit range answered 500 — fixed in commit `652338c` (`DBAPIError` handler → `422 invalid_input_value`, regression tests) and deployed. Then `Cross-Origin-Resource-Policy: same-origin` and the SPA cache policy (`no-cache` on `index.html`, one-year `immutable` on existing hashed `/assets/`) in commit `b167a74`, deployed with the Caddyfile-only procedure above. Details in the audit doc's 2026-09-15 addendum. |
| 2026-09-19 | v1.6.0  | UI consistency pass and budget accordion deployed (commits `4ca3e32`…`654f9ab`, frontend only; details in `docs/planning/ui_consistency_review_2026-09-19.md`): every field 40px and buttons sharing a row one height, button text sized by button size, the global CSS rules moved into `@layer base` (border colours now render), `--muted` 92%, the `!` workarounds removed; the budget page now opens one product and one sub-product at a time, outlines the open product and recentres on it. Pre-deploy backup `db-20260919T182340Z.sql.gz.enc`; only the frontend container was recreated (backend image unchanged, no migration); health endpoints green; the public login page checked in a browser (new field and button sizes, no CSP errors). Earlier the same day the PostgreSQL 18 migration had deployed `f28850b` (see "One-time: PostgreSQL 15 → 18"). |
| 2026-09-19 | v1.7.0  | Transaction flow and icon tooltips deployed (commits `0e08061`…`701aadb`, frontend only, with `a23aa82`: the help drawer's zone capture and its crop dependency removed): « + Devis » and « + Facture » in each transactions table's section rows, and an invoice icon on quote rows that prefills the invoice from the quote; a narrower transaction modal led by the document and the TTC amount (French-formatted, HT/TVA on demand), one-click statuses, and opening a transaction edits it in place; no more « Autoconstruction » label; the open product's name in bold; every icon-only control shows its label as an instant tooltip (`IconTooltips`, rule in `docs/planning/ui_consistency_review_2026-09-19.md`). Pre-deploy backup `db-20260919T204558Z.sql.gz.enc`; only the frontend container was recreated (no backend change, no migration); health endpoints green; the served bundle checked for the new texts; the public login page checked in a browser (the tooltip shows under the enforced CSP, only the expected 401 from the logged-out session refresh). |
| 2026-09-19 | v1.8.0  | Budget transactions side by side and unsaved-changes guard deployed (commits `cdb369c` and `cdb2e66`, frontend only): each product's quotes (« Devis ») and invoices (« Factures ») sit side by side once the product area is 78rem wide (stacked in one frame below, as before), in compact rows (supplier, then type and date) whose click opens the transaction; the eye icon is gone, the bin stays; both frames share their height and the add buttons fill the actions column. Every modal with a form (transactions, supplier, new project, sub-products, contact form) now asks « Abandonner les modifications ? » before its ×, Annuler or Fermer throws unsaved changes away. Pre-deploy backup `db-20260919T212556Z.sql.gz.enc`; only the frontend container was recreated (no backend change, no migration); health endpoints green; the served bundle checked for the new texts; on the public login page the contact modal opens and closes without a prompt when nothing is typed. |
| 2026-09-20 | v1.9.0  | Supplier pages deployed (commits `60197e5`…`a96e74d`): each supplier now has its own page at `/suppliers/:id` with its contacts (a « Voir plus » beyond two), quick access to write or copy the chosen contact's email and to open the RIB, a « Bilan » card (budget retenu, reste à payer, and a bar of what is invoiced against what was retained) and its transactions in the selected project; the supplier modal keeps create and edit only, with « Supprimer » inside it. A supplier's name opens that page from the suppliers, transactions and documents tables and from the dashboard's supplier chart; in the budget table it stays plain text, the row itself opening the transaction. Transactions tables show « Catégorie » and « Produit » in separate columns, the sub-product named under the product. The only backend change is `supplier_id` on each row of `GET /documents/` (repository, router, schema), so the backend image was rebuilt this time; no migration. Pre-deploy backup `db-20260920T073503Z.sql.gz.enc`; health endpoints green; the served bundle checked for the new texts; the public login page checked in a browser. |
| 2026-09-24 | v1.9.1  | Dependabot updates merged and deployed (PRs #17 and #18, commits `749b71d` and `ff09de6`): @tanstack/react-query 5.103.1, lucide-react 1.47.0, @types/node 26.6.2 and prettier 3.9.8 on the frontend; boto3 1.43.98 (botocore 1.43.100), boto3-stubs 1.43.98 and ruff 0.16.8 on the backend. CI installs with `uv sync --dev`, which does not fail on a stale `uv.lock`, while the image builds with `uv sync --locked`, so `uv lock --check` was run on the PR's files before merging. Backend, migrate and frontend images rebuilt; no migration; db and caddy kept running. Pre-deploy backup `db-20260924T081918Z.sql.gz.enc`; health endpoints green; boto3 1.43.98 confirmed in the running backend; the served bundle changed (`index-Bi6JsTJN.js` → `index-DjKd8CRr.js`); the public login page checked in a browser. |
| 2026-09-24 | v1.10.0 | Open tabs reload onto each new frontend deploy by themselves, with no banner (commit `9f559bb`, frontend only, ported from ccig-app's `0c7a0f2`). The app compares the hashed `/assets/` names in the served `index.html` with its own at startup, on coming back to the tab or changing page (each at most every 30 s) and every 5 min while in front. It reloads on a change of page, on a return with no click or key during the check, or after 2 min idle. Never while a modal, the report drawer, an in-page form holding input or the PNG export is open, a write request is in flight (a reload cutting the logout POST off would keep the refresh cookie), a toast is on screen or the focused field holds text. Never before every file of the new build answers as itself (mid-copy, Caddy serves `index.html` with a 200 for a missing asset). At most once per build per tab session (sessionStorage), so it cannot loop. `ProductStructureDialog` now carries `aria-modal` like the other dialogs. Verified beforehand on two production builds behind a local stand-in for Caddy's `try_files`, with Playwright and a fake clock (15 scenarios and a control). Builds are reproducible: `c0358f4` built on the Mac gave production's `index-DjKd8CRr.js` exactly, so a deploy that leaves the frontend alone reloads nobody. **Tabs opened before this deploy don't have the code: each needs one manual reload.** Pre-deploy backup `db-20260924T163353Z.sql.gz.enc`; only the frontend container was recreated (the postgres and caddy images pulled were unchanged); health endpoints green; the served bundle is `index-Lh_6NICR.js`, as the local build predicted, and contains the new code; the public login page checked in a browser (the startup check fetches `/index.html`; only the expected 401 from the logged-out refresh). |
| 2026-10-01 | v1.10.1 | Dependabot updates merged and deployed (PRs #20 and #19, commits `184c751` and `d4e360c`). Backend: SQLAlchemy 2.0.54 → 2.1.1, boto3 1.43.103 (botocore 1.43.105), sentry-sdk 2.70.0, pyjwt 2.15.0, boto3-stubs and ruff 0.16.9. Frontend: @tanstack/react-query 5.104.0, lucide-react 1.48.0, react-hook-form 7.89.0, vite 8.3.1, vitest 5.0.2, oxlint 1.85.0, prettier 3.9.9 and @types/node 26.6.3. SQLAlchemy 2.1 no longer installs greenlet, which the backend already requires directly; no code uses the features 2.1 changes, and the 284 backend tests pass on it. The dependency audit failed on both PRs for urllib3 2.7.0 (CVE-2026-97687, -97688 and -97689, via botocore and sentry-sdk), so urllib3 2.8.0 was added to #20 (`602ed22`); none of the three applies here (no HTTPS proxy, and urllib3 only talks to R2 and Sentry). Pre-deploy backup `db-20261001T070622Z.sql.gz.enc`; backend, migrate and frontend images rebuilt, no migration, db and caddy kept running; health endpoints green; SQLAlchemy 2.1.1 and urllib3 2.8.0 confirmed in the running backend, no errors in its log; the served bundle is `index-CX8nZJSi.js`, as the local build predicted. This is the first bundle change since v1.10.0, so open tabs should reload onto it by themselves (not observed). The public login page was checked in a browser. |
| 2026-10-01 | v1.10.1 | Infrastructure only, no code or configuration change: the VPS was rescaled from a CPX12 (2 vCPU, 2 GB RAM) to the CX23 of the Target Architecture (2 vCPU, 4 GB RAM), with "CPU and RAM only" so the disk is unchanged. Clean shutdown, a snapshot taken before the rescale (deleted afterwards), then the rescale from the Hetzner Console. Verified afterwards: 2 vCPU and 3.7 GiB RAM reported, the 2 GB swap file still active, db/backend/caddy healthy, `/api/health/ready` returns ok, login works. The server came back on Ubuntu 24.04.5 LTS, kernel 6.8.0-142. |
| 2026-10-10 | v1.10.2 | Dependabot updates merged and deployed (PRs #21 and #22, commits `05e584d` and `95717a5`). Frontend: @tanstack/react-query 5.104.1, @tanstack/react-table 9.2.5, lucide-react 1.52.0, vite 8.3.2, vitest 5.0.3, oxlint 1.86.0 and @types/node 26.6.4. Backend: FastAPI 0.142.2, SQLAlchemy 2.1.3, boto3 1.43.108, sentry-sdk 2.71.0, pyjwt 2.15.1, faker and ruff 0.16.10. The frontend audit failed on both PRs for source-map-js 1.2.1 (GHSA-68fv-2mgg-jv7q, via `@tailwindcss/vite` and postcss), so source-map-js 1.2.2 was added to #21; it only runs at build time, never in the browser. FastAPI 0.142 adds native OpenTelemetry and, through `fastapi[standard]`, the OpenTelemetry SDK, an OTLP exporter, protobuf and requests (12 new packages). Its automatic setup only exports when an `OTEL_EXPORTER_OTLP_*_ENDPOINT` variable is set, and none is set in the repository, `.env.production` or the running backend, so nothing leaves the server. Pre-deploy backup `db-20261010T172439Z.sql.gz.enc`; backend, migrate and frontend rebuilt, no migration; caddy recreated onto a newer `caddy:2-alpine` (v2.11.7), healthy, security headers still served; db kept running. Health endpoints green, no errors in the backend or Caddy logs; the served bundle is `index-BTASQ6oa.js`, as the local build predicted; the public login page checked in a browser. Step 5's cleanup reclaimed 76 MB (the build cache was under its 3 GB cap); disk at 29%. |
| 2026-10-20 | v1.10.3 | Dependabot updates merged and deployed (PRs #23 and #24, commits `174a92c` and `b778da1`). Backend: FastAPI 0.143.0, asyncpg 0.32.0, SQLAlchemy 2.1.4, boto3 1.43.111, faker, black and ruff 0.17.0. Frontend: @tanstack/react-query 5.104.2, @tanstack/react-table 9.2.8, lucide-react 1.55.0, react-hook-form 7.90.0, zod 4.6.6, vite 8.3.4, @vitejs/plugin-react 6.1.2, oxlint 1.87.0, prettier 3.9.10 and @types/node 26.6.5. FastAPI 0.143 makes the automatic OpenTelemetry export opt-in, which nothing here used. asyncpg 0.32 changes how its own pool keeps idle connections, but the backend only reaches asyncpg through SQLAlchemy's pool. Ruff 0.17 changes its default rule set, but `pyproject.toml` sets both `select` and `target-version` explicitly. Pre-deploy backup `db-20261020T135935Z.sql.gz.enc`; backend, migrate and frontend rebuilt, no migration; db and caddy kept running. Health endpoints green, no errors in the backend log; the served bundle is `index-h8gKMHqg.js`, as the local build predicted; the public login page checked in a browser. Step 5's cleanup reclaimed 767 MB of build cache; disk at 31%. |
| 2026-10-22 | v1.10.4 | Dependabot updates merged and deployed (PRs #26 and #25, commits `4dbb42c` and `3c39e9c`). Backend: FastAPI 0.146.0, pydantic-settings 2.16.0, SQLAlchemy 2.1.5, sentry-sdk 2.72.0, boto3 1.43.114 and ruff 0.17.1. Frontend: React 19.3.1, @tanstack/react-table 9.3.1, @tanstack/react-query 5.104.4, lucide-react 1.59.0, zod 4.6.7, vitest 5.0.5 and oxlint 1.88.0. Both audits failed on both PRs, so each got a fix: certifi 2026.10.19 on #26 (PYSEC-2026-4320: the bundle trusted an emSign root whose intermediate keys were compromised, so an on-path attacker holding one could impersonate R2, Sentry or Resend to the backend), and follow-redirects 1.16.1 on #25 (GHSA-q3jh-wrc6-jgq8 and GHSA-8r9p-f939-6h3c, via axios's Node adapter, which the browser bundle does not include). #26 was merged first and #25 rebased onto it, so #25 went in fully green. FastAPI 0.145 removed `openapi_prefix` and `**extra`, and 0.146 deprecated `root_path`; the app uses none of them. `fastapi[standard]` now also pulls in httpx2, httpcore2, httpx2-jsfetch and truststore. Pre-deploy backup `db-20261022T090017Z.sql.gz.enc`. `--pull always` brought PostgreSQL 18.6 and a newer Caddy image, so db and caddy were recreated along with backend, migrate and frontend; the db came back on the same `postgres18_data` volume with alembic at head (`95ffcf47d9d2`) and its row counts intact (2 users, 2 projects, 26 suppliers, 17 transactions, 17 documents). No migration. Health endpoints green, certifi 2026.10.19 confirmed in the running backend, no errors in the backend or Caddy logs, security headers served; the served bundle is `index-DGvOM-iy.js`, as the local build predicted; the public login page checked in a browser. Step 5's cleanup reclaimed 570 MB of build cache and 514 MB of old images; disk at 33%. |
| 2026-10-29 | v1.10.5 | Dependabot updates merged and deployed (PRs #28 and #27, commits `7146c7e` and `374d65b`). Backend: FastAPI 0.146.0 → 0.162.0, alembic 1.20.1, SQLAlchemy 2.1.6, sentry-sdk 2.73.0, pydantic-settings 2.16.1, boto3 1.43.118 and ruff 0.17.2. Frontend: @tanstack/react-query 5.104.5, lucide-react 1.61.0, react-hook-form 7.91.0, vite 8.3.5 and oxlint 1.89.0. FastAPI's breaking changes between 0.147 and 0.162 all concern request parsing: omitted boolean form fields, empty form values, unvalidated defaults, unselected file inputs, JSON `null` versus omitted in `Body()` parameters, removed `**extra` on `Query`/`Body`/`Form`, and the `extra` setting of parameter models. The backend declares no `Body()`, form models, boolean form fields, parameter models or `**extra`; its query and cookie defaults are `None` or an enum member; and the frontend only appends files the user picked, so an unselected file part never reaches the upload endpoints. The 284 backend tests pass. The backend audit failed on both PRs for dnspython 2.8.0 (CVE-2026-114605, CPU exhaustion parsing crafted DNS messages), so dnspython 2.9.0 was added to #28; it only comes in through email-validator, which Pydantic runs without DNS lookups. #28 was merged first and #27 rebased onto it. Pre-deploy backup `db-20261029T090846Z.sql.gz.enc`; backend, migrate and frontend rebuilt, no migration; db and caddy kept running. Health endpoints green, FastAPI 0.162.0 and dnspython 2.9.0 confirmed in the running backend, no errors in its log; the served bundle is `index-ChDTLXiP.js`, as the local build predicted; the public login page checked in a browser, its cookie-less refresh still answering 401 and logout 204. Step 5's cleanup reclaimed 1.7 GB of build cache; disk at 33%. |
| 2026-11-13 | v1.10.6 | Login page wording: "Contactez le développeur" and the dialog title "Contacter le développeur" (commit `8b432f9`, pushed straight to main). Also ships the pending Dependabot updates (#29, #30, #32, #33), the per-run test database and agent workflow (#31), and the shared deps scripts (#34). Pre-deploy backup `db-20261113T155723Z.sql.gz.enc`; all containers recreated, db included (newer postgres:18 image), no migration; alembic at head `95ffcf47d9d2`, row counts intact. Health endpoints green; served bundle `index-D3vsO4FV.js` contains the new texts. Step 5's cleanup reclaimed 513.6 MB; disk at 34%. |
| 2026-11-14 | v1.10.7 | Backend security bumps (PR #37, commit `10e1118`): dnspython 2.9.2, mako 1.4.3, opentelemetry-api and opentelemetry-sdk 1.45.2, opentelemetry-semantic-conventions 0.66b2. Also ships the unattended `/deploy` mode through a fixed-vocabulary `vps.sh` (PR #39, commit `14e9891`), which ran this deploy, its first unattended run, and the v1.10.6 runbook row (`ba9c13b`). Pre-deploy backup `db-20261114T084422Z.sql.gz.enc`; backend and migrate recreated, the frontend's one-shot copy re-ran, db and caddy kept running; no migration. Health endpoints green, migrate exited 0 with nothing to apply. Step 5's cleanup reclaimed 1.8 GB of build cache and 0 B of images; disk at 31%. |
| 2026-11-21 | v1.11.0 | Lots replace the catalog tree (PR #42, merge `42012fe`) and the follow-up work (PR #43, merge `0af3f5a`): global lots organized by supplier, supplier documents library with types and expiry dates, tabbed supplier page, Coût prévu / Facturé / Payé / À payer, « Devis et factures » at `/devis-factures`, supplier form page, simpler dashboard, admin add and delete of global lots, project-lot creation removed. Two migrations, `ee6e9f1f2f1b` (lots) and `a02a0ce02bd7` (supplier document type and expiry), rehearsed the same morning on a scratch copy of a fresh production backup restored on the VPS (counts and totals unchanged, downgrade and re-upgrade clean, scratch database dropped). Pre-deploy backup `db-20261121T093857Z.sql.gz.enc`, kept permanently as `~/backups-keep/pre-lots-v1.10.7-20261121T093857Z.sql.gz.enc`; code fork point tag `archive/catalog-tree-v1.10.7`. All containers recreated, db included (newer postgres:18 image). **Incident:** `migrate` logged both migrations and exited 0, but nothing was committed (with `ALEMBIC_REFUSE_EMPTY_DATABASE=1` the empty-database guard left a transaction Alembic never committed), so the new code ran on the old schema and every lots and supplier route failed. Repaired after a fresh backup (`db-20261121T094630Z.sql.gz.enc`) by running `migrate` once with `ALEMBIC_REFUSE_EMPTY_DATABASE=0` (the database already had its `alembic_version`); `alembic_version` then read `a02a0ce02bd7` and the data matched the rehearsal. Root cause fixed in v1.11.1. Health endpoints green after the repair. Cleanup reclaimed 337 MB of build cache and 421 MB of images; disk at 34%. |
| 2026-11-21 | v1.11.1 | Migrations commit when the production empty-database guard is on (PR #44, commit `5dc9955`): explicit commit in `backend/alembic/env.py`, and `tests/migrations/test_alembic_env_commit.py` runs Alembic with the guard on. Pre-deploy backup `db-20261121T100652Z.sql.gz.enc`; backend rebuilt; no migration, `migrate` exited 0 and `alembic_version` in the database checked at `a02a0ce02bd7` (verify step now reads the database, not only the logs). Health endpoints green. Cleanup reclaimed 1.27 GB of build cache and 0 B of images; disk at 32%. |
| 2026-11-23 | v1.11.2 | Dependabot updates merged and deployed (PRs #40, #45 and #47, commits `d190f0d`, `4a483ae` and `2c89d16`). Backend: fastapi 0.164.0, sqlalchemy 2.1.9, pydantic-settings 2.16.3, boto3 1.44.5, sentry-sdk 2.75.0, plus the dev tools faker 40.54.0, pytest-asyncio 1.5.0 and ruff 0.17.5. Frontend: axios 1.21.1, lucide-react 1.73.0, react-hook-form 7.92.0, vite 8.3.8, @vitejs/plugin-react 6.3.0, oxlint 1.93.0 and prettier 3.10.1. Also carries the v1.11.0 and v1.11.1 runbook rows (`fdeb5b3`). Ran as an unattended `/deploy`; all five CI workflows were green on `2c89d16`. Pre-deploy backup `db-20261123T092702Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db and caddy kept running; no migration, `migrate` exited 0 with nothing to apply. Health endpoints green. Step 5's builder prune listed about 1.0 GB of reclaimable cache and the image prune reclaimed 0 B; disk at 32%. |
| 2026-11-26 | v1.11.3 | Dependabot updates merged and deployed (PRs #48 and #49, commits `ebb4ba0` and `002287a`). Backend: fastapi 0.165.0, boto3 1.44.9, plus the dev tools faker 40.63.0 and ruff 0.17.6. Frontend: @tanstack/react-query 5.108.2, lucide-react 1.77.0, react-router-dom 7.18.6, recharts 3.11.0, tailwind-merge 3.7.1, oxlint 1.94.0 and vitest 5.1.1. Preflight passed on the combined batch (350 backend and 103 frontend tests); all five CI workflows were green on `002287a`. Attended `/deploy`, per-command approval waived after the rollback point. Pre-deploy backup `db-20261126T114652Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green. Step 5's builder prune listed 775 MB reclaimed and the image prune 0 B; disk at 33%. |
| 2026-12-04 | v1.11.4 | Dependabot updates merged and deployed (PRs #50 and #52, commits `42341a2` and `00aa910`). Backend: sentry-sdk 3.0.2, with `backend/app/core/sentry.py` pinning `data_collection`, `attach_stacktrace` and the logging integration to what 2.x sent (test `tests/unit/test_sentry_init.py`), httpx 0.29.0, boto3 1.44.18. Frontend: @tanstack/react-query 5.108.4, lucide-react 1.84.0, react-router-dom 7.18.7, recharts 3.11.3, vite 8.4.0, oxlint 1.95.0, vitest 5.1.2, @types/node 26.6.11, @types/react 19.3.3. Also carries the v1.11.2 and v1.11.3 runbook rows (`307db1f`, `322aa6b`). Ran as an unattended `/deploy`; all five CI workflows were green on `00aa910`. Pre-deploy backup `db-20261204T094307Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green. Step 5's builder prune listed 1.37 GB reclaimed and the image prune 0 B; disk at 34%. |
| 2026-12-10 | v1.11.5 | Dependabot updates merged and deployed (PRs #53, #54 and #56, commits `c2ba044`, `b157bfe` and `2b3ce16`). Backend: bcrypt 5.1.0, fastapi 0.165.2, sqlalchemy 2.1.10, pydantic-settings 2.16.4, boto3 1.44.19, plus the dev tools black 26.12.0, faker 40.69.0 and boto3-stubs 1.44.19. Frontend: @tanstack/react-query 5.108.6, axios 1.22.0, lucide-react 1.88.0, react-hook-form 7.93.0, tailwind-merge 3.7.3, vite 8.4.1, @vitejs/plugin-react 6.3.1, oxlint 1.96.0 and prettier 3.10.2; asset image alpine 3.24 → 3.25. Also carries the v1.11.4 runbook row (`802234c`). Ran as an unattended `/deploy`; all five CI workflows were green on `2b3ce16`. Pre-deploy backup `db-20261210T165133Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db recreated on a newer `postgres:18-alpine` image, caddy kept running; no migration, `migrate` exited 0. Health endpoints green. Browser smoke test passed. Step 5's builder prune listed 1.12 GB reclaimed and the image prune 421 MB; disk at 35%. |
| 2026-12-18 | v1.12.0 | « Coût prévu » is now the sum of the active validated quotes; invoices count only in Facturé, Payé and À payer, and `validated_quote_amount_ttc` left the API (spec `docs/specs/2026-12-18-planned-cost-validated-quotes.md`, which supersedes part of the 2026-11 money model). Devis et factures, Fournisseurs, Documents and Corbeille have denser rows and 25 rows per page (Corbeille gained pagination); Devis et factures sorts by Lot and Statut (PR #61, commit `eb41590`). Also carries the route authentication tests (PRs #57 and #58, commits `08fcee9` and `f3bfaa9`) and the v1.11.5 runbook row (`294b36b`). QA passed before the merge (354 backend and 109 frontend tests); all five CI workflows were green on `eb41590`. Attended `/deploy`, per-command approval waived after the pull. Pre-deploy backup `db-20261218T094944Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db recreated on a newer `postgres:18-alpine` image, caddy kept running; no migration, `migrate` exited 0. Health endpoints green, and the served bundle matched the build. Step 5 reclaimed 1.57 GB of build cache and 436 MB of images; disk at 37%. |
| 2026-12-18 | v1.12.1 | Dependabot updates merged and deployed (PRs #59, #62 and #63, commits `62f5667`, `a0b31a9` and `12fa1b5`). Backend: fastapi 0.168.1, boto3 1.45.0, sentry-sdk 3.1.0, plus the dev tools boto3-stubs 1.44.23 and ruff 0.17.7. Frontend: @tanstack/react-query 5.108.7, lucide-react 1.91.0, vite 8.4.2, oxlint 1.97.0 and @types/node 26.6.12. Also carries the v1.12.0 runbook row (`50c82cd`). Ran as an unattended `/deploy`; all five CI workflows were green on `12fa1b5`. Pre-deploy backup `db-20261218T105952Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green, and the served bundle matched the build. Browser smoke test passed. Step 5 reclaimed 1.39 GB of build cache and 0 B of images; disk at 36%. |
| 2026-12-18 | v1.12.2 | Error events sent to Sentry no longer carry stack-frame local variables (which could hold bearer tokens, cookies and client IPs) or the `Referer` header, and the `security`, `uvicorn.access` and `slowapi` loggers are kept out of events and breadcrumbs; container logs are unchanged (spec `docs/specs/2026-12-18-sentry-credential-scrubbing.md`, PR #64, commit `b93e60d`). Also carries the v1.12.1 runbook row (`aa732d5`). Ran as an unattended `/deploy`; all five CI workflows were green on `b93e60d`. Pre-deploy backup `db-20261218T113758Z.sql.gz.enc`; backend and migrate rebuilt, frontend unchanged (same bundle), db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green. Browser smoke test passed. Step 5 reclaimed 338 MB of build cache and 0 B of images; disk at 36%. |
| 2026-12-19 | v1.13.0 | Devis et factures shows what is inside each Dashboard amount: four clickable amount cards, Type and Statut filters, sums named after the filter, page size under the table. On the Dashboard, the cards link to their rows, « Factures impayées » becomes « Factures à payer » (on-hold invoices included) and « Devis en attente » gets « Voir tout » (spec `docs/specs/2026-12-19-devis-factures-filters-totals.md`, PR #65, commit `d0e2d01`). Ran as an unattended `/deploy`; all five CI workflows were green on `d0e2d01`. Pre-deploy backup `db-20261219T152115Z.sql.gz.enc`; backend, migrate and frontend rebuilt, db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green, and the served bundle matched the build. Step 5 reclaimed 238 MB of build cache and 0 B of images; disk at 37%. |
| 2026-12-23 | v1.14.0 | The first Dashboard chart is now « Coût prévu et facturé par lot »: three side-by-side bars per lot (Coût prévu, Payé, À payer), including lots with a Coût prévu and no invoice yet; it reads the financial summary, so no backend change (PR #67, commit `209835d`). Also ships the es-toolkit 1.54.0 bump (PR #66, commit `5f26081`) and carries the v1.13.0 runbook row (`b334e80`). Ran as an unattended `/deploy`; all five CI workflows were green on `209835d`. Pre-deploy backup `db-20261223T131225Z.sql.gz.enc`; frontend rebuilt, backend, db and caddy kept running; no migration, `migrate` exited 0. Health endpoints green, and the served bundle contains the new chart title. Step 5 reclaimed 332 MB of build cache and 0 B of images; disk at 37%. |

## Production Configuration Review (2026-07-13)

Post-launch review of environment variables, secrets, PostgreSQL, R2, CORS,
HTTPS, Docker, and logging, with a focus on dev/prod separation. Repository
review only; no application or deployment files were changed except this
entry and a broken README link (see below).

### Confirmed correct — no action needed

- **Secrets never committed.** `.env` and `.env.production` are `.gitignore`d
  (`.gitignore:14-16`) and have no history in `git log --all`. `gitleaks`
  runs on every push/PR (`.github/workflows/secret-scan.yml`).
- **CORS.** Dev defaults to localhost-only origins
  (`backend/app/core/settings.py:22-29`); production requires an explicit
  `CORS_ALLOWED_ORIGINS` and fails startup otherwise
  (`validate_production_configuration`, same file, lines 36-66).
- **Production settings validation.** Startup fails clearly if any required
  production secret is missing, `APP_URL` isn't `https://`, or
  `DATABASE_ECHO=true` — no silent fallback to insecure defaults.
- **Docker isolation.** `docker-compose.prod.yml` exposes only Caddy's
  `80`/`443`; `db` and `backend` have no host ports. `db` has a
  `pg_isready` health check, `backend` has an HTTP liveness health check,
  `migrate` runs once and gates `backend` startup. All three use the bounded
  `local` log driver (10 MB × 3), consistent with the daemon-level rotation
  set up in Chunk 3.
- **Image separation.** `backend/Dockerfile` runs as a non-root user with a
  production ASGI command (no dev/reload server). `frontend/Dockerfile` has
  distinct `development`/`build`/`assets` stages; the dev Compose file pins
  `target: development` and the prod Compose file pins `target: assets` —
  the dev and prod images share no runtime code path.
- **Firewall.** UFW allows only SSH/80/443 (Chunk 3); `backend:8000` was
  confirmed unreachable from the public internet (Chunk 4).
- **R2 object keys** use `uuid4` filenames (`backend/app/routers/documents.py:169`),
  so accidental key collisions between environments are not a concern —
  bucket-level separation (below) is what matters.

### Findings

| Severity | Area | Finding | Recommendation |
| --- | --- | --- | --- |
| **High** | Dev/prod separation | **Partially resolved 2026-09-16: Resend now uses a dedicated dev key** (separate sending key on the same account, swapped into the local `.env`); the R2 half below is still open. The local root `.env` held **live, non-sandboxed** R2 and Resend credentials (real access keys, real `RESEND_API_KEY`), not dedicated dev/test ones. `backend/app/services/storage.py` has no environment-prefixing — a bug or accidental script run in local dev could write to, list, or delete objects in whatever bucket that key can reach, and/or send real email through the same Resend account. GitHub Actions already does this correctly (fake `test-bucket`/`test`/`test` credentials in `backend-tests.yml`); local dev does not. | Provision a dedicated dev-tier R2 bucket + a token scoped only to it, and use a Resend sandbox/test key (or a clearly separate low-volume sending identity) for local `.env` **(done 2026-09-16)**. Remaining Resend gap, **accepted 2026-09-16**: dev and prod still send from the same verified subdomain (`contact.luneroka.com`). The root domain is already insulated, and at this project's mail volume a stray bounce is noise rather than damage, so a separate `staging.` subdomain was judged not worth the DNS overhead. Mitigation is procedural and documented in `.env.example`: test mail goes only to a real inbox or to Resend's `delivered@`/`bounced@`/`complained@resend.dev` addresses, never to a made-up address. Revisit if mail-testing volume grows or if another project on the account starts sending in earnest. Separately, confirm on the VPS that `.env.production`'s `R2_BUCKET_NAME` differs from the local `.env`'s `budget-construction-documents` — don't paste the value into chat, just diff/grep on the server per the Chunk 4 lesson learned. |
| **High** | Backups | Off-host encrypted PostgreSQL backups with a tested restore are still not scheduled (carried over from Chunk 6). `README.md` documents the manual `pg_dump` command but nothing runs it automatically. | Highest-priority remaining item before this is fully production-safe — schedule it (cron + off-host target) and record a restore test in the "Disaster Recovery" section below, which is still a placeholder. |
| **Medium** | Logging | `backend/app/main.py:38,42` and `backend/app/db/session.py:17` use bare `print()` for startup/shutdown and dump a raw query result to stdout, instead of the `logging` module used everywhere else (e.g. `main.py:69`). No log-level configuration exists, so verbosity can't be tuned per environment, and `print()` output has no timestamp/module context, which limits the usefulness of the 10 MB × 3 log rotation for postmortems. | Route the lifespan/init-db messages through `logging` at an appropriate level (`info`), and consider a basic `logging.basicConfig` keyed off `APP_ENVIRONMENT`. Not urgent, but cheap to fix. |
| **Low** | Docs | `README.md:39` links to `docs/architecture/deployment_runbook.md`, which doesn't exist — the actual file is `production_deployment_runbook.md`. | Fixed as part of this review (see below). |
| **Low** | Config hygiene | Local `.env`'s `POSTGRES_PASSWORD` and `ACCESS_TOKEN_EXPIRE_MINUTES=10080` (1 week) are dev-only choices that would be weak if ever copied verbatim into `.env.production`. Chunk 4 notes the production `POSTGRES_PASSWORD`/`SECRET_KEY` were independently generated, so this is not currently a live issue. | No action needed now; worth a quick confirmation that production's `ACCESS_TOKEN_EXPIRE_MINUTES` wasn't also copied from the dev value. |
| **Low** | `SECRET_KEY` validation | Production validation only checks `SECRET_KEY` is non-empty, not that it has meaningful length/entropy (`settings.py:41-58`). | Optional: add a minimum-length check (e.g. ≥32 chars) so a short placeholder can't accidentally pass validation in the future. |
| **Informational** | Known open items | `analytics/sql/` duplication (repo root vs `backend/analytics/sql/`, Chunk 4) and `www.batibudget.com` still showing OVH's placeholder page (Chunk 4) remain unresolved from earlier chunks — no change since last recorded. | Carried forward; no new recommendation beyond what's already recorded above. |

### Follow-up (2026-07-13, same day)

Decisions and fixes made after the review above, before moving on to the
next task:

- **Dev/prod R2 & Resend separation (High) — R2 half closed 2026-07-14;
  Resend intentionally not separated.** The project owner decided Resend
  mixing dev/prod emails is acceptable and does not want it separated — that
  part of this item is closed as "won't do," not outstanding. R2 was
  separated: confirmed local dev `.env` was using the exact same bucket
  (`budget-construction-documents`, same account) as production, not just a
  similarly-named one. Created a dedicated `budget-construction-documents-dev`
  bucket and an API token scoped to **only** that bucket, updated local
  `.env` (production untouched). **Lesson learned:** the first token's
  secret was copied truncated (32 chars instead of the expected 64),
  producing a `SignatureDoesNotMatch` error that manifested as a 502 in the
  app — since Cloudflare shows a token secret exactly once, a bad copy
  requires creating a fresh token, not fixing the old one. Also relearned
  mid-fix: `docker compose restart` does **not** reload `env_file` values
  into a running container (it reuses the environment baked in at container
  creation) -- `docker compose up -d` (or `--force-recreate`) is required
  after any `.env` change, matching the exact same class of lesson already
  documented for `Caddyfile` bind-mount changes. Verified with a full
  upload/head/delete round trip directly against the dev bucket via the
  app's own `storage.py` functions, then confirmed again through the real
  app UI.
- **Backup schedule retimed for both users' timezones (2026-07-14).** The
  project owner is in France, the app's user is in Guadeloupe (UTC-4, no
  DST). Backup timing has no correctness/performance reason to avoid usage
  windows -- `pg_dump` takes a consistent MVCC snapshot without blocking
  reads or writes, and the tiny database dumps in well under a second -- but
  moved anyway for peace of mind, at zero cost. `batibudget-db-backup.timer`
  moved from 03:30 to **06:00 UTC** (= 2am Guadeloupe every day of the
  year, since Guadeloupe has no DST) and `batibudget-docs-mirror.timer`
  from 04:15 to **06:45 UTC**, preserving the original 45-minute gap
  between the two jobs. Requires re-copying the updated unit files to
  `/etc/systemd/system/` on the VPS, `daemon-reload`, and restarting both
  timers to recompute their next elapse time (a plain `daemon-reload` alone
  does not do this).
- **Backups (High) — implemented and fully deployed 2026-07-13.** Automated
  encrypted PostgreSQL backups to Cloudflare R2 with retention, plus a tested
  restore path (`scripts/backup_db.sh`, `scripts/restore_db.sh`, systemd
  units under `deploy/systemd/`). Verified end-to-end both locally
  (row-for-row match; wrong-passphrase fails loudly) and on the VPS itself
  (real R2 upload confirmed via `rclone ls`; a restore drill pulling the
  backup back down from R2 matched production row counts exactly).
  `batibudget-db-backup.timer` is enabled, next run 2026-07-14 03:31 UTC.
  **Failure alerting added same day:** any backup failure emails
  `BACKUP_ALERT_EMAIL` via the app's existing Resend config; verified with a
  real accepted alert and a simulated-Resend-outage case that still exits
  non-zero without masking the original error. No further action needed;
  see "Disaster Recovery" above for the full plan.
- **New finding (Low) — local dev `.env` contains real production backup
  credentials — fixed same day.** While testing the alert path,
  `BACKUP_ENCRYPTION_PASSPHRASE` and the real `BACKUP_R2_*` values (matching
  production) were found copied into the local development machine's root
  `.env`. No harm occurred (`rclone` isn't installed on that machine, so no
  network call was possible); the project owner removed the lines from the
  local `.env` immediately after this was flagged. The broader dev/prod R2 &
  Resend credential-separation item (app-level, not backup-specific) remains
  sidelined per the project owner's earlier call.
- **R2 documents bucket lifecycle/retention (open since Chunk 0
  audit) — closed 2026-07-13.** R2 has no native object/bucket versioning
  (verified against current Cloudflare docs/release notes), so the original
  plan to enable versioning + noncurrent-version expiration was not possible
  as such. Substituted `scripts/backup_documents.sh`: a daily one-way
  `rclone copy` (never `sync`, so it never deletes from the destination) of
  the live documents bucket into a dedicated mirror bucket, with retention
  enforced by an R2-native Object Lifecycle Rule on the mirror bucket. See
  "Documents mirror" under Disaster Recovery above for the full design and
  the "New finding" note above for what was double-checked before landing on
  this approach. **VPS setup completed and validated same day:** the
  `budget-construction-documents-backup` bucket, scoped token, and 30-day
  Object Lifecycle Rule were created; `DOCS_BACKUP_R2_*` filled in
  `.env.production`; a real document was uploaded through the live app and
  confirmed present in the mirror bucket after running the script
  (`rclone` log showed `Copied (server-side copy)`, confirming no VPS
  bandwidth/disk is used for the transfer); `batibudget-docs-mirror.timer`
  is enabled (`systemctl list-timers` confirms it alongside the DB backup
  timer, next run 2026-07-14 04:16 UTC). This closes the item.
- **`www.batibudget.com` unresolved redirect (open since Chunk 4) — closed
  2026-07-14.** Diagnosed with `dig`/`curl -v`: the `www` A record still
  pointed at an OVH IP (`213.186.33.5`, the same OVH redirect/parking
  service already identified as broken for `batibudget.fr` in Chunk 5),
  which reset the TLS handshake outright rather than serving anything --
  this is what the project owner saw as the site "crashing." Also, the
  Caddyfile had no site block for this host at all, so even correct DNS
  wouldn't have produced a redirect. **Fix (commit `5189774`):** added
  `www.batibudget.com` to the existing `batibudget.fr`/`www.batibudget.fr`
  redirect site block; validated with `caddy validate` against the real
  `caddy:2-alpine` image before deploying. **DNS fix (project owner, OVH
  dashboard):** removed the OVH web-redirection entry for `www` and pointed
  its A/AAAA records directly at the VPS, same pattern as the `.fr` fix.
  **Deployed** with `docker compose ... up -d --force-recreate caddy` (per
  the Chunk 5 bind-mount-inode lesson -- plain `restart`/`reload` would not
  have picked up the Caddyfile change). Verified end-to-end:
  `https://www.batibudget.com` now returns `301` to `https://batibudget.com/`
  then `200`, with a valid Caddy-issued certificate.
- **Logging (Medium) — fixed.** `backend/app/main.py` and
  `backend/app/db/session.py` no longer use `print()`. `main.py` now calls
  `logging.basicConfig` with level `DEBUG` in non-production and `INFO` in
  production (keyed off `APP_ENVIRONMENT`), and both files log through the
  `logging` module instead.
- **`SECRET_KEY` validation (Low) — fixed.** `validate_production_configuration`
  in `backend/app/core/settings.py` now rejects a production `SECRET_KEY`
  shorter than 32 characters. Verified: a 5-character key raises
  `ValueError` at startup; a 64-character key passes.
- **Config hygiene / `ACCESS_TOKEN_EXPIRE_MINUTES` (Low) — verified, not a bug.**
  Checked directly on the VPS (`grep ACCESS_TOKEN_EXPIRE_MINUTES
  ~/budget_construction/.env.production`): production is set to `30`
  minutes, not copied from the local `.env`'s `10080`. However, 30 minutes
  combined with the current auth model (JWT access token in browser
  `localStorage`, no refresh token, no server-side revocation — see
  `frontend/src/auth/tokenStorage.ts` and `backend/app/routers/auth.py`)
  forces frequent re-logins with no path to a longer session without
  weakening security further. **Decision:** implement a proper refresh-token
  flow (short-lived in-memory access token + rotating httpOnly-cookie
  refresh token, 30-day sliding session, DB-backed revocation and reuse
  detection) to get both a long session and a shorter-lived, revocable
  access token.

  **Implemented same day.** `POST /auth/login` now also issues a rotating
  refresh token as an `httpOnly`/`SameSite=Lax` cookie (`Secure` in
  production only); the JWT access token stays at 30 minutes and is kept
  in-memory on the frontend instead of `localStorage`. New endpoints:
  `POST /auth/refresh` (rotates the refresh token, returns a new access
  token) and `POST /auth/logout` (revokes it). Refresh tokens are opaque
  random values stored hashed (SHA-256) in a new `refresh_tokens` table
  (migration `a1b2c3d4e5f6`), grouped by a `family_id`; reusing an
  already-rotated-out or revoked token revokes the whole family (theft
  signal), and a password reset revokes all of a user's refresh tokens.
  `REFRESH_TOKEN_EXPIRE_DAYS` (default 30) is documented in both env
  examples. Verified: migration applied cleanly against the dev Postgres
  container; full backend suite (186 tests, including 7 new refresh-token
  tests covering rotation, reuse-detection, logout, and password-reset
  revocation) and `ruff check` pass; frontend `tsc -b && vite build`
  passes; manual `curl` smoke test against the running dev stack confirmed
  login sets the cookie, refresh rotates it, reuse revokes the family,
  logout revokes it, and cross-origin CORS/credentials headers
  (`localhost:5173` → `localhost:8000`) are correct. Not verified in an
  actual browser (no browser-automation tool available in this session) —
  recommend a manual click-through of login/idle/refresh/logout before
  relying on this in production.

  **Concurrency bug found and fixed during testing.** The first browser
  test logged the user out on page reload. Root cause: React `StrictMode`
  double-invokes effects in dev, firing two concurrent `POST /auth/refresh`
  calls with the same cookie; the rotation logic used a non-atomic
  read-then-write, so one request's failure tripped reuse-detection and
  revoked the whole family — including the other request's freshly issued
  token. This would also occur in production with two browser tabs sharing
  the cookie, so it was fixed at the root: rotation now claims the token via
  an atomic conditional `UPDATE ... WHERE revoked_at IS NULL`, with a
  10-second reuse grace window (a token reused within 10s of its own
  rotation is treated as a concurrent legitimate request, not theft). A new
  `revoked_reason` column ensures the grace window applies only to
  rotation-revoked tokens — an explicit logout or password reset is never
  silently forgiven. The frontend mount-bootstrap is also `useRef`-guarded
  against StrictMode's double-invoke (defense in depth). Re-verified with a
  live 5×-repeated concurrent-request race against the dev server (all
  succeed, no lockout) and the backend suite is now 187 tests. Total
  auth-related pyright/ruff clean.

- **Dev Dockerfile broke on rebuild (found while testing above) — fixed.**
  Forcing a real dev image rebuild surfaced a latent breakage:
  `backend/Dockerfile` had been reworked into a production-only image during
  Chunk 4 (non-root `USER app`, `--no-dev`, Python under `/app/.uv-python`,
  `fastapi run`), but the dev `docker-compose.yml` reuses that same
  Dockerfile with a `./backend:/app` bind mount, which shadows the managed
  Python and collides with the non-root venv → `Permission denied` on
  `/app/.venv/bin/python3`. It had stayed hidden because the old pre-Chunk-1
  image was still cached and running (hot-reloading bind-mounted source).
  **Fix:** split `backend/Dockerfile` into a `development` stage (full deps,
  root, uv-managed Python under `/root` so the bind mount doesn't shadow it,
  `fastapi dev` with hot reload) and a `production` stage (unchanged from
  before, kept **last** so no-target builds still resolve to it — so
  `docker-compose.prod.yml` is untouched and prod behavior is unchanged).
  `docker-compose.yml` now sets `target: development` on the backend. This
  mirrors the frontend Dockerfile's existing multi-stage pattern.
  **Rebuild note:** the stale `backend_venv` named volume had to be removed
  (`docker volume rm budget_construction_backend_venv`) so it repopulates
  from the new image; `db_data` was left untouched. Verified: dev stack
  rebuilds and starts cleanly, DB data (incl. the refresh-token migration)
  survived, and login/refresh/concurrent-refresh all pass on the rebuilt
  stack. **Production impact:** none at build time (prod still builds the
  `production` stage by default), but the next prod deploy will rebuild from
  this Dockerfile — expected and safe.

## Production Logging & Error Reporting Review (2026-07-14)

Task: verify backend logging and error reporting are sufficient to
investigate unexpected exceptions without relying solely on user reports.

### Findings

- **Unhandled exceptions were already logged** (Starlette re-raises after
  its default handling, so uvicorn's error logger captured a traceback),
  but with two real gaps against the stated goal:
- **High — logs don't survive a deploy.** `docker-compose.prod.yml`'s
  `local` logging driver ties log storage to the specific container
  instance; every `up -d --build` (i.e. every feature deploy) recreates the
  container and discards its prior logs. Effective retention was "since the
  last deploy," not the nominal 10MB×3 window.
- **Medium — no proactive alerting on server errors.** No generic
  `Exception` handler, no notification; a bug would only surface via
  someone manually checking logs or a user reporting it -- the exact thing
  being avoided.
- **Medium — healthcheck noise.** `/health/live` polled every 15s
  (5,760 requests/day) generated constant access-log noise, diluting the
  (already deploy-truncated) log budget.
- **Low — no request correlation ID.**

### Decision

Project owner already runs Sentry for another project. Chosen: Sentry for
exception capture/alerting (persists independent of VPS/deploys, richer
context and dedup than a hand-rolled solution) + the healthcheck log filter
(cheap, orthogonal). Deferred: switching the Docker logging driver to
`journald` for *general* app logs (not just exceptions) -- only worth it if
routine log history (not just errors) needs to survive deploys later.

### Implementation

- `sentry-sdk` added (`backend/pyproject.toml`); `SENTRY_DSN` is an optional
  setting (`app/core/settings.py`) -- unset is a safe no-op, not a hard
  requirement, so a missing DSN never blocks the app from starting.
  `app/core/sentry.py::init_sentry()` calls `sentry_sdk.init()` only when
  a DSN is present, with `traces_sample_rate=0.0` (error capture only, no
  performance tracing for now) and `send_default_pii=False` (user context is
  attached explicitly and deliberately instead, see below).
- `app/main.py`: a generic `@app.exception_handler(Exception)` catches
  anything not already handled by the existing `StarletteHTTPException`/
  `RequestValidationError` handlers (Starlette dispatches by most-specific
  match, so those two are unaffected). It logs with full context, calls
  `sentry_sdk.capture_exception(exc)` explicitly, and returns the app's
  normal structured error body (`internal_server_error`) instead of a raw
  traceback. **Verified via web research before implementing:** Sentry's
  FastAPI/Starlette integration does NOT auto-capture an exception once a
  custom handler intercepts it -- the explicit `capture_exception` call is
  required, not optional.
- `app/dependencies/auth.py::get_current_user` calls
  `sentry_sdk.set_user({'id': ..., 'email': ...})` once a request is
  authenticated, so a captured exception shows which user was affected
  without needing them to report it. No-op when Sentry isn't initialized.
- `HealthCheckAccessLogFilter` (`app/main.py`) drops `/health/live` and
  `/health/ready` from the `uvicorn.access` logger by inspecting
  `record.args[2]` (verified this is the correct uvicorn access-log record
  shape via research before implementing, rather than assuming).
- 6 new tests (`tests/integration/test_error_handling.py`): unhandled
  exception returns a clean structured 500 (not a leaked traceback) and is
  actually sent to `sentry_sdk.capture_exception`; expected `HTTPException`s
  are confirmed to still route to their own handler, not this one (no
  collision); the log filter is tested directly for both excluded and
  included paths plus a defensive malformed-record case.
- **Testing note:** the exception-handler tests needed
  `ASGITransport(..., raise_app_exceptions=False)` -- Starlette's
  `ServerErrorMiddleware` sends the response and then re-raises the
  exception by design (so the ASGI server can still log it), which a real
  uvicorn-served client never sees, but httpx's `ASGITransport` surfaces to
  the test caller by default since there's no server absorbing it.

Full backend suite: 193 passed. `ruff`/`pyright` clean on all touched files.

### VPS deployment (2026-07-14)

A dedicated Sentry project was created for this app (not shared with the
project owner's other project). Before touching production, the DSN was
verified locally by sending a real test exception directly via `sentry_sdk`
from inside the dev backend container -- confirmed received, tagged
`environment: development`. `SENTRY_DSN` was then added to
`.env.production`, and the backend rebuilt (`up -d --build backend`; no
migration needed, this only adds a dependency). `/api/health/live` returned
`{"status":"ok"}` and the container reported healthy. A second test
exception was sent through the actual `init_sentry()` production code path
(not a standalone script) and confirmed received in the Sentry dashboard,
tagged `environment: production`. Closed.

Incidental fix same day: `gitleaks-action@v2` started failing CI
(`.github/workflows/secret-scan.yml`) with "missing gitleaks license" --
not a real secret leak, but the action's anonymous GitHub API call (to
check free-tier eligibility for public repos) hit a rate limit with no
token configured. Fixed by passing `GITHUB_TOKEN: ${{ secrets.GITHUB_TOKEN }}`
to the step; verified the next push's workflow run succeeded.

## Backend Migration CI (2026-07-14)

`.github/workflows/backend-tests.yml` never exercised Alembic -- its test
schema is built by `Base.metadata.create_all()` directly from the current
SQLAlchemy models (`tests/conftest.py`), so all migration files were
untested by CI; the only place `alembic upgrade head` actually ran was the
production `migrate` service, on a real deploy. This isn't hypothetical for
this project: the Chunk 4 deploy already hit a migration-adjacent bug (SQL
file path resolution breaking only inside the Docker build context) that no
test caught, surfacing only at deploy time.

Added `.github/workflows/backend-migrations.yml`: fresh Postgres service,
`alembic upgrade head` against a genuinely empty database, then the existing
pytest suite as a combined health gate. Verified empirically before adding
it (so it wouldn't immediately go red on a pre-existing issue): a from-scratch
`alembic upgrade head` against a throwaway database applies all 43
migrations cleanly, and the full rehearsal sequence (fresh DB -> alembic
upgrade -> pytest) passes end-to-end locally (193 tests).

**Known limitation, accepted deliberately:** pytest's schema is still
rebuilt from the models per test (unchanged), not from the migration run in
the same job -- the per-test isolation the suite relies on needs a fast
reset, and app code commits mid-test so a plain transaction rollback isn't
enough for isolation on its own; running full Alembic history per test
would be far too slow (43 migrations x ~2 resets x 193 tests). The new
job's value is the standalone `alembic upgrade head` step: it catches
migrations that fail to apply at all (syntax, ordering, broken SQL/paths),
which is exactly the class of bug that slipped through before. It does not
catch migrations that apply cleanly but produce a schema subtly different
from what the models assume.
