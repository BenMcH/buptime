#!/usr/bin/env bash
# Container smoke test used by CI and the release workflow.
# Usage: .github/scripts/smoke-test.sh <image-ref>
set -euo pipefail

IMAGE="${1:?usage: $0 <image-ref>}"
PORT="${SMOKE_PORT:-18080}"
NO_CAP_PORT="$((PORT + 1))"
NAME="buptime-smoke-$$"
NO_CAP_NAME="${NAME}-nocap"
PASS="smoke-test-password"
WORK="$(mktemp -d)"
COOKIE="$WORK/cookies.txt"

cleanup() {
  docker rm -f "$NAME" "$NO_CAP_NAME" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap cleanup EXIT

wait_healthy() {
  local port="$1" out="$2"
  for _ in $(seq 1 40); do
    if curl -fsS -m 2 "http://127.0.0.1:${port}/api/health" > "$out" 2>/dev/null; then
      return 0
    fi
    sleep 0.5
  done
  return 1
}

echo "==> Starting $IMAGE with --cap-add=NET_RAW"
docker run -d --name "$NAME" \
  --cap-add=NET_RAW \
  -p "127.0.0.1:${PORT}:8080" \
  -e "BUPTIME_ADMIN_PASSWORD=${PASS}" \
  "$IMAGE" >/dev/null

if ! wait_healthy "$PORT" "$WORK/health.json"; then
  echo "container did not become healthy" >&2
  docker logs "$NAME" >&2 || true
  exit 1
fi

python3 - "$PORT" "$WORK/health.json" "$COOKIE" "$PASS" <<'PY'
import http.cookiejar
import json
import sys
import time
import urllib.request

port, health_path, cookie_path, password = sys.argv[1:5]
base = f"http://127.0.0.1:{port}"

with open(health_path) as fh:
    health = json.load(fh)
assert health.get("ok") is True, health
assert health.get("service") == "buptime", health
assert health.get("version"), health
print("health:", health)

# Public UI assets (PWA)
assets = [
    ("/", "text/html", "buptime"),
    ("/app.js", "application/javascript", None),
    ("/styles.css", "text/css", None),
    ("/manifest.webmanifest", "application/manifest+json", None),
    ("/sw.js", "application/javascript", None),
    ("/icons/icon-192.png", "image/png", None),
    ("/favicon.svg", "image/svg+xml", None),
]
for path, ctype, needle in assets:
    with urllib.request.urlopen(base + path, timeout=5) as resp:
        body = resp.read()
        got = resp.headers.get("Content-Type", "")
        assert resp.status == 200 and ctype in got, (path, resp.status, got)
        assert body, path
        if needle is not None:
            assert needle.encode() in body.lower(), path
        print(f"asset {path}: {resp.status} {got} ({len(body)} bytes)")

# URL-routed app shell deep links must survive reload/back/forward.
deep_links = [
    "/monitors",
    "/monitors/999/edit",
    "/notifications/new",
    "/status-pages/999/edit",
    "/settings",
]
for path in deep_links:
    with urllib.request.urlopen(base + path, timeout=5) as resp:
        body = resp.read()
        got = resp.headers.get("Content-Type", "")
        assert resp.status == 200 and "text/html" in got, (path, resp.status, got)
        assert b"/app.js" in body and b"buptime" in body.lower(), path
        assert "no-cache" in resp.headers.get("Cache-Control", "").lower(), (path, resp.headers.get("Cache-Control"))
        print(f"deep link {path}: {resp.status} {got}")

jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

def call(method, path, payload=None):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    with opener.open(req, timeout=10) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw) if raw else None)

status, login = call("POST", "/api/auth/login", {"password": password})
assert status == 200 and login.get("ok") is True, (status, login)
print("auth: logged in")

specs = [
    {"name": "smoke-http-local", "kind": "http", "target": "http://127.0.0.1:8080/api/health",
     "interval_sec": 60, "timeout_ms": 5000},
    {"name": "smoke-https-example", "kind": "https", "target": "https://example.com/",
     "interval_sec": 60, "timeout_ms": 15000},
    {"name": "smoke-tcp-local", "kind": "tcp", "target": "127.0.0.1", "port": 8080,
     "interval_sec": 60, "timeout_ms": 5000},
    {"name": "smoke-ping-loopback", "kind": "ping", "target": "127.0.0.1",
     "interval_sec": 60, "timeout_ms": 5000},
    {"name": "smoke-dns-localhost", "kind": "dns", "target": "localhost", "dns_type": "A",
     "interval_sec": 60, "timeout_ms": 5000},
    {"name": "smoke-dns-example", "kind": "dns", "target": "example.com", "dns_type": "A",
     "interval_sec": 60, "timeout_ms": 5000},
]

created = []
for spec in specs:
    status, body = call("POST", "/api/monitors", spec)
    assert status == 201 and body.get("monitor"), (spec["name"], status, body)
    created.append((body["monitor"]["id"], spec["name"]))
    print(f"created monitor {body['monitor']['id']}: {spec['name']} ({spec['kind']})")

def trigger(mid):
    status, body = call("POST", f"/api/monitors/{mid}/check")
    assert status == 200, (mid, status, body)

for mid, _ in created:
    trigger(mid)

deadline = time.time() + 45
statuses = {}
retried = set()
while time.time() < deadline:
    statuses = {}
    for mid, name in created:
        _, body = call("GET", f"/api/monitors/{mid}")
        statuses[name] = body["monitor"].get("last_status")
    pending = {name for name, st in statuses.items() if st != "up"}
    if not pending:
        break
    # Retry once for anything still pending/down after initial grace period.
    if time.time() > deadline - 30 and pending:
        for mid, name in created:
            if name in pending and name not in retried:
                trigger(mid)
                retried.add(name)
    time.sleep(1)

if any(st != "up" for st in statuses.values()):
    for mid, name in created:
        _, mon = call("GET", f"/api/monitors/{mid}")
        _, hb = call("GET", f"/api/monitors/{mid}/heartbeats?limit=3")
        print("FAILED", name, mon["monitor"].get("last_status"), hb, file=sys.stderr)
    raise SystemExit(f"monitor smoke test failed: {statuses}")

for mid, name in created:
    _, mon = call("GET", f"/api/monitors/{mid}")
    m = mon["monitor"]
    print(f"monitor up: {name} ({m['kind']}) latency={m.get('last_latency_ms'):.2f}ms")
PY

echo "==> Checking graceful ping failure without NET_RAW (--cap-drop=ALL)"
docker run -d --name "$NO_CAP_NAME" \
  --cap-drop=ALL \
  -p "127.0.0.1:${NO_CAP_PORT}:8080" \
  -e "BUPTIME_ADMIN_PASSWORD=${PASS}" \
  "$IMAGE" >/dev/null

if ! wait_healthy "$NO_CAP_PORT" "$WORK/health-nocap.json"; then
  echo "container without capabilities did not become healthy" >&2
  docker logs "$NO_CAP_NAME" >&2 || true
  exit 1
fi

python3 - "$NO_CAP_PORT" "$WORK/cookies-nocap.txt" "$PASS" <<'PY'
import http.cookiejar
import json
import sys
import time
import urllib.request

port, cookie_path, password = sys.argv[1:4]
base = f"http://127.0.0.1:{port}"
jar = http.cookiejar.CookieJar()
opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))

def call(method, path, payload=None):
    data = None
    headers = {}
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    with opener.open(req, timeout=10) as resp:
        raw = resp.read()
        return resp.status, (json.loads(raw) if raw else None)

call("POST", "/api/auth/login", {"password": password})
status, body = call("POST", "/api/monitors", {
    "name": "smoke-ping-no-net-raw", "kind": "ping", "target": "127.0.0.1",
    "interval_sec": 60, "timeout_ms": 3000,
})
mid = body["monitor"]["id"]
call("POST", f"/api/monitors/{mid}/check")
msg = None
for _ in range(20):
    time.sleep(1)
    _, hb = call("GET", f"/api/monitors/{mid}/heartbeats?limit=1")
    rows = hb.get("heartbeats", [])
    if rows and rows[0].get("status") != "pending":
        msg = rows[0].get("message")
        assert rows[0].get("status") == "down", rows[0]
        break
assert msg, "expected ping heartbeat without NET_RAW"
assert msg in ("ping unavailable", "permission denied"), msg
print(f"no-NET_RAW ping: down ({msg})")
PY

echo "==> Smoke test passed for $IMAGE"
