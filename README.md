# buptime

Lightweight, self-hosted uptime monitoring in [Blood](https://github.com/anomalyco/blood) 0.0.19 — a small homelab-friendly alternative to Uptime Kuma.

One native binary serves a JSON API, a dark blood-themed installable PWA dashboard, public status pages, notification dispatch, and SQLite (WAL) storage. The scheduler runs alongside the HTTP server in structured tasks and probes HTTP(S)/TCP targets with jittered offsets so monitors do not all fire at once.

## Features

- **Monitors**: CRUD for HTTP/HTTPS and TCP monitors with interval, timeout, retries, enable/disable, notes, HTTP method, expected status code, and optional response-body keyword matching.
- **History & uptime**: every probe persists status, latency, HTTP status code, message, and timestamp. Uptime % and latency stats are available for 24h / 7d / 14d ranges. Raw heartbeats are pruned automatically after 14 days by default (configurable).
- **Scheduler**: jittered per-monitor scheduling (up to 20% of the interval, capped at 30s), state machine with retries (`up` → `pending` → `down`, recovery `down` → `up`), and transition alerts.
- **Notifications**: Discord webhooks (with optional embed), ntfy (server URL, topic, access token or basic auth, priority/tags/click/title), and generic JSON/text webhooks (method, headers, body template or default payload). Test-send button, delivery retry, and persisted delivery attempt log. Secrets are masked in API responses and preserved on update.
- **Status pages**: public `/status/<slug>` pages with overall status, per-monitor status, uptime percentages, recent heartbeat bars, and auto-refresh. Configurable from the dashboard (slug, title, description, logo, accent color, visibility, monitor subset and ordering).
- **Auth**: single admin password from `BUPTIME_ADMIN_PASSWORD`, or first-run setup stored as a salted SHA-256 hash in SQLite. HttpOnly SameSite=Lax cookie sessions. Public status pages and health endpoints need no auth.
- **PWA**: installable manifest, service worker app-shell cache (never caches API responses), icons, apple-touch-icon, standalone display, reduced-motion-aware liquid background.
- **Uptime Kuma import**: CLI imports monitors and up to the last N days of heartbeats (default 14) from a Kuma SQLite database without needing Kuma to be running.

## Quickstart

Prerequisites: Blood 0.0.19 and Clang. On CPUs without AVX2 (for example Ivy Bridge Xeon), **always** set `BLOOD_CPU=generic` for every Blood command.

```sh
export BLOOD_CPU=generic
blood check
blood test
blood lint
blood build --release -o buptime
```

Run it:

```sh
export BUPTIME_ADMIN_PASSWORD='choose-a-long-password'
./buptime --host 127.0.0.1 --port 8080 --db buptime.db --ui-dir ui
```

Open <http://127.0.0.1:8080/> and log in. If no `BUPTIME_ADMIN_PASSWORD` is set, the UI offers first-run admin password setup; the password hash is stored in SQLite.

### CLI flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `--port N` | `8080` | listen port |
| `--host ADDR` | `0.0.0.0` | listen IPv4 address |
| `--db PATH` | `buptime.db` | SQLite database path |
| `--ui-dir DIR` | `ui` | directory containing the static UI assets |
| `--retention-days N` | `14` | raw heartbeat retention in days |
| `--version` | | print version |
| `--help` | | print usage |

Environment variables:

- `BUPTIME_ADMIN_PASSWORD` — admin password (takes precedence over the stored password).
- `BUPTIME_RETENTION_DAYS` — initial retention days when `--retention-days` is not passed (default 14). Retention can also be changed from Settings in the UI.

## How it works

- **Probe types**: `http` / `https` (same HTTP client; URL scheme decides TLS) and `tcp`. `http` checks by default that the status is in `200..399`; set `expected_status` to require one code, and `keyword` to require a response-body substring. TLS is provided by Blood's `http` client; note that Blood's TLS/crypto stack is marked pre-alpha/unaudited upstream.
- **Not implemented probe types**: ICMP ping and DNS monitors are not implemented. Unsupported Kuma monitor types are skipped during import.
- **Retries / state machine**: each failed probe increments `consecutive_failures`. While failures are within `retries`, the monitor enters `pending` and the heartbeat is recorded as `pending`. Once failures exceed retries, the monitor becomes `down` and a down alert fires. A successful probe sets `up`; recovery from `down` fires an up alert. Uptime % counts `up` / (`up` + `down`); `pending` probes are shown separately and excluded from the denominator.
- **Jitter**: monitors are scheduled at `interval + jitter`, with deterministic jitter of 0..20% of the interval capped at 30s; new/imported monitors get an initial jittered offset too. Due probes run sequentially in the scheduler task, while the HTTP server runs in another structured task.
- **Storage**: SQLite in WAL mode with `synchronous=NORMAL` and foreign keys enabled via Blood's `sql.sqlite.Open`. Indexes cover monitor due times, heartbeat `(monitor_id, ts DESC)`, and heartbeat `ts`. The scheduler prunes heartbeats older than the retention window on startup and every 5 minutes; `POST /api/maintenance/prune` and Settings offer an immediate prune. Uptime Kuma imports are batched in transactions of 500 heartbeats.

## API overview

All responses are JSON except static UI routes. Admin endpoints require the `buptime_session` cookie; public endpoints are marked public.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/health` | public | service/version health |
| GET | `/api/auth/status` | public | `{authenticated, needs_setup, auth_mode}` |
| POST | `/api/auth/login` | public | `{password}` → sets session cookie |
| POST | `/api/auth/setup` | public (only when unconfigured) | first-run `{password}` and login |
| POST | `/api/auth/logout` | public | clears session cookie |
| GET | `/api/public/status/:slug` | public | status page + monitor summaries, stats, recent bars |
| GET | `/status/:slug` (also `/s/:slug`) | public | PWA page shell that renders the public status page |
| GET | `/api/monitors` | admin | monitors with 24h/7d/14d stats |
| POST | `/api/monitors` | admin | create monitor |
| GET | `/api/monitors/:id` | admin | monitor detail, stats, linked notification channels |
| PUT/PATCH | `/api/monitors/:id` | admin | update monitor (partial updates supported) |
| DELETE | `/api/monitors/:id` | admin | delete monitor and heartbeats |
| POST | `/api/monitors/:id/check` | admin | schedule an immediate check |
| GET | `/api/monitors/:id/heartbeats?range=24h|7d|14d&limit=N` | admin | recent heartbeats (ascending) |
| GET | `/api/monitors/:id/stats?range=...` | admin | uptime/latency stats |
| GET | `/api/monitors/:id/notifications` | admin | linked channels and triggers |
| PUT | `/api/monitors/:id/notifications` | admin | replace linked channels `{channels:[{channel_id,on_down,on_up}]}` |
| GET | `/api/notifications` | admin | channels with redacted configs |
| POST | `/api/notifications` | admin | create channel |
| GET/PUT/DELETE | `/api/notifications/:id` | admin | inspect/update/delete channel |
| POST | `/api/notifications/:id/test` | admin | send a test notification and log it |
| GET | `/api/notifications/events?limit=N` | admin | recent delivery attempts/errors |
| GET | `/api/status-pages` | admin | list status pages |
| POST | `/api/status-pages` | admin | create status page |
| GET/PUT/DELETE | `/api/status-pages/:id` | admin | inspect/update/delete status page |
| GET | `/api/settings` | admin | retention, auth mode, version |
| PUT | `/api/settings` | admin | update `retention_days` |
| POST | `/api/maintenance/prune` | admin | prune heartbeats immediately |

### Monitor fields

`name`, `kind` (`http` | `https` | `tcp`), `target` (URL for HTTP(S), hostname/IP for TCP), `port` (TCP), `interval_sec` (5..86400), `timeout_ms` (200..60000), `retries` (0..10), `enabled`, `method` (`GET` | `HEAD` | `POST`), `expected_status` (0 = any 2xx/3xx, or 100..599), `keyword`, `notes`. Response objects add `last_status`, `last_latency_ms`, `last_checked_at`, `consecutive_failures`, `next_check_at`, timestamps, and nested stats.

### Notification channel configs

Secrets are returned as `••••••••` in API responses. Sending the mask back (or omitting the field) preserves the stored secret; sending a new value replaces it.

- **`discord`**: `webhook_url` (required, secret), `username`, `avatar_url`, `message` (template, optional), `embed` (boolean). Placeholders: `{{event}}`, `{{monitor}}`, `{{monitor_id}}`, `{{status}}`, `{{message}}`, `{{latency_ms}}`, `{{timestamp}}`, `{{text}}`.
- **`ntfy`**: `server_url` (default `https://ntfy.sh`), `topic` (required), `token` (secret, sent as Bearer), `username` + `password` (secret; Basic auth), `priority` (1..5), `tags`, `click`, `title` (template). Posts plain text to `<server_url>/<topic>`.
- **`webhook`**: `url` (required, secret/masked), `method` (`POST` | `PUT` | `PATCH` | `GET`), `headers` (object; header values for authorization/token/secret/password/cookie/auth/api-key names are masked), `body_template` (optional; placeholders as above), `content_type` (optional). With no template the default payload is JSON containing `event`, `monitor`, `monitor_id`, `status`, `message`, `latency_ms`, `timestamp`, and `text`.

Notification delivery retries once after 250ms, logs each attempt to `notification_events` (never logging webhook URLs or tokens), and exposes recent events in the Notifications view.

## Uptime Kuma import

Stop Uptime Kuma (or point at a copy of its database) and run:

```sh
./buptime import-kuma /path/to/kuma.db --days 14 --db buptime.db
```

- `<kuma.db>` is required; `--days` defaults to `14`; `--db` defaults to `buptime.db`.
- The importer opens the Kuma database with SQLite, inspects `monitor` and `heartbeat` tables via `PRAGMA table_info`, and projects only the columns that exist (missing columns become empty strings), so it tolerates schema variations and newer/older Kuma column sets.
- **Monitor mapping**: Kuma `http`, `https`, `keyword` and `json-query` map to buptime `http`; Kuma `tcp`/`port` map to `tcp`. Other types (`ping`, `dns`, `docker`, `push`, etc.) are skipped and counted. Name, URL/host+port, interval, maxretries, active state, method, accepted status code (single code or default 2xx/3xx), keyword (non-JSON), timeout (heuristic seconds→ms), notes/description are best-effort mapped. Notes get an `[Imported from Uptime Kuma]` suffix.
- **Heartbeat mapping**: status `1` → `up`, `0` → `down`, `2`/`3` → `pending`; `ping` → latency ms; `msg` → message; `time` accepts unix seconds, unix milliseconds, or Kuma UTC text (`YYYY-MM-DD HH:MM:SS[.sss]`). Only heartbeats in the last `--days` window are imported. Destination heartbeats older than that window are pruned.
- Existing monitors with the same `(name, kind, target)` are reused instead of duplicated. Destination monitors get their state/last-checked timestamp from the latest imported heartbeat.
- **Not imported**: Kuma notifications, users, tags, maintenance windows, status pages, or unsupported monitor types. Re-running the importer reuses monitors but will insert duplicate heartbeats, so prefer a fresh destination database or run it once.

## PWA and visual design

The UI is plain HTML/CSS/JS with no CDN, no external fonts, and no build step:

- Dark oxblood/crimson palette with glassy layered panels, glossy blood-drop brand mark, and CSS-only animated plasma blobs that respect `prefers-reduced-motion`.
- Installable PWA: `manifest.webmanifest`, service worker app-shell caching with offline shell fallback; `/api/*` responses are never cached.
- Views: login/first-run setup, dashboard with summary + monitor cards, monitor create/edit modal, monitor detail with SVG latency chart and heartbeat table, notifications channels + delivery log, status page editor, settings, and the public status viewer.
- All user-supplied text is HTML-escaped before rendering; inputs are validated server-side.
- Icons are generated locally in `ui/icons/` (192/512/apple-touch + maskable 512) plus `favicon.svg`.

## Deployment notes (homelab / Traefik)

`deploy/buptime.service` is a sample systemd unit. Put the binary, `ui/`, and a writable data directory in place, then run behind Traefik on HTTPS for full PWA installability:

```sh
# Example: binary + UI in /opt/buptime, DB in /var/lib/buptime
sudo useradd --system --home /var/lib/buptime --shell /usr/sbin/nologin buptime
sudo mkdir -p /opt/buptime /var/lib/buptime
sudo cp buptime /opt/buptime/ && sudo cp -r ui /opt/buptime/
sudo chown -R buptime:buptime /var/lib/buptime
# edit deploy/buptime.service with your password and paths, then:
sudo cp deploy/buptime.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now buptime
```

Example Traefik dynamic labels (Docker or file provider equivalent):

```yaml
http:
  routers:
    buptime:
      rule: "Host(`status.example.com`)"
      service: buptime
      tls:
        certResolver: letsencrypt
  services:
    buptime:
      loadBalancer:
        servers:
          - url: "http://127.0.0.1:8080"
```

The service binds `127.0.0.1` in the sample unit so only Traefik reaches it. The public status pages are at `https://status.example.com/status/<slug>`.

## Development

Layout:

```
main.blood            CLI, root wiring, HTTP server task, scheduler task
types.blood           structs and small pure helpers
store.blood           SQLite schema and queries (WAL, heartbeats, channels, pages)
auth.blood            password hashing, sessions, cookies
probe.blood           HTTP(S) and TCP probes with safe error formatting
notify.blood          channel config validation/redaction and Discord/ntfy/webhook delivery
scheduler.blood       jittered scheduler, retry/state transitions, retention pruning
api.blood             API router, auth enforcement, static file serving
import_kuma.blood     Uptime Kuma schema-tolerant importer
tests.blood           8 Blood unit tests (mapping, import, stats/pruning, masking, jitter)
ui/                   PWA HTML/CSS/JS, manifest, service worker, icons
deploy/               sample systemd unit
```

Commands:

```sh
export BLOOD_CPU=generic
blood check
blood test
blood lint
blood build --release -o buptime
```

### End-to-end smoke checklist

Automated verification during development used a local mock HTTP receiver:

1. `curl` login, wrong-password 401, unauthenticated admin 401, authenticated `/api/monitors`.
2. Create an HTTP monitor targeting a local mock server; wait for the scheduler; verify `/api/monitors/1`, `/api/monitors/1/heartbeats`, and `/api/monitors/1/stats`.
3. Create Discord/ntfy/webhook channels pointing at the local mock; verify redacted configs, test sends, delivery log events, and secret preservation on update.
4. Stop the mock to transition `up → pending → down` and restart it for `down → up`; verify alert events and `ok: true` deliveries for recovery.
5. Create a status page and fetch `/api/public/status/<slug>` without cookies; verify public HTML shell at `/status/<slug>`.
6. Test `import-kuma` against a synthetic Kuma SQLite database and inspect imported monitors/heartbeats/old-pruning.

## Known limitations & next steps

- No ICMP ping or DNS probe types yet; HTTP(S) and TCP only.
- Scheduler probes run sequentially per tick; a very slow probe delays other due probes in that tick (jitter still prevents thundering herds). A bounded parallel per-probe task pool would be a straightforward next step.
- TLS uses Blood's pre-alpha/unaudited `pkg/http` client and system trust roots; HTTP is supported reliably. No custom CA/insecure-skip-verify option per monitor yet.
- Single admin user and in-DB sessions; no multi-user RBAC or password change endpoint (set a new password via `BUPTIME_ADMIN_PASSWORD` or remove the DB hash).
- No heartbeat rollups/aggregates: raw heartbeats are kept for the retention window (default 14 days) and older rows are deleted. Uptime Kuma import does not import notifications/status pages and may duplicate heartbeats on repeated runs.
- Webhook/Discord/ntfy notifications retry once; no exponential backoff queue or dead-letter worker beyond the persisted delivery log.
- No CSV/JSON export endpoint (the SQLite DB is directly portable).
