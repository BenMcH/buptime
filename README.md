# buptime

[![CI](https://github.com/BenMcH/buptime/actions/workflows/ci.yml/badge.svg)](https://github.com/BenMcH/buptime/actions/workflows/ci.yml)

Lightweight, self-hosted uptime monitoring in [Blood](https://github.com/anomalyco/blood) 0.0.25 — a small homelab-friendly alternative to Uptime Kuma.

One native binary serves a JSON API, a dark blood-themed installable PWA dashboard, public status pages, notification dispatch, and SQLite (WAL) storage. The scheduler runs alongside the HTTP server in structured tasks and dispatches HTTP(S), TCP, ICMP ping and DNS probes to a bounded background worker pool with jittered offsets so monitors refresh concurrently without all firing at once. Push monitors accept authenticated heartbeats from scheduled jobs instead of probing the network. HTTPS probes also monitor the configured endpoint's leaf TLS certificate expiry with configurable warning thresholds and deduplicated alerts.

## Features

- **Monitors**: CRUD for HTTP/HTTPS, TCP, ICMP `ping`, `dns`, `group`, and dead-man's-switch `push` monitors with interval, timeout, retries, enable/disable, notes, HTTP method/expected status/keyword, optional arbitrary request headers (including a single `Host` override), DNS record type/resolver/expected answer, push grace periods, and ping targets. Group monitors aggregate selected existing monitors (and nested groups) without re-probing: down if any member is down, up only when all are healthy, with transition alerts using existing notification links. Push monitors accept authenticated heartbeats at a public per-monitor URL, mark missed heartbeats down with the normal incident/alert machinery, and recover on the next valid heartbeat.
- **Certificate expiry**: every HTTPS target automatically records its leaf certificate `not_after`, computes `valid` / `warning` / `expired` / `unavailable` state and days remaining, and alerts through existing notification links. Per-monitor `cert_warn_days` (default `14`, `0..3650`) controls the warning threshold (`0` disables pre-expiry warnings while expired certificates still alert). Warning and expiry alerts are deduplicated, reset when the certificate is renewed beyond the threshold, and include only safe days/date text. Unreachable HTTPS probes keep the last known certificate timestamp and alert state; expired certificates still report their real expiry in both the admin API and monitor detail UI, and public status pages expose only derived state/days remaining.
- **History, latency percentiles & analytics**: every probe persists status, latency, HTTP status code, message, and timestamp. Uptime %, latency stats, p50/p90/p95/p99 percentiles, failure/pending rates, outage and downtime summaries, and the slowest recent checks are available for 24h / 7d / 14d ranges (and the stats endpoint also accepts 30d). Missing values are explicit (`null` / `—`) instead of fabricated zeros, and pending checks are excluded from uptime and latency. Raw heartbeats are pruned automatically after 14 days by default (configurable).
- **Scheduler**: jittered per-monitor scheduling (up to 20% of the interval, capped at 30s), a bounded background probe worker pool (16 concurrent network probes by default) while one scheduler thread owns SQLite writes, state machine with retries (`up` → `pending` → `down`, recovery `down` → `up`), and transition alerts.
- **Opt-in public-only networking**: set `BUPTIME_PUBLIC_ONLY=1` to reject outbound probes and notification deliveries whose target host or resolved address is non-public (loopback, RFC 6890 private/reserved ranges, malformed or mixed DNS answers). Defaults are unchanged when unset.
- **Notifications**: Discord webhooks (with optional embed), ntfy (server URL, topic, access token or basic auth, priority/tags/click/title), and generic JSON/text webhooks (method, headers, body template or default payload). Test-send button, delivery retry, and persisted delivery attempt log. Secrets are masked in API responses and preserved on update.
- **Status pages**: public `/status/<slug>` pages with a live overall status hero, weighted 24h uptime and average response summaries, per-monitor status cards with 24h/7d/14d uptime, average latency, 90 UTC days of availability with keyboard and touch details, group member context, and persisted incidents. Pages auto-refresh every 30s, apply the configured accent color to the page glow/branding, and set a per-page meta description. Configurable from the dashboard (slug, title, description, logo, accent color, visibility, monitor subset and ordering).
- **Auth**: single admin password from `BUPTIME_ADMIN_PASSWORD`, or first-run setup stored as a salted SHA-256 hash in SQLite. HttpOnly SameSite=Lax cookie sessions. Public status pages and health endpoints need no auth.
- **PWA**: installable manifest, versioned service worker app-shell cache with network-first updates and offline shell fallback (never caches API responses), icons, apple-touch-icon, standalone display, URL-driven views/modals for native back/forward/reload behavior, and a reduced-motion-aware liquid background.
- **Uptime Kuma import**: CLI imports monitors and up to the last N days of heartbeats (default 14) from a Kuma SQLite database without needing Kuma to be running.
- **Backup and restore**: `buptime backup` captures a consistent logical snapshot of every application table (including IDs/sequences, monitors, history/rollups, incidents, settings, channels and secrets) into one standalone SQLite database while the service is running and writing in WAL mode. `buptime restore` validates the backup before touching the target, migrates older schemas on a staging copy, requires `--force` for non-empty targets, writes a complete pre-restore safety copy, refuses while a buptime service holds the database lock, cleans stale WAL/SHM sidecars and atomically swaps the restored database into place.

## Upgrading to 0.7.0

Before upgrading, create a standalone backup with `./buptime backup buptime-before-upgrade.db --db buptime.db`. The backup is safe while buptime is running and writing in WAL mode. Upgrade the binary and `ui/` assets together (the published container includes both). If you need to roll back, stop buptime and run `./buptime restore buptime-before-upgrade.db --db buptime.db --force`; restore validates the file on a staging copy, migrates older schemas when needed, writes a pre-restore safety copy and atomically replaces the database. 0.7.0 has no database schema changes.

- **Stabilized PWA UI**: the frontend is now a React 19 + TypeScript application built with Vite from `web/` into the static `ui/` assets (service worker cache `buptime-shell-v13`). State-driven keyed rendering replaces manual DOM morphing, so background polling no longer clobbers focused inputs, form drafts or open modals. Save buttons lock against double submits, late responses are ignored after dismissal, modals are isolated from refreshes, route-backed modals and back/forward navigation keep scroll state, and optimistic deletes roll back cleanly on error.
- **Build changes**: UI source and dependencies live in `web/`, `package.json`, and `package-lock.json`; rebuild with `npm ci && npm run build` after UI edits. The Docker image builds the UI in a Node 22 stage before assembling the runtime. Runtime deployments still serve only the built `ui/` directory and need no Node at runtime.
- **Included 0.5 changes**: if upgrading from 0.4 or earlier, startup applies the 0.5 additive monitor migrations (`push_grace_sec`, `push_token`, `push_last_heartbeat_at`, partial push-token index, `cert_not_after`, `cert_warn_days`, `cert_alert_state`) and the server creates the advisory `<db>.lock` used by restore. Latency percentiles/analytics, push monitors, certificate-expiry monitoring, and backup/restore workflows remain available.

## Screenshots

Captured from a local demo instance with synthetic monitors, heartbeats, and placeholder notification endpoints (no real tokens or secrets).

### Dashboard

![buptime dashboard with monitor statuses and recent health](docs/screenshots/dashboard-desktop-v0.4.png)

### Monitor detail

![Monitor detail with latency chart, stats and heartbeat table](docs/screenshots/monitor-detail-v0.4.png)

### Notifications

![Notification channels and recent delivery attempts](docs/screenshots/notifications-v0.4.png)

### Status pages editor

![Status page editor](docs/screenshots/status-pages-v0.4.png)

### Public status page

![Public status page with overall status, summary tiles, service cards, heartbeat bars and recent incidents](docs/screenshots/public-status-v0.4.png)

### Mobile dashboard

![Responsive mobile dashboard](docs/screenshots/dashboard-mobile-v0.4.png)

## Quickstart

Prerequisites: Blood 0.0.25, Clang 16+, and Node.js 22+ for building the web UI. Official Blood 0.0.25 compiler archives require an Intel Haswell or AMD Zen CPU or newer (AVX2); on older CPUs (for example Ivy Bridge Xeon), use a generic Blood 0.0.25 build and `BLOOD_CPU=generic` for every Blood command. This host already exports `BLOOD_CPU=generic` globally, so the commands below work as-is; export it manually only in environments that do not inherit the host environment (for example CI or Docker).

```sh
# Already exported globally on this host; keep only for other hosts/CI.
export BLOOD_CPU=generic
blood check
blood test
blood lint
blood build --release -o buptime
# Rebuild the React/TypeScript PWA into ui/ after UI changes:
npm ci && npm run build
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
- `BUPTIME_PUBLIC_ONLY` — opt-in public-only outbound networking (default disabled). `1`, `true`, `yes`, `on` (and any unrecognized non-empty value, fail closed) enable it; unset, empty, `0`, `false`, `no`, `off` keep the permissive default. Applies to all monitor probes (HTTP/HTTPS including `Host` overrides, separate certificate checks, TCP, ping native and `/bin/ping` fallback, DNS resolver traffic) and all notification/test deliveries. See "Public-only network mode" below.

### CLI commands

| Command | Meaning |
| --- | --- |
| `buptime import-kuma <kuma.db> [--days 14] [--db buptime.db]` | import monitors/heartbeats from Uptime Kuma |
| `buptime backup <output.db> [--db source.db] [--force]` | write a consistent standalone SQLite backup (works while running) |
| `buptime restore <backup.db> [--db target.db] [--force]` | validate/migrate a backup and atomically replace the target database |
| `buptime --help` / `buptime <command> --help` | usage for the server and each command |

## Backup, restore and upgrades

### Backup

```sh
./buptime backup buptime-backup.db --db buptime.db
# Replace an existing backup file explicitly:
./buptime backup /backups/buptime-$(date +%Y%m%d).db --db buptime.db --force
```

- `backup` can run while the buptime server and scheduler are active and writing in SQLite WAL mode. It opens a pinned deferred read transaction, reads a consistent point-in-time snapshot of every application table (`settings`, `sessions`, `monitors`, `monitor_group_members`, `heartbeats`, `notification_channels`, `monitor_notifications`, `notification_events`, `notification_outbox`, `maintenance_windows`, `status_pages`, `status_page_monitors`, `heartbeat_rollups`, `daily_availability`, `alert_silences`, `incidents`, `monitor_policies`, `monitor_alert_state`, and `incident_escalations`), and preserves `sqlite_sequence` values so AUTOINCREMENT IDs do not collide after restore.
- The backup is written to a unique temporary file beside the output, initialized with the current schema, indexes and triggers (migrating/backfilling if the source is an older schema), validated with `PRAGMA integrity_check` and `PRAGMA foreign_key_check`, checkpointed and finalized in rollback-journal mode as a single complete SQLite file (no `-wal`/`-shm` sidecar is required). The finished file is atomically renamed into place; an existing output path requires `--force`. Any failure removes only temporary files and leaves the existing output untouched.
- `backup` holds the snapshot in memory while writing (see Known limitations), and `--db` defaults to `buptime.db`.

### Restore

```sh
# Stop buptime first; restore refuses while the service holds <target>.lock.
sudo systemctl stop buptime
./buptime restore buptime-backup.db --db buptime.db --force
sudo systemctl start buptime
```

- Restore validates the supplied file before touching the target database: file exists and is a regular, non-empty SQLite file; required buptime tables/columns are present; `PRAGMA integrity_check` is `ok`; and `PRAGMA foreign_key_check` reports no violations. Missing, non-SQLite, corrupt or non-buptime files fail with a clear error and leave the target unchanged.
- Validation and schema migration run on a temporary staging copy in the target directory, never on the supplied backup. Older backups gain missing tables, columns, indexes and triggers via the normal startup migrations (`init_schema`), including backfills of hourly rollups, daily availability and missing incidents from retained data. Current-schema backups skip backfills so every table, row and sequence value round-trips exactly.
- A running buptime service holds an advisory exclusive lock on `<db>.lock`; restore checks that lock and refuses while it is held. Stop the service before restoring (and note an older/foreign process not holding this lock is not detected; always stop buptime first).
- Restoring over an existing non-empty target requires explicit `--force`; without it restore fails safely and changes nothing. With `--force`, the existing target is checkpointed, a complete standalone safety copy is written beside it as `<db>.pre-restore-<unix>` (a numeric suffix is added if that path exists), stale target `-wal`/`-shm`/`-journal` sidecars are removed, and the validated staging database is atomically renamed over the target. Any failure before the final rename leaves the existing target intact and keeps the safety copy.
- Restore replaces the entire database; it does not merge rows or selectively import. Restored backups keep all secrets intact in storage; notification channel redaction and public-status omission still happen only when serializing API responses.
- A successful restore prints the row count and safety-copy path. The safety copy is itself a complete buptime backup and can be restored the same way. Restore never modifies the backup file passed to it.

### Secrets and backup handling

Backups and pre-restore safety copies are **sensitive** and contain raw SQLite data, including everything shown masked in the UI/API:

- notification channel configs with Discord webhook URLs, ntfy tokens/passwords, generic webhook URLs and custom headers (including authorization/token/cookie/API-key headers);
- HTTPS monitor request headers (for example `Authorization` and `Host` overrides) and push monitor tokens/heartbeat URLs;
- the admin password salt and hash in `settings`, active session token hashes in `sessions`;
- private incident notes, resolutions, silences and maintenance details, plus delivery errors/outbox payloads and status page settings.

The `••••••••` masking in `/api/notifications` and omission from public status endpoints only apply at API display time; the database, backups and safety copies store the real values so alerts and restored admin pages keep working. Restrict backup files and their directory permissions (for example `chmod 600`/`umask 077`), store them encrypted or on access-controlled media, avoid attaching them to tickets/chat, and delete old safety copies deliberately. Never serve the SQLite file or backups from the web root.

### Upgrading from earlier versions

1. Run `./buptime backup buptime-before-upgrade.db --db buptime.db` (online or stopped).
2. Replace the binary and `ui/` together, then start buptime; startup applies additive `ALTER TABLE`/table/trigger migrations and backfills as described in the release notes above.
3. To roll back, stop buptime and run `./buptime restore buptime-before-upgrade.db --db buptime.db --force`. If you restore a backup made by an older schema directly, restore migrates a staging copy before swapping it in.

## Docker

Prebuilt `linux/amd64` images are published to GitHub Container Registry:

- `ghcr.io/benmch/buptime:0.7.0` (also tagged `0.7` and `latest`)

The image is a minimal `scratch` container (roughly 10 MB uncompressed) containing the app binary, glibc runtime libraries, NSS DNS/files modules, CA certificates, the `ui/` PWA assets built from `web/` in a Node 22 stage, and a tiny entrypoint that preserves `CAP_NET_RAW` for non-root ICMP ping. It runs as non-root UID `65532`, stores SQLite data in `/data`, and exposes port `8080`.

### Docker run

```sh
docker run -d --name buptime --restart unless-stopped \
  -p 8080:8080 \
  -v buptime-data:/data \
  -e BUPTIME_ADMIN_PASSWORD='choose-a-long-password' \
  --cap-add=NET_RAW \
  ghcr.io/benmch/buptime:0.7.0
```

Open <http://127.0.0.1:8080/>.

### Docker Compose

Edit `BUPTIME_ADMIN_PASSWORD` in `docker-compose.yml` (or override it) and start:

```sh
docker compose up -d
```

The compose file uses the named volume `buptime-data` for `/data`, publishes port `8080`, sets `restart: unless-stopped`, and adds `cap_add: [NET_RAW]`.

### Container notes

- **Environment**: `BUPTIME_ADMIN_PASSWORD` (admin password; first-run setup is also supported), `BUPTIME_RETENTION_DAYS` (default `14`), `BUPTIME_PUBLIC_ONLY` (opt-in public-only outbound networking, default disabled).
- **Volume**: `/data` holds `buptime.db` (SQLite WAL database) and the running service lock `buptime.db.lock`; backups and `<db>.pre-restore-<unix>` safety copies are also written wherever you point the CLI. Mount a volume there to persist monitors, heartbeats, sessions, notifications, status pages, and settings.
- **Flags**: the default command is `--host 0.0.0.0 --port 8080 --db /data/buptime.db --ui-dir /app/ui`; pass extra flags after the image name to override.
- **DNS**: with a blank `dns_server`, DNS monitors read the container's `/etc/resolv.conf`. `/etc/hosts` and `/etc/resolv.conf` are provided by Docker at runtime; the image includes glibc's `libnss_dns`/`libnss_files` modules and `/etc/nsswitch.conf`.
- **HTTPS**: the image includes the Ubuntu CA bundle at `/etc/ssl/certs/ca-certificates.crt` (with `/etc/ssl/cert.pem` and `/etc/ssl/ca-bundle.pem` symlinks), so HTTPS monitors validate public certificates.
- **ICMP ping**: the scratch image has no `/bin/ping`. Native raw IPv4 ICMP needs `CAP_NET_RAW`; run with `--cap-add=NET_RAW` (or compose `cap_add: [NET_RAW]`). The non-root entrypoint carries `cap_net_raw+p` and promotes it to an ambient capability when the runtime's bounding set allows it. Docker includes `NET_RAW` by default, and compose adds it explicitly. If all capabilities are dropped (for example `--cap-drop=ALL` without re-adding `--cap-add=NET_RAW`), the container still starts but ping monitors fail with `ping unavailable` (on images with an iputils `/bin/ping` present this surfaces as `permission denied`).
- **Platform**: currently published as `linux/amd64` only.
- **Build locally**: `docker build -t buptime:local .` installs the pinned official Blood 0.0.25 toolchain (SHA-256 verified) in an Ubuntu 24.04 builder, builds with `BLOOD_CPU=generic` and `--release --opt z --lto full`, then copies only the runtime files into `scratch`. The official builder toolchain needs an AVX2-capable host (Haswell/Zen or newer); the output binary is generic. The build needs network access to GitHub for the toolchain and locked Blood dependencies.

### Docker backup and restore

The `scratch` image has no shell, but the entrypoint forwards arguments to `buptime`, so run a one-off container from the same image against the same `/data` volume. Ensure the host backup directory is writable by container UID `65532` (or copy through a writable named volume). A backup may run while the service container is live:

```sh
mkdir -p backups
# Online consistent backup from a one-off container sharing the volume:
docker run --rm \
  -v buptime-data:/data \
  -v "$PWD/backups:/backup" \
  ghcr.io/benmch/buptime:0.7.0 \
  backup /backup/buptime-backup.db --db /data/buptime.db

# Restore: stop the running service first. restore refuses while it holds /data/buptime.db.lock.
docker compose stop buptime
docker run --rm \
  -v buptime-data:/data \
  -v "$PWD/backups:/backup" \
  ghcr.io/benmch/buptime:0.7.0 \
  restore /backup/buptime-backup.db --db /data/buptime.db --force
docker compose start buptime
```

Treat the mounted backup directory as sensitive: backups contain raw channel/webhook secrets, push tokens, request headers, session hashes and the admin password hash. For Compose deployments, `docker compose stop buptime`/`start buptime` (or the container name `buptime`) stops and restarts the service around restore.

## CI and releases

- `.github/workflows/ci.yml` runs on pushes and pull requests: `blood pkg fetch`, UI `npm ci`/typecheck/build with a clean `ui/` diff check, `blood check`, `blood test`, `blood lint`, an optimized release build, a Docker image build (including the Node UI build stage), and a container smoke test covering `/api/health`, PWA assets/deep-link shells, login, and HTTP/HTTPS/TCP/ping/DNS monitors (plus a no-`NET_RAW` ping degradation check).
- `.github/workflows/release.yml` runs on `v*` tags: builds and checksums `buptime-linux-x86_64`, builds and pushes `ghcr.io/benmch/buptime` with semver (`0.7.0`), minor (`0.7`) and `latest` tags, smoke-tests the pushed digest, and creates a GitHub Release with the binary and checksum.

Releases: <https://github.com/BenMcH/buptime/releases> · Container package: <https://github.com/BenMcH/buptime/pkgs/container/buptime>

## How it works

- **Probe types**:
  - `http` / `https`: same HTTP client; URL scheme decides TLS (any `http`/`https` monitor whose target starts with `https://` is treated as HTTPS and gets certificate monitoring automatically; there is no separate opt-in flag). `http` checks by default that the status is in `200..399`; set `expected_status` to require one code, and `keyword` to require a response-body substring. TLS is provided by Blood's `http` client; note that Blood's TLS/crypto stack is marked pre-alpha/unaudited upstream. For every HTTPS target, the probe also performs a separate verified TLS 1.3 handshake bounded by `timeout_ms` and records the leaf certificate `not_after` (Unix seconds). Connection and SNI/certificate verification use the configured URL host exactly like the HTTP request, including when a `Host` override header is configured. If the certificate is expired, the normal HTTP probe fails with the safe message `TLS error: certificate expired`, while the certificate handshake still reports the leaf's real `not_after` by retrying validation at bounded earlier timestamps inside the certificate validity window (chain, hostname and signature checks remain enforced); if no valid timestamp window can be reached within the timeout, expiry stays unavailable. Unreachable, DNS-failure or timeout checks do not crash and preserve the monitor's last known `cert_not_after` and alert dedup state. Optional request `headers` are validated against CRLF/control injection and unsafe framing/connection names (`Content-Length`, `Transfer-Encoding`, `Connection`, `Keep-Alive`, `Proxy-Connection`, `Upgrade`, `TE`, `Trailer`, `Expect`), capped at 64 headers / 32 KiB total, and sent on every probe. A single `Host` header overrides the wire `Host` request header while the TCP connection, URL path/query, and HTTPS SNI/certificate verification still use the configured URL host; the custom request writer emits exactly one `Host` line. Other custom headers are sent through Blood's HTTP client. Redirect responses are not followed (existing behavior), so configured headers are never replayed to another origin. Request header values are stored for monitoring and returned on authenticated admin monitor endpoints, but are omitted from public status responses, probe error/log messages, and notifications.
  - `tcp`: opens a TCP connection to `target:port`.
  - `ping`: sends one ICMP echo request to `target` (hostname or IPv4/IPv6 literal) and records round-trip latency. It first tries a native raw IPv4 ICMP socket (requires `CAP_NET_RAW` or a permitted ICMP socket); when the raw socket is denied, the target is IPv6, or native setup fails, it falls back to `/bin/ping` (`iputils`). Ping output parsing handles `time=0.119 ms` and `time<1ms`; failures persist safe messages such as `request timed out`, `host unreachable`, `permission denied`, `could not resolve target`, or `ping unavailable`.
  - `dns`: builds a DNS wire query and sends it over UDP to a resolver, then parses the response header and answers in Blood. Supported `dns_type` values are `A`, `AAAA`, `CNAME`, `MX`, `TXT`, `NS`, `PTR` (default `A`). `dns_server` may be `IP`, `hostname`, `IP:port`, or `[IPv6]:port`; when blank, the first `nameserver` in `/etc/resolv.conf` is used (port 53). A probe is `up` when `rcode == 0` and at least one answer is decoded; optional `keyword` is matched as a case-insensitive substring against the decoded answers. Safe errors include `request timed out`, `NXDOMAIN (domain not found)`, `SERVFAIL (server failure)`, `REFUSED (query refused)`, `no DNS answers`, `invalid DNS server`, and `malformed DNS response`.
  - `group`: aggregates the persisted `last_status` of selected monitors (including other groups) without running any member probes. The scheduler still periodically evaluates enabled groups when due using the group's own `interval_sec`/jitter, and also promptly propagates committed member/group status transitions to enabled parent groups and ancestors so outages shorter than a group interval are not missed. Affected groups are evaluated child-first in topological order; disabled groups are skipped and act as propagation barriers, including on edits and deletes. Each evaluation persists a group heartbeat and updates state. Any `down` member makes the group `down`; only all members `up` (with at least one member) makes it `up`; empty members, pending members, missing/unknown statuses remain `pending`. Group latency is the max member latency. Down alerts fire on entering `down`; the failure marker remains latched through `pending`, so `down -> pending -> down` does not repeat the outage alert until recovery. Recovery alerts fire once when a previously-down group finally reaches all-healthy `up` (including after passing through `pending`); repeated evaluations do not duplicate alerts. No member probes are triggered by group evaluation.
  - `push`: dead-man's-switch monitors that perform no network probe. Scheduled jobs `POST` to `/api/push/<token>` with the monitor's secret token (no session cookie required). The scheduler evaluates push deadlines on its own thread: a heartbeat within `interval_sec + push_grace_sec` keeps the monitor `up`; overdue evaluations record missed heartbeats, transition through `pending`/`down` using `retries`, create/continue the normal incident and fire one down alert on entering `down`; a later valid heartbeat records a recovery heartbeat, clears failures, closes the incident and fires the normal up alert if it was down. See "Push monitor contract" below for exact semantics and secret handling.
- **Unsupported Kuma monitor types**: types such as `docker` and `push` are skipped and counted during import even though native push monitors are supported.
- **Retries / state machine**: each failed probe increments `consecutive_failures`. While failures are within `retries`, the monitor enters `pending` and the heartbeat is recorded as `pending`. Once failures exceed retries, the monitor becomes `down` and a down alert fires. A successful probe sets `up`; recovery from `down` fires an up alert. Uptime % counts `up` / (`up` + `down`); `pending` probes are shown separately and excluded from the denominator.
- **Public-only network mode**: setting `BUPTIME_PUBLIC_ONLY=1` makes outbound network paths fail closed for non-public destinations. Each outbound path resolves its destination (URL host, TCP/ping target, HTTPS certificate host, DNS resolver host, and notification endpoint) and requires every resolved address to be a canonical global IP literal; empty, malformed, mixed public/private, private, loopback, link-local, CGNAT, documentation, multicast, reserved, IPv4-mapped IPv6, NAT64 and IPv6 zone-id answers are rejected before a socket is opened. Each HTTP(S) probe also preflights the URL host and the shared `http.ClientFetch` transport is configured with `allow_private_ips: false`, covering normal HTTP probes and Discord/ntfy/webhook notifications (including test sends and queued deliveries). Raw HTTP/1.1 requests with a `Host` override validate the URL host (never the override value), and the separate verified TLS certificate handshake performs the same resolved-address check with its own connection path. TCP, native ICMP ping and the `/bin/ping` fallback validate first; in public-only mode ping passes the validated address literal to both native ICMP and `ping(8)` so the fallback cannot re-resolve a blocked target. DNS monitors validate the configured/resolved resolver address and therefore require a public resolver (the default `/etc/resolv.conf` loopback stub address is blocked). Blocked probes and deliveries report the safe message `target address is not public` without connecting. Hostname resolution still uses the system resolver (or configured public resolver for DNS monitors); the policy restricts outbound destination addresses, not the lookup itself. Inbound HTTP/push listeners, static files, SQLite/backup paths and status-page logo URLs (never fetched server-side) are out of scope. Unset or falsey `BUPTIME_PUBLIC_ONLY` preserves the previous permissive behavior, including local/private targets for homelab monitoring.
- **Jitter**: New and imported monitors get an initial offset of up to 20% of their interval, capped at 30s. Subsequent checks keep their cadence. Push monitors instead start their first deadline at `created_at + interval_sec + push_grace_sec`. Set `BUPTIME_PROBE_WORKERS` to an integer from 1 to 64 to adjust concurrency (default 16). The scheduler thread runs on a 100ms maximum wait with completion wakeups and keeps ownership of SQLite, state transitions, group evaluation/propagation, push deadline evaluation, notifications and pruning; due non-group/non-push monitors are dispatched (with in-flight deduplication per monitor) to a configurable pool of background probe worker tasks that only perform network probing and return completion messages. Remaining due monitors wait for a free probe slot on a later tick, manual `POST /api/monitors/:id/check` refreshes are picked up promptly, and the HTTP server runs in another structured task. Group and push monitors are evaluated on the scheduler thread without network probes.
- **Storage**: SQLite in WAL mode with `synchronous=NORMAL` and foreign keys enabled via Blood's `sql.sqlite.Open`. Indexes cover monitor due times, heartbeat `(monitor_id, ts DESC)`, heartbeat `ts`, and non-empty push tokens. Hourly `heartbeat_rollups` summarize per-monitor status counts and latency aggregates; they are updated in the same transaction as each heartbeat insert (including Kuma imports) and pruned/rebuilt atomically with heartbeat retention. Existing databases are migrated automatically on startup: missing monitor columns (DNS, headers, push grace/token/last-heartbeat, certificate `not_after` / warn days / alert dedup state) are added with `ALTER TABLE`, the rollup table is created if missing and backfilled from retained raw heartbeats in one transaction, so the first startup after upgrading may take a moment for the backfill while later starts skip it. Probe completions update certificate metadata and queue cert alerts in the same transaction as the heartbeat/state rows; an unreachable probe (`cert_not_after = 0`) leaves the stored expiry and dedup state untouched. Raw heartbeats remain the source of truth and are still the fallback for partial-hour boundaries. The scheduler prunes heartbeats older than the retention window on startup and every 5 minutes; `POST /api/maintenance/prune` and Settings offer an immediate prune. Uptime Kuma imports are batched in transactions of 500 heartbeats.

## API overview

All responses are JSON except static UI routes. Admin endpoints require the `buptime_session` cookie; public endpoints are marked public.

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| GET | `/api/ready` | public | 503 if no scheduler update within 20 seconds |
| GET | `/api/dashboard?since=EPOCH` | admin | full summaries or changed states since a recent server timestamp |
| GET | `/api/monitors/options` | admin | monitor picker data without statistics or request headers |
| GET | `/api/incidents` | admin | newest outages with open incidents first |
| POST | `/api/incidents/acknowledge?id=ID` | admin | acknowledge an open incident |
| POST | `/api/incidents/update` | admin | replace `{id,notes,resolution,public_update}` |
| POST | `/api/notifications/retry?id=ID` | admin | requeue a failed notification |
| POST | `/api/monitors/:id/maintenance` | admin | public window `{start,end,message}` in Unix seconds, cancel with `{end:0}` |
| POST | `/api/monitors/:id/policy` | admin | replace `{dependency,channel,delay_sec,cooldown_sec}`, use zero to disable |
| POST | `/api/monitors/:id/silence` | admin | set an alert window with Unix seconds `{start,end}`, cancel with `{end:0}` |
| GET | `/api/monitors/:id/history?range=7d` | admin | time buckets for 24h, 7d or 14d |
| GET | `/api/health` | public | service/version health |
| GET | `/api/auth/status` | public | `{authenticated, needs_setup, auth_mode}` |
| POST | `/api/auth/login` | public | `{password}` → sets session cookie |
| POST | `/api/auth/setup` | public (only when unconfigured) | first-run `{password}` and login |
| POST | `/api/auth/logout` | public | clears session cookie |
| GET | `/api/public/status/:slug` | public | status page + monitor summaries, stats, recent bars |
| GET | `/status/:slug` (also `/s/:slug`) | public | PWA page shell that renders the public status page |
| GET | `/monitors`, `/incidents`, `/notifications`, `/status-pages`, `/settings` and their subpaths | public shell (admin API still requires auth) | PWA app shell for URL-routed admin views/modals |
| GET | `/api/monitors` | admin | monitors with 24h/7d/14d stats |
| POST | `/api/monitors` | admin | create monitor |
| GET | `/api/monitors/:id` | admin | monitor detail, stats, percentiles, analytics, linked notification channels, push token/URL for push monitors |
| PUT/PATCH | `/api/monitors/:id` | admin | update monitor (partial updates supported, including `cert_warn_days`) |
| DELETE | `/api/monitors/:id` | admin | delete monitor and heartbeats |
| POST | `/api/monitors/:id/check` | admin | schedule an immediate check (rejected with 409 for push monitors) |
| POST | `/api/monitors/:id/push/rotate` | admin | generate a new push token/URL and invalidate the old one (push monitors only) |
| POST | `/api/push/<token>` | push token (public route, no session cookie) | accept an authenticated heartbeat from a scheduled job; missing/invalid/disabled tokens return the same generic 401 |
| GET | `/api/monitors/:id/heartbeats?range=24h|7d|14d&limit=N` | admin | recent heartbeats (ascending) |
| GET | `/api/monitors/:id/stats?range=...` | admin | uptime/latency stats, percentiles and richer analytics |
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

`name`, `kind` (`http` | `https` | `tcp` | `ping` | `dns` | `group` | `push`), `target` (URL for HTTP(S), hostname/IP for TCP and ping, hostname for DNS; optional/ignored and stored empty for group and push), `port` (TCP), `dns_type` (`A` | `AAAA` | `CNAME` | `MX` | `TXT` | `NS` | `PTR`, default `A`), `dns_server` (optional DNS resolver `IP`/`hostname`/`IP:port`; blank uses `/etc/resolv.conf`), `headers` (ordered array of `{name, value}` strings for HTTP(S), default `[]`; non-HTTP monitors reject non-empty headers and store `[]`), `cert_warn_days` (0..3650, default `14`; days before HTTPS certificate expiry to warn; `0` disables warning alerts while expired certificates still alert; stored on all monitors for a consistent field and validated on every create/update), `interval_sec` (5..86400; expected heartbeat cadence for push), `timeout_ms` (200..60000; unused for push), `retries` (0..10; missed evaluations before down for push), `push_grace_sec` (0..86400, default `60`; only meaningful for push, stored on all monitors for a consistent field), `enabled`, `method` (`GET` | `HEAD` | `POST`), `expected_status` (0 = any 2xx/3xx, or 100..599), `keyword` (response body substring for HTTP(S), case-insensitive expected answer substring for DNS), `notes`, `member_ids` (ordered array of existing monitor IDs for `group` monitors; always present as `[]` on non-group monitor responses). Admin monitor responses also include `push_grace_sec`, `push_token`, `push_url` (`/api/push/<token>` for push, empty otherwise), `push_last_heartbeat_at`, `cert_not_after` (leaf `not_after` Unix seconds, `0` when unavailable), `cert_warn_days`, computed `cert_expiry_state` (`unavailable` | `valid` | `warning` | `expired`), and computed `cert_days_remaining` (integer whole days, `null` when unavailable; rounded up while valid and away from zero once expired). Public status responses omit all targets, request headers, push token/URL fields and raw certificate timestamps; HTTPS monitors in public status responses include only safe derived `cert_expiry_state` and `cert_days_remaining` fields. Request header names must be valid RFC 9110 tokens (max 128 chars), values max 4096 chars without CR/LF/NUL/control bytes, and at most one `Host` header is allowed; its value must be a valid host or `host:port` / `[IPv6][:port]` authority. Existing databases are migrated automatically on startup with `ALTER TABLE` additions for `dns_type`, `dns_server`, `headers` (default `'[]'`), `push_grace_sec` (default `60`), `push_token` (default `''`), `push_last_heartbeat_at` (default `0`), `cert_not_after` (default `0`), `cert_warn_days` (default `14`), and `cert_alert_state` (default `''`), plus a partial unique index on non-empty `push_token`; `monitor_group_members` is created with `CREATE TABLE IF NOT EXISTS` for group membership. Changing a monitor's `kind` or `target` clears its stored certificate expiry and dedup alert state so a new endpoint cannot inherit the previous endpoint's alert suppression; unrelated edits preserve them.

### Latency percentiles and monitoring analytics

The admin monitor detail endpoint (`GET /api/monitors/:id`) and statistics endpoint (`GET /api/monitors/:id/stats?range=24h|7d|14d|30d`) extend the existing stats objects without removing or renaming any fields. Each stats object adds `latency_samples`, `p50_ms`, `p90_ms`, `p95_ms`, and `p99_ms`; the `30d` range continues to be accepted on `/stats`, while the UI uses 24h, 7d and 14d.

Calculations and missing-data behavior:

- **Completed checks** are `up + down`. `pending` checks are stored and counted in `samples` and `pending`, shown separately, and excluded from uptime, failure rate, latency statistics and latency percentiles. `uptime_pct` is `up / (up + down) * 100` (existing behavior: 100 when there are no completed checks).
- **Percentiles** use sorted retained completed raw heartbeats in the range, including failed probes (status `down`) and excluding `pending` probes. They use linear interpolation between adjacent ranks (R-7): for `n` ascending latencies and percentile `p`, `rank = p / 100 * (n - 1)`, and the result is `v[floor(rank)] + (v[ceil(rank)] - v[floor(rank)]) * (rank - floor(rank))`. A single sample returns that sample for every percentile. `latency_samples` is the number of retained raw completed checks used; when it is zero, all four percentile fields are `null` (rendered as `—`).
- **Retention caveat**: counts, average/min/max and daily availability come from rollups, which survive raw pruning, whereas exact percentiles require raw heartbeats. With the default 14-day retention, the 24h/7d/14d percentiles are exact; if retention is shorter than the requested range (or `30d` is requested), `latency_samples` reports how many retained raw completed checks were available and percentiles reflect only those samples. Percentiles are `null` if no raw completed samples remain in the range.
- **Rates**: `failure_rate_pct = down / (up + down) * 100` (`null` when there are no completed checks); `pending_rate_pct = pending / samples * 100` (`null` when there are no checks).
- **Outages and downtime** come from persisted incidents intersecting the range `[now - range, now]`. Each overlapping incident is counted once (`outages`), clipped to the range for `downtime_sec` and `longest_outage_sec`, and counted in `ongoing_outages` if it is still open at the range end. Incidents older than raw retention still contribute when their table rows exist. Imported or historical heartbeats without incident rows do not create outage counts.
- **Slowest checks** are the top five completed raw checks in the range ordered by `latency_ms` descending (ties by timestamp descending), each with `ts`, `latency_ms`, `status`, and `status_code`; pending checks are excluded.

Response shapes are additive:

- `GET /api/monitors/:id` returns `stats: { "24h": {...}, "7d": {...}, "14d": {...} }` where each stats object includes the percentile fields above, plus `analytics: { "24h": {...}, "7d": {...}, "14d": {...} }` with `completed_checks`, `failed_checks`, `pending_checks`, `failure_rate_pct`, `pending_rate_pct`, `latency_samples`, `outages`, `ongoing_outages`, `downtime_sec`, `longest_outage_sec`, and `slowest_checks`.
- `GET /api/monitors/:id/stats?range=...` returns `{ stats: {...}, analytics: {...}, range }` with the same fields.
- Public status responses include the extended stats objects (percentiles and latency sample counts are not sensitive) but do not include the admin-only `analytics` summaries or slowest-check details.
- Percentile queries are executed in SQLite with bounded result shapes (`ORDER BY latency_ms` over the indexed monitor/time slice, `LIMIT 5` for slowest checks, and one batched query for multi-monitor bundles). Tests cover a 6,000-heartbeat synthetic history and assert analytics, percentiles and bundle queries complete comfortably within a few seconds. No database schema migration is required; existing databases work unchanged.

### Group monitor contract (UI)

`kind: "group"` creates a monitor that aggregates other monitors by ID without performing a network probe.

- **Request fields**: `name`, `kind: "group"`, `member_ids` (ordered array of existing monitor IDs; defaults to `[]` on create, preserved when omitted on update, duplicate IDs are deduplicated; `target` may be omitted and is stored empty; `port`/`method`/DNS settings are ignored/defaulted). `interval_sec` controls how often the group is re-aggregated (5..86400); `enabled`, `notes`, and notification links work like any other monitor.
- **Responses**: every monitor object from `GET /api/monitors`, `GET /api/monitors/:id`, create, and update includes `member_ids` (always `[]` for non-group monitors). Group create/update immediately re-aggregates and returns the updated `last_status`/`last_checked_at`; `POST /api/monitors/:id/check` schedules the next aggregation for the scheduler tick. Group heartbeats and stats use the existing `/api/monitors/:id/heartbeats` and `/stats` endpoints. Status pages may include groups; public status monitor objects also include `member_ids` and the group's aggregated `status`.
- **Validation**: `member_ids` must be an array of positive integer IDs of existing monitors. Non-array, non-integer, or unknown IDs return `400`; self-membership or a transitive group cycle returns `400` (`group membership would create a cycle`). A non-empty `member_ids` on a non-group monitor returns `400`; switching a group to another kind clears its membership.
- **Aggregation**: existing member `last_status` values are used directly (no member probes are re-run). Any member `down` => group `down`; all members `up` and at least one member => group `up`; otherwise (no members, pending member, unavailable/missing member, or unknown status) => group `pending`. Group `last_latency_ms` is the maximum member `last_latency_ms` (0 for empty groups). Committed member/group status transitions propagate promptly to enabled parent groups and ancestors (child-first topological order) in addition to periodic due evaluation. Down/up alerts fire only on state transitions (deduplicated), use the group's linked notification channels and `on_down`/`on_up` preferences, and a group that was down emits one `up` recovery alert when it later becomes fully healthy (even if it passed through `pending`). The persisted failure marker stays set through `pending`, so `down -> pending -> down` does not re-alert until recovery, after which a later outage alerts again.
- **Edits and deletion**: membership edits re-aggregate the enabled group and its enabled ancestor groups immediately; disabled groups are skipped as propagation barriers. Deleting a member or member group cascades its membership rows and re-aggregates surviving enabled parent groups. Nested groups are supported. Cycles are rejected on write, and traversal is also cycle-guarded for existing/corrupt data.
- **Persistence/backward compatibility**: membership is stored in `monitor_group_members(group_id, member_id, position)` with foreign keys and `ON DELETE CASCADE`, created automatically on startup for existing databases. No monitor table columns are added, so existing databases and monitors keep working unchanged.

### Push monitor contract

`kind: "push"` creates a dead-man's-switch monitor that never probes the network. A scheduled job proves liveness by sending an authenticated heartbeat to `POST /api/push/<token>`. No admin session cookie is required; the unguessable per-monitor token is the credential.

- **Request fields**: `name`, `kind: "push"`, `interval_sec` (5..86400, expected heartbeat cadence), `push_grace_sec` (0..86400, default `60`), `retries` (0..10 missed evaluations allowed before down), `enabled`, and `notes`. `target` is optional/ignored and stored empty like groups; `port`, DNS settings, headers and `member_ids` are defaulted/ignored (non-empty headers or `member_ids` on a push monitor return `400`); HTTP method/status/keyword are validated and stored but unused. On creation the server generates a fresh 32-byte random token (`random_token`, encoded as 64 lowercase hex characters) for a push monitor; editing a push monitor preserves its token unless the kind changes. Switching another kind to `push` generates a new token and resets the last-heartbeat baseline; switching `push` to another kind clears its token.
- **Heartbeat endpoint**: `POST /api/push/<token>` (empty body is fine) returns `200 {"ok":true}` for a valid enabled push monitor and records an `up` heartbeat with latency `0`, status code `0`, and message `heartbeat received` (or `heartbeat received; recovered` when recovering from `down`). Missing, empty, unknown, disabled, or non-push tokens all return the same generic `401 {"error":"invalid push token"}` without naming or confirming any monitor. Non-POST requests to `/api/push` / `/api/push/...` return `405`. Example:

  ```sh
  curl -fsS -X POST https://status.example.com/api/push/<token>
  ```

- **Deadline and grace boundary**: A monitor is on time while `now <= last_heartbeat_at + interval_sec + push_grace_sec` (inclusive; exactly at the deadline is still fresh). A monitor that has never received a heartbeat uses its `created_at` timestamp as the baseline, so it stays `pending` until `created_at + interval_sec + push_grace_sec` and only becomes missed one second later. On create, and after each accepted heartbeat, the scheduler's next evaluation is scheduled exactly at the deadline. A fresh evaluation before the deadline writes no heartbeat and simply reschedules.
- **Missed heartbeats and retries**: Once `now > deadline`, each due evaluation is a missed check. It increments `consecutive_failures` and reuses the normal retry transition: while `consecutive_failures <= retries` the monitor is `pending` with no incident/down alert; once `consecutive_failures > retries` it becomes `down`, opens (or continues) the normal incident and fires the normal `down` transition alert exactly once. Further missed evaluations while still `down` record `down` heartbeats and increment the incident's failed-check count but do not duplicate incidents or down alerts. After a missed evaluation, the next evaluation is scheduled one `interval_sec` later (repeated misses do not add the grace period again). Heartbeats use safe fixed/numeric messages: `missed heartbeat: no push received within <window>s`, `missed heartbeat: overdue by <n>s (retry <n>/<retries>)`, or `missed heartbeat: still overdue by <n>s`.
- **Recovery**: Any valid heartbeat accepted while `pending`/`down` moves the monitor to `up`, resets `consecutive_failures` to `0`, updates `push_last_heartbeat_at`, records an `up` heartbeat, closes the open incident through the normal state transition, and fires the normal `up` recovery alert when the monitor was `down` (a `pending` retry that recovers before down does not emit an up alert, matching probe semantics). Status transitions also propagate promptly to enabled parent groups. Repeated on-time heartbeats while already `up` just record heartbeats and do not alert.
- **Pause/delete**: Disabled push monitors are skipped by the scheduler and reject heartbeats with the same generic `401`; deleting a monitor invalidates its token via cascade. `POST /api/monitors/:id/check` returns `409` because push monitors have no probe. Analytics, uptime, heartbeat history, incidents, silences, maintenance and alert policies work like other monitors (latency is `0`).
- **Secret handling**: Push tokens are generated with the existing CSPRNG helper (`random_token`, 32 random bytes = 256 bits). To keep the admin UI usable after page reloads, buptime deliberately stores the recoverable token in plaintext in SQLite (`monitors.push_token`) and returns `push_token`/`push_url` only on authenticated admin monitor responses (`/api/monitors`, `/api/monitors/:id`, and create/update/rotate responses; `/api/dashboard` and `/api/monitors/options` are authenticated admin summaries that do not include the token). It is never included in `/api/public/status`, `/api/public/status/<slug>` data, public status pages, probe logs, heartbeat messages, or notifications. Admins can copy the full URL from the monitor detail page and rotate it with `POST /api/monitors/:id/push/rotate` (or the "Regenerate token" button), which immediately invalidates the old URL while preserving monitor state. Treat the admin login and SQLite database as secrets, serve push endpoints over HTTPS when jobs traverse a network, and rotate the token if it may have leaked.

### Notification channel configs

Secrets are returned as `••••••••` in API responses. Sending the mask back (or omitting the field) preserves the stored secret; sending a new value replaces it.

- **`discord`**: `webhook_url` (required, secret), `username`, `avatar_url`, `message` (template, optional), `embed` (boolean). Placeholders: `{{event}}`, `{{monitor}}`, `{{monitor_id}}`, `{{status}}`, `{{message}}`, `{{latency_ms}}`, `{{timestamp}}`, `{{text}}` (includes `cert_warning` / `cert_expired` event text).
- **`ntfy`**: `server_url` (default `https://ntfy.sh`), `topic` (required), `token` (secret, sent as Bearer), `username` + `password` (secret; Basic auth), `priority` (1..5), `tags`, `click`, `title` (template). Posts plain text to `<server_url>/<topic>`.
- **`webhook`**: `url` (required, secret/masked), `method` (`POST` | `PUT` | `PATCH` | `GET`), `headers` (object; header values for authorization/token/secret/password/cookie/auth/api-key names are masked), `body_template` (optional; placeholders as above), `content_type` (optional). With no template the default payload is JSON containing `event`, `monitor`, `monitor_id`, `status`, `message`, `latency_ms`, `timestamp`, and `text`.

State transitions enqueue notifications in the same transaction as probe results. Certificate events use two additional event names: `cert_warning` (remaining lifetime at or below `cert_warn_days`, but not expired) and `cert_expired` (now after `not_after`). For backward compatibility they route through existing channel links with `on_down` enabled (the `on_up` preference remains for up/recovery events; no channel schema change is required). Dedup state is persisted per monitor (`''`, `warning`, `expired`): repeated probes at the same threshold state do not enqueue again, a warning transitions to one expired alert, and a renewed certificate beyond the threshold clears the state so a future crossing alerts again. `cert_warn_days=0` suppresses `cert_warning` but still queues one `cert_expired`. Messages are safe fixed text such as `certificate expires in 5 days (YYYY-MM-DD)` or `certificate expired on YYYY-MM-DD` and never include targets, headers or tokens. Cert alerts honour existing silences/maintenance, dependency suppression and notification filtering policy; `on_down` channel links are used for both cert events. Four background workers deliver up to five attempts with 2, 8, 32 and 128 second backoffs. Each result is logged. Interrupted jobs resume at startup. Delivery is at least once, so receivers may observe a duplicate if a crash occurs after delivery but before persistence. Test sends remain synchronous with a single retry.

## Uptime Kuma import

Stop Uptime Kuma (or point at a copy of its database) and run:

```sh
./buptime import-kuma /path/to/kuma.db --days 14 --db buptime.db
```

- `<kuma.db>` is required; `--days` defaults to `14`; `--db` defaults to `buptime.db`.
- The importer opens the Kuma database with SQLite, inspects `monitor` and `heartbeat` tables via `PRAGMA table_info`, and projects only the columns that exist (missing columns become empty strings), so it tolerates schema variations and newer/older Kuma column sets.
- **Monitor mapping**: Kuma `http`, `https`, `keyword` and `json-query` map to buptime `http`; Kuma `tcp`/`port` map to `tcp`; Kuma `ping` maps to `ping` (using `hostname`, falling back to a plain `url`); Kuma `dns` maps to `dns` (using `hostname`/`url`, `dns_resolve_type` record type or numeric DNS type code with fallback `A`, `dns_resolve_server` resolver, and `keyword` as the optional expected-answer substring). Other types (`docker`, `push`, etc.) are skipped and counted. Name, interval, maxretries, active state, method, accepted status code (single code or default 2xx/3xx), keyword (non-JSON), timeout (heuristic seconds→ms), notes/description are best-effort mapped. Notes get an `[Imported from Uptime Kuma]` suffix. Missing columns in older/newer Kuma schemas project as empty strings.
- **Heartbeat mapping**: status `1` → `up`, `0` → `down`, `2`/`3` → `pending`; `ping` → latency ms; `msg` → message; `time` accepts unix seconds, unix milliseconds, or Kuma UTC text (`YYYY-MM-DD HH:MM:SS[.sss]`). Only heartbeats in the last `--days` window are imported. Destination heartbeats older than that window are pruned.
- Existing monitors with the same `(name, kind, target)` are reused instead of duplicated. Destination monitors get their state/last-checked timestamp from the latest imported heartbeat.
- **Not imported**: Kuma notifications, users, tags, maintenance windows, status pages, or unsupported monitor types. Re-running the importer reuses monitors but will insert duplicate heartbeats, so prefer a fresh destination database or run it once.

## PWA and visual design

The UI is a React 19 + TypeScript application built with Vite from `web/` into static assets in `ui/` (`npm run build`). It has no CDN and no external fonts:

- Visceral oxblood/crimson design: wet layered panels, a flowing plasma backdrop with vein lattice and slow drips, glossy blood-drop brand mark and status droplets, and a gooey blood puddle that slides between navigation tabs. All motion respects `prefers-reduced-motion`.
- Mobile-native interaction: path-based URL state (`/monitors`, `/monitors/:id?range=7d`, `/monitors/new`, `/monitors/:id/edit`, `/notifications/new`, `/status-pages/:id/edit`, `/settings`, plus legacy `#/...` redirects), so back/forward/reload and deep links restore the same view and overlays. Modals are route-backed mobile bottom sheets with scroll locking, safe-area padding, focus trapping/restoration, Escape/backdrop dismissal, and scroll-position restoration.
- Touch details: cards and card content disable accidental text selection/callouts and open monitor details on tap while inputs, textareas, selects and tables remain selectable; interactive targets have >=40px hit areas and 16px inputs prevent mobile focus zoom. Modal bottom sheets and focused fields follow the visual viewport so lower inputs stay visible above the on-screen keyboard. HTTP(S) monitors offer mobile-friendly add/edit/remove request-header rows (stacked layout on narrow screens), with Host override and secret-header guidance in the form. Group monitors offer a scrollable full-row checkbox picker, member list on detail with navigation/status, and the existing notification options. Push monitors show interval/grace-period fields in the form and a copyable secret heartbeat URL with token regeneration on monitor detail (hidden from dashboard and public status views). HTTP(S) forms include a TLS certificate warning-days field, monitor detail shows a TLS certificate card with valid/warning/expired/unavailable state, expiry timestamp and days remaining, and public status cards show only the derived certificate state/days for HTTPS monitors (never targets or headers).
- Installable PWA: `manifest.webmanifest`, versioned service-worker shell cache (`buptime-shell-v13`) with network-first fresh shell/assets, `cache: reload` install pre-caching, old-cache cleanup, update checks on visibility/online, and offline shell fallback; `/api/*` responses are never cached. React state drives keyed views and modals instead of manual DOM replacement, so polling updates do not clobber focused inputs or drafts, modals are isolated from background refreshes, and route changes/back-forward keep scroll and overlay state predictable. Deleting monitors, notification channels or status pages updates the UI optimistically (and keeps them filtered from polling while the request is in flight), rolling back with an error if the server rejects the delete.
- Views: login/first-run setup, dashboard with summary + monitor cards, group monitor picker, monitor create/edit modal, monitor detail with group members and push heartbeat endpoint, latency percentiles, analytics tiles (failure/pending rates, outages, downtime, slowest checks), SVG latency chart and heartbeat table, notifications channels + delivery log, status page editor, settings, and the public status viewer.
- React escapes all user-supplied text by default; inputs are validated server-side.
- Icons are generated locally in `web/public/icons/` (copied to `ui/icons/`, 192/512/apple-touch + maskable 512) plus `favicon.svg`.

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

### ICMP ping permissions and DNS resolver access

- `ping` monitors try a native raw IPv4 ICMP socket first and fall back to `/bin/ping`. Raw ICMP sockets need `CAP_NET_RAW` (or `net.ipv4.ping_group_range` for ping sockets, though the native path uses raw IPv4 sockets). The sample unit grants it with `AmbientCapabilities=CAP_NET_RAW` and `CapabilityBoundingSet=CAP_NET_RAW`.
- The fallback needs an `iputils`-compatible `/bin/ping` (or `/usr/bin/ping`). `NoNewPrivileges=true` blocks gaining the `cap_net_raw` file capability from `/bin/ping` on exec, so keep the sample unit's ambient `CAP_NET_RAW` (or remove `NoNewPrivileges=true`/run with the capability) when relying on the fallback. Without `CAP_NET_RAW` or a usable `/bin/ping`, ping monitors fail with `permission denied` or `ping unavailable`.
- DNS monitors read `/etc/resolv.conf` only when `dns_server` is blank; with `ProtectSystem=strict` the file remains readable, but the service still needs network access to the configured resolver on UDP port 53. Set `dns_server` per monitor to use a different resolver.

## Development

Layout:

```
main.blood            CLI, root wiring, HTTP server task, scheduler task
types.blood           structs and small pure helpers
headers.blood         request header validation, Host authority checks, JSON persistence helpers
store.blood           SQLite schema and queries (WAL, heartbeats, channels, pages)
stats.blood           hourly heartbeat rollups, atomic migration/rebuild, batched stats and percentile queries
analytics.blood       richer monitor analytics derived from rollups, raw heartbeats and incidents
auth.blood            password hashing, sessions, cookies
probe.blood           HTTP(S), TCP, ICMP ping (raw socket + /bin/ping fallback) and DNS wire probes
cert.blood            TLS leaf certificate expiry collection, pure expiry/threshold helpers, cert alert dedup/queue logic
raw_http.blood        raw HTTP/1.1 custom-Host probe path preserving URL dial/TLS semantics
public_net.blood      opt-in public-only policy parsing, resolved-address checks and HTTP client config
group.blood           group monitor aggregation, cycle guard, ancestor evaluation and dispatch
push.blood            push monitor heartbeat acceptance, deadline evaluation, rotation helpers and state transitions
notify.blood          channel config validation/redaction and Discord/ntfy/webhook delivery
scheduler.blood       jittered scheduler with bounded background probe worker pool, retry/state transitions, group/push evaluation, retention pruning
api.blood             API router, auth enforcement, push endpoint, static file serving
import_kuma.blood     Uptime Kuma schema-tolerant importer
backup.blood          logical WAL-safe backup, validation, migration and atomic restore, service lock
tests.blood           Blood unit tests (mapping, import, migration/stats/pruning, masking, jitter, ping/DNS/ICMP parsing, local probes, request header validation/persistence, wire Host override, group aggregation/cycles/persistence/propagation/ordering/alerts)
push_tests.blood      Blood tests for push tokens, grace boundaries, retries/incidents/alerts, recovery, rejection, secret omission and migration/defaults
stats_tests.blood     Blood integration tests for rollups, pruning, history buckets and stats edge cases
analytics_tests.blood Blood tests for percentile accuracy, missing data, analytics ranges, multi-monitor batches and large-history performance
header_tls_tests.blood trusted HTTPS Host-override test using a process-local TLS root fixture and >16 KiB headers (also verifies certificate expiry collection)
cert_tests.blood      Blood tests for certificate expiry pure helpers, valid/near-expiry/expired/unreachable local TLS fixtures, alert dedup/re-alert after renewal, on_down routing, config/migration defaults and public/admin secret safety
public_net_tests.blood Blood tests for public-only flag/address policy, HTTP client and notification refusal, raw Host override and certificate refusal, TCP/ping/DNS refusal, environment opt-in and preserved permissive defaults
backup_tests.blood    Blood tests for full-table backup/restore round trips, WAL/open-connection snapshots, sequence/secret preservation, validation failures, safety copies, lock refusal and older-schema migration
web/                  React + TypeScript + Vite PWA source, styles and public assets
ui/                   generated PWA build output (app.js, styles.css, index.html, manifest, service worker, icons)
package.json          UI dependency manifest and npm build/typecheck scripts
vite.config.ts        Vite build configuration (web/ -> ui/)
deploy/               sample systemd unit and container entrypoint.c
Dockerfile            multi-stage Ubuntu 24.04 builder -> scratch runtime
.dockerignore         minimal Docker build context
docker-compose.yml    example compose deployment
.github/workflows/    CI and release workflows
```

Commands:

```sh
# Already exported globally on this host; keep only for other hosts/CI.
export BLOOD_CPU=generic
npm ci
npm run typecheck
npm run build
blood check
blood test
blood lint
blood build --release -o buptime
```

Optional browser regression test for mobile routing, overlays, request-header row add/edit/remove, selection and PWA cache (requires a running server and Playwright):

```sh
BUPTIME_TEST_URL=http://127.0.0.1:8080 BUPTIME_TEST_PASSWORD=test-password \
  PLAYWRIGHT_MODULE=playwright node .github/scripts/ui-mobile-test.cjs
```

### End-to-end smoke checklist

Verification during development used local mock HTTP services, loopback ping, the host resolver and synthetic databases:

1. `curl` login, wrong-password 401, authenticated `/api/monitors`; verify monitor validation rejects bad kinds, bad `dns_type` values and invalid ping targets.
2. Create HTTP, TCP, `ping` (`127.0.0.1` plus a failing host) and DNS (`localhost` A with resolver `127.0.0.53`, wrong-keyword and NXDOMAIN failures) monitors; trigger `check` and verify `/api/monitors/:id`, `/api/monitors/:id/heartbeats`, and `/api/monitors/:id/stats` show up/down states, safe error messages, latency and stats.
3. Create Discord/ntfy/webhook channels with placeholder endpoints; verify redacted configs, test sends, delivery log events, and secret preservation on update.
4. Create a status page and fetch `/api/public/status/<slug>` without cookies; verify the public HTML shell at `/status/<slug>`.
5. Create an old-schema SQLite database (without `dns_type`/`dns_server`); start buptime and verify startup migration preserves rows and exposes default `dns_type = "A"`, empty `dns_server`.
6. Test `import-kuma` against a synthetic Kuma SQLite database containing HTTP, TCP, ping, DNS and unsupported Docker monitors; verify ping/DNS mapping, heartbeat import and skipped count.
7. Capture demo screenshots from a synthetic demo database with representative monitors, heartbeats and placeholder channels.
8. Create a `group` monitor over existing monitors; verify `member_ids` persistence, down/pending/up aggregation, prompt propagation of short member outages to enabled ancestors (child-first), skipped disabled groups on edits/deletes, `down -> pending -> down` alert suppression until recovery, immediate membership-edit re-aggregation, `400` on invalid IDs and cycles, cascade cleanup on member deletion, and down/up alert deduplication through linked channels.
9. Create an HTTP monitor with a `Host` override and extra headers against a local echo fixture; verify the wire request has exactly one `Host` line with the override value, the URL host/path still receives the connection, custom headers arrive, admin responses preserve `headers` on update, public status responses omit them, validation rejects CRLF injection/unsafe framing headers/duplicate `Host`, non-HTTP kinds reject headers, cross-origin redirects are not followed (so secrets are never replayed), and an old-schema database migrates with `headers = []`. Also verify trusted HTTPS Host override with a process-local test trust fixture (including a >16 KiB request header), and run `ui-mobile-test.cjs` to cover mobile add/edit/remove header rows.
10. Populate a monitor with mixed up/down/pending heartbeats and incidents; verify `/api/monitors/:id/stats?range=24h` and `/api/monitors/:id` return percentiles (`null` when no retained completed checks), failure/pending rates, outage/downtime summaries and slowest checks; verify public status includes safe extended stats only, and monitor detail renders the analytics tiles and slowest-check table.
11. Create a `push` monitor; verify the admin response and detail page expose `push_url`/token with copy and regenerate affordances, `/api/public/status/<slug>` omits all push token/URL fields, `POST /api/push/<token>` accepts heartbeats without a session cookie and rejects missing/unknown/disabled tokens with generic 401s, on-time heartbeats stay up, missed deadlines honour `interval_sec + push_grace_sec` and `retries`, incidents/alerts fire once per outage, and a late heartbeat recovers and closes the incident.
12. Create HTTPS monitors against process-local trusted TLS fixtures with valid, near-expiry (inside `cert_warn_days`), expired and unreachable endpoints; verify the admin API/detail show `cert_not_after`, computed state/days and warning configuration, expired endpoints report their expiry while failing with `TLS error: certificate expired`, unreachable checks retain the last known expiry, warnings/expiry enqueue once through `on_down` channels and re-alert after renewal beyond threshold, public status exposes only safe `cert_expiry_state`/`cert_days_remaining`, and old databases migrate with `cert_warn_days = 14`.
13. Run `buptime backup` against a live server database while the scheduler is writing; verify the backup is a single standalone SQLite file with current schema/triggers, passes integrity/foreign-key checks and restores every table (monitors/groups/push tokens, heartbeats/rollups/daily history, incidents/acknowledgements/updates, channels/secrets masked only by the API, settings/admin hash, sessions, status pages, policies/silences/maintenance/outbox and AUTOINCREMENT sequences). Verify restore refuses while a buptime service lock is held and for corrupt/non-buptime/older-schema files without touching the target, requires `--force` for non-empty targets, creates `<db>.pre-restore-<unix>` safety copies, migrates older backups on staging copies and cleans stale `-wal`/`-shm` files.
14. With `BUPTIME_PUBLIC_ONLY=1`, verify loopback/private/link-local literal and resolved targets fail closed with `target address is not public` and no connection is opened for HTTP(S) probes, `Host` overrides, separate certificate checks, TCP, ping (native and fallback), DNS resolver traffic and Discord/ntfy/webhook test or queued notifications; public targets still work. With it unset or `0`, verify local HTTP probes, local TCP connections and local notifications still work as before.

## Known limitations & next steps

- Native raw ICMP is IPv4-only; IPv6 targets, raw-socket permission failures, and resolution-to-non-IPv4 fall back to `/bin/ping`. The fallback expects an iputils-compatible ping binary. DNS probes use UDP only (no TCP fallback for truncated responses, no EDNS0/DNSSEC validation); `AAAA` answers are rendered as full 8-group hex, and `PTR` expects an already-reversed `in-addr.arpa`/`ip6.arpa` name.
- Public-only mode (`BUPTIME_PUBLIC_ONLY`) is a process-wide outbound-address policy, not a domain allowlist or multi-tenant boundary; DNS monitor probes need an explicitly configured public resolver because loopback resolvers (including the common systemd-resolved `127.0.0.53`) are blocked. Operators relying on custom `/etc/hosts` entries must ensure they map to public addresses.
- Probe concurrency defaults to 16 in-flight monitors; extra due monitors are dispatched on later scheduler ticks as slots free up. A very slow probe only occupies one worker slot and no longer blocks other monitors, state persistence, group propagation, or manual check requests; probes are not individually cancelled when a monitor is disabled/edited mid-flight (stale completions are discarded once the monitor is deleted, disabled, edited or switched to a group).
- TLS uses Blood's pre-alpha/unaudited `pkg/http`/`pkg/tls` stack and system trust roots; HTTP is supported reliably. No custom CA/insecure-skip-verify option per monitor yet. HTTP(S) probes with a `Host` override use the built-in raw HTTP/1.1 path (no redirect following, same as the normal client) with partial-write/backpressure handling for large (>16 KiB) headers; other custom headers use Blood's HTTP client. Trusted TLS Host override is covered by a process-local test trust fixture without changing system trust. Request headers are stored in plaintext in SQLite and are visible on authenticated admin monitor API responses, so protect the admin login and database. Certificate monitoring is automatic for `https://` targets and checks only the leaf certificate expiry (no OCSP/CRL or intermediate-expiry alerts); it uses an additional verified TLS handshake bounded by the monitor timeout, keeps the last known expiry/state on unreachable checks, and public status exposes only derived state/days remaining. Expired-certificate expiry recovery retries validation at earlier timestamps within the timeout while still verifying chain/hostname/signature; if no valid validation time is reachable within the timeout, the expiry remains unavailable.
- Single admin user and in-DB sessions; no multi-user RBAC or password change endpoint (set a new password via `BUPTIME_ADMIN_PASSWORD` or remove the DB hash). Push monitor tokens are stored in plaintext in SQLite so the admin UI can show/copy the heartbeat URL after reloads; protect the admin login and database, use HTTPS for push endpoints, and rotate tokens (`POST /api/monitors/:id/push/rotate`) if exposed.
- Hourly heartbeat rollups accelerate dashboard and public-status stats, with separate daily availability archives. Raw heartbeats are kept for the retention window (default 14 days) and older rows are deleted. Exact latency percentiles therefore cover only retained raw completed checks (`latency_samples` reports the sample count and null percentiles mean no retained completed samples); count/average/min/max stats and daily availability still cover pruned data through rollups. Outage/downtime analytics rely on persisted incidents, so imported or synthetic heartbeats without incident rows do not contribute outages. Uptime Kuma import does not import notifications/status pages and may duplicate heartbeats on repeated runs.
- Exhausted deliveries are marked failed. Settings shows their count, and Notifications offers manual retry while the monitor and channel remain available.
- There is no CSV/JSON export endpoint or HTTP backup trigger; use the CLI `buptime backup`/`buptime restore` workflows. Backups are standalone SQLite files produced by a logical snapshot, not a raw copy of a live database/WAL pair; a raw file copy is only safe with the service stopped and WAL checkpointed, so prefer `buptime backup`. Restore replaces the whole database (not a per-row merge), requires the service stopped, and refuses only when the current buptime service lock (`<db>.lock`) is held. Backup/restore materialize table rows in memory, so very large databases need corresponding RAM, and automatic pre-restore safety copies accumulate in the database directory until removed. Backups contain raw secrets as listed above and must be protected accordingly.

## Roadmap

The v0.6.0 release rebuilds the PWA frontend on React 19, TypeScript, and Vite with stabilized polling, forms, modals, routing, and optimistic updates. The 0.5.0 features (latency percentiles and analytics, push monitors, TLS certificate-expiration monitoring, and WAL-safe backup/restore) are included.

- Distributed agents for checks from multiple locations remain planned for a later release.

Scope and release timing for distributed agents are not yet fixed.
