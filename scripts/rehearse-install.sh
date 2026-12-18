#!/usr/bin/env bash
# LOCAL rehearsal of the install, upgrade, rollback and failure handling (P1-K) in a temporary
# prefix on this machine, with the stand-in scripts/rehearsal/fake-systemctl.sh. It runs the real
# deploy/ scripts against the real release tarball and a throwaway database (orgflow_rehearse), as
# ORGFLOW_ENV=production. What it cannot show: systemd (units, Restart=, hardening), nginx, TLS, the
# firewall, Ubuntu packages. Those need the PO-supplied Ubuntu 24.04 VM.
# Needs age, uv, pip access to PyPI (hash-pinned installs), a local PostgreSQL with the dev roles.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=orgflow_rehearse
WORK="$(mktemp -d)"; REL="$WORK/opt/orgflow"; ETC="$WORK/etc"; RUN="$WORK/run"; TARB="$WORK/tarballs"
mkdir -p "$REL" "$ETC" "$RUN" "$TARB" "$WORK/backups"
SOCK="$RUN/gunicorn.sock"; FAKE="$ROOT/scripts/rehearsal/fake-systemctl.sh"
PYTHON="$(cd "$ROOT/backend" && uv python find 3.12)"
cleanup() { [ -n "${PROBE_PID:-}" ] && kill "$PROBE_PID" 2>/dev/null || true; [ -f "$RUN/gunicorn.pid" ] && kill "$(cat "$RUN/gunicorn.pid")" 2>/dev/null || true; [ -f "$RUN/worker.pid" ] && kill "$(cat "$RUN/worker.pid")" 2>/dev/null || true; pkill -f "$WORK" 2>/dev/null || true; dropdb --if-exists $DB 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT
step() { printf '\n== %s\n' "$1"; }
fail() { echo "REHEARSAL FAILED: $1"; exit 1; }
export ORGFLOW_ROOT="$REL" ORGFLOW_ENV_FILE="$ETC/orgflow.env" ORGFLOW_RUN_DIR="$RUN" SYSTEMCTL="$FAKE" ORGFLOW_PYTHON="$PYTHON" ORGFLOW_SOCKET="$SOCK"
HOSTNAME_UNDER_TEST=orgflow.rehearsal.test
get() { curl -fsS --unix-socket "$SOCK" -H "Host: $HOSTNAME_UNDER_TEST" -H 'X-Forwarded-Proto: https' "$@"; }
healthy() { for _ in $(seq 1 30); do get http://localhost/api/v1/health >/dev/null 2>&1 && return 0; sleep 1; done; return 1; }

step "release tarballs: 0.1.0 (this tree), 0.1.1 (adds a nullable column), 0.1.2 (fails at start-up)"
"$ROOT/scripts/build-release.sh" --out "$TARB" | tail -1
derive() {  # derive VERSION DIR : a copy of the tree that the build script packages
  mkdir -p "$2/web" && ( cd "$ROOT" && tar -cf - --exclude='.venv' --exclude='__pycache__' backend deploy ) | ( cd "$2" && tar -xf - ) && cp -R "$ROOT/web/dist" "$2/web/dist"
}
LATEST="$(ls "$ROOT/backend/orgflow/modules/organization/migrations" | grep -E '^[0-9]{4}_' | sort | tail -1 | sed 's/\.py$//')"
derive 0.1.1 "$WORK/src-v2"
cat >"$WORK/src-v2/backend/orgflow/modules/organization/migrations/0900_rehearsal_column.py" <<PY
from django.db import migrations


class Migration(migrations.Migration):
    """Forward-compatible: a nullable column the old release never reads."""

    dependencies = [("organization", "$LATEST")]
    operations = [migrations.RunSQL(
        "ALTER TABLE organization_organization ADD COLUMN rehearsal_note text NULL",
        "ALTER TABLE organization_organization DROP COLUMN rehearsal_note")]
PY
"$ROOT/scripts/build-release.sh" --source "$WORK/src-v2" --version 0.1.1 --skip-web-build --out "$TARB" | tail -1
derive 0.1.2 "$WORK/src-v3"; echo 'raise RuntimeError("rehearsal: this release fails at start-up")' >>"$WORK/src-v3/backend/orgflow/wsgi.py"
"$ROOT/scripts/build-release.sh" --source "$WORK/src-v3" --version 0.1.2 --skip-web-build --out "$TARB" | tail -1

step "first installation of 0.1.0 as the deployment guide describes (production settings)"
dropdb --if-exists $DB; createdb -O orgflow_migrator $DB
age-keygen -o "$WORK/backup-key.txt" 2>"$WORK/pub"; RECIPIENT="$(sed -n 's/^Public key: //p' "$WORK/pub")"
umask 027
cat >"$ETC/orgflow.env" <<ENV
ORGFLOW_ENV=production
ORGFLOW_SECRET_KEY=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')
ORGFLOW_ALLOWED_HOSTS=$HOSTNAME_UNDER_TEST
ORGFLOW_PUBLIC_URL=https://$HOSTNAME_UNDER_TEST
ORGFLOW_BEHIND_PROXY=true
ORGFLOW_DB_NAME=$DB
ORGFLOW_DB_USER=orgflow_app
ORGFLOW_DB_PASSWORD=
ORGFLOW_DB_HOST=localhost
ORGFLOW_DB_PORT=5432
ORGFLOW_FILES_DIR=$WORK/files
ORGFLOW_FILES_ACCEL_PREFIX=/protected-files
ORGFLOW_BACKUP_DIR=$WORK/backups
ORGFLOW_BACKUP_AGE_RECIPIENT=$RECIPIENT
ENV
chmod 600 "$ETC/orgflow.env"; install -d -m 0750 "$WORK/files"; ls -l "$ETC/orgflow.env" | awk '{print "  env file:", $1}'
mkdir -p "$REL/releases"; tar -xzf "$TARB/orgflow-0.1.0.tar.gz" -C "$REL/releases"; mv "$REL/releases/orgflow-0.1.0" "$REL/releases/0.1.0"
"$PYTHON" -m venv "$REL/releases/0.1.0/venv"
"$REL/releases/0.1.0/venv/bin/pip" install --quiet --disable-pip-version-check --require-hashes --no-deps -r "$REL/releases/0.1.0/requirements.lock"
ln -sfn "$REL/releases/0.1.0" "$REL/current"; echo "  installed packages: $("$REL/current/venv/bin/pip" list --format=freeze | wc -l | tr -d ' ') (hash-verified)"
echo | "$REL/current/deploy/bin/orgflow-manage" --as-migrator migrate -v0 2>&1 | grep -v "^Password" | tail -2
psql -X -h localhost -U orgflow_migrator -d $DB -v ON_ERROR_STOP=1 -v app_role=orgflow_app -f "$REL/current/deploy/db-grants.sql" >/dev/null && echo "  grants applied"
BOOT="$("$REL/current/deploy/bin/orgflow-manage" bootstrap_organization --organization-name "Rehearsal Org" --admin-email admin@example.invalid)"
ADMIN_PW="$(echo "$BOOT" | sed -n 's/.*one-time password: //p')"; echo "  bootstrap ran as the runtime role; one-time password captured (not printed)"
"$FAKE" restart orgflow-web; healthy || fail "the first release does not answer"; echo "  /api/v1/health answers over the unix socket"
"$REL/current/deploy/bin/orgflow-manage" orgflow_verify_install --web-root "$REL/current/web" --env-file "$ETC/orgflow.env" 2>&1 | sed 's/^/  /'
TOKEN_JSON="$(get -X POST -H 'Content-Type: application/json' -d "{\"email\":\"admin@example.invalid\",\"password\":\"$ADMIN_PW\"}" http://localhost/api/v1/auth/token)" || fail "token login failed"
ACCESS="$(echo "$TOKEN_JSON" | python3 -c 'import json,sys; print(json.load(sys.stdin)["access_token"])')"
get -H "Authorization: Bearer $ACCESS" http://localhost/api/v1/me | python3 -c 'import json,sys; d=json.load(sys.stdin); print("  signed in as", d["user"]["email"], "| must change password:", d["user"]["must_change_password"], "| roles:", [r["name"] for r in d["roles"]])'
unset ACCESS TOKEN_JSON BOOT

step "every optional module on (the worker, the checks and the upgrade below then run with all of them)"
"$REL/current/deploy/bin/orgflow-manage" shell -v0 -c "exec(open('$ROOT/scripts/enable_all_modules.py').read())" 2>&1 | grep -v '^{' | sed 's/^/  /'
"$REL/current/deploy/bin/orgflow-manage" orgflow_verify_install --web-root "$REL/current/web" --env-file "$ETC/orgflow.env" 2>&1 | grep -E "module migrations|files directory|jobs worker|push|FAIL|verification" | sed 's/^/  /'

step "background worker: periodic jobs run, a killed worker is replaced and its job is recovered"
"$FAKE" restart orgflow-worker
jobs_count() { psql -X -h localhost -U orgflow_migrator -d $DB -At -c "$1"; }
for _ in $(seq 1 30); do [ "$(jobs_count "SELECT count(*) FROM jobs_job WHERE status='succeeded'")" -ge 3 ] && break; sleep 1; done
[ "$(jobs_count "SELECT count(*) FROM jobs_job WHERE status='succeeded'")" -ge 3 ] || fail "the worker ran no periodic jobs (see $RUN/worker.log)"
jobs_count "SELECT '  ' || task || ': ' || status FROM jobs_job ORDER BY task" | sort -u
[ "$(jobs_count "SELECT count(*) FROM jobs_job WHERE status='failed'")" = 0 ] || fail "a periodic job failed"
# kill -9 the worker in the middle of a job: a stale heartbeat and a running row stay behind.
kill -9 "$(cat "$RUN/worker.pid")"; sleep 1
jobs_count "INSERT INTO jobs_job (id, created_at, updated_at, task, module, args, run_at, lock, status, attempts, max_attempts, last_error, started_at, heartbeat_at, request_id) VALUES (gen_random_uuid(), now(), now(), 'files.purge_unlinked', 'files', '{}', now(), '', 'running', 1, 2, '', now() - interval '10 minutes', now() - interval '10 minutes', '')" >/dev/null
"$FAKE" restart orgflow-worker
for _ in $(seq 1 40); do [ "$(jobs_count "SELECT count(*) FROM jobs_job WHERE status='running'")" = 0 ] && break; sleep 1; done
[ "$(jobs_count "SELECT count(*) FROM jobs_job WHERE status='running'")" = 0 ] || fail "the stale job was not recovered"
echo "  the job left running by the killed worker was taken back and finished"
VERIFY="$("$REL/current/deploy/bin/orgflow-manage" orgflow_verify_install --web-root "$REL/current/web" --env-file "$ETC/orgflow.env" 2>&1)"
echo "$VERIFY" | grep -E "module migrations|jobs worker|files directory" | sed 's/^/  /'
echo "$VERIFY" | grep -q "PASS  jobs worker: .* periodic tasks" || fail "the verification does not see the running worker"
echo "$VERIFY" | grep -q "PASS  module migrations" || fail "the verification does not confirm the module migrations"
echo "$VERIFY" | grep -q "FAIL" && fail "the verification reports a failure with all modules on"

step "upgrade 0.1.0 -> 0.1.1 with a forward-compatible migration"
ORGFLOW_MIGRATOR_PASSWORD=unused-local ORGFLOW_VERIFY_ARGS="--web-root $REL/current/web" "$ROOT/deploy/upgrade.sh" --tarball "$TARB/orgflow-0.1.1.tar.gz" --yes 2>&1 | sed 's/^/  /'
[ "$(basename "$(readlink -f "$REL/current")")" = 0.1.1 ] || fail "current is not 0.1.1"
psql -X -h localhost -U orgflow_migrator -d $DB -At -c "SELECT 'column rehearsal_note exists: ' || count(*) FROM information_schema.columns WHERE table_name='organization_organization' AND column_name='rehearsal_note'" | sed 's/^/  /'
ls "$WORK"/backups/orgflow-*.dump.age | wc -l | awk '{print "  backups taken by the upgrade:", $1}'

step "code rollback to 0.1.0 (the database keeps the new column; the old code must still work)"
"$ROOT/deploy/rollback.sh" 2>&1 | sed 's/^/  /'
[ "$(basename "$(readlink -f "$REL/current")")" = 0.1.0 ] || fail "current is not 0.1.0 after the rollback"
get http://localhost/api/v1/system/info | python3 -c 'import json,sys; print("  server answers as version", json.load(sys.stdin)["server_version"])'
"$REL/current/deploy/bin/orgflow-manage" orgflow_verify_install 2>&1 | grep -E "PASS  (migrations|audit)|FAIL|verification" | sed 's/^/  /' || true

step "a release that fails at start-up is rolled back automatically"
set +e
ORGFLOW_MIGRATOR_PASSWORD=unused-local ORGFLOW_VERIFY_ARGS="" "$ROOT/deploy/upgrade.sh" --tarball "$TARB/orgflow-0.1.2.tar.gz" --yes >"$WORK/bad-upgrade.txt" 2>&1; STATUS=$?
set -e
sed 's/^/  /' "$WORK/bad-upgrade.txt" | grep -E "SMOKE|switching|previous|restore|upgrade\]" | head
[ "$STATUS" != 0 ] || fail "the broken release was accepted"
[ "$(basename "$(readlink -f "$REL/current")")" = 0.1.0 ] || fail "the broken release is still current"
healthy && echo "  upgrade exit status $STATUS; the previous release answers again"

step "nginx in front: TLS with a throwaway self-signed certificate, ports 8443 and 8080 instead of 443 and 80"
if ! command -v nginx >/dev/null 2>&1; then echo "  nginx is not installed here: skipped (install it to run this part)"; else
NG="$WORK/nginx"; mkdir -p "$NG/snippets" "$NG/certs" "$NG/tmp"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 -keyout "$NG/certs/privkey.pem" -out "$NG/certs/fullchain.pem" \
  -subj "/CN=$HOSTNAME_UNDER_TEST" -addext "subjectAltName=DNS:$HOSTNAME_UNDER_TEST" 2>/dev/null
cp "$ROOT"/deploy/nginx/orgflow-security-headers.conf "$NG/snippets/"; sed "s#/etc/nginx/snippets#$NG/snippets#g" "$ROOT/deploy/nginx/orgflow-proxy.conf" >"$NG/snippets/orgflow-proxy.conf"
sed -e "s#__DOMAIN__#$HOSTNAME_UNDER_TEST#g" -e "s#/etc/letsencrypt/live/$HOSTNAME_UNDER_TEST#$NG/certs#" \
    -e "s#/etc/nginx/snippets#$NG/snippets#g" -e "s#unix:/run/orgflow/gunicorn.sock#unix:$SOCK#" \
    -e "s#/opt/orgflow/current/web#$REL/current/web#" -e "s#alias /var/lib/orgflow/files/;#alias $WORK/files/;#" -e "s#listen 80;#listen 8080;#" -e "s#listen \[::\]:80;#listen [::]:8080;#" \
    -e "s#listen 443 ssl;#listen 8443 ssl;#" -e "s#listen \[::\]:443 ssl;#listen [::]:8443 ssl;#" \
    -e "s#https://\$host\$request_uri#https://\$host:8443\$request_uri#" -e "s#root /var/www/html;#root $NG/tmp;#" \
    "$ROOT/deploy/nginx/orgflow.conf.template" >"$NG/orgflow.conf"
# The file download path: a stand-in application answers like the API does (X-Accel-Redirect plus
# Content-Type and Content-Disposition) behind the very /protected-files/ location of the template.
PROBE_PORT="$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')"; mkdir -p "$WORK/files/probe"; printf 'probe-content' >"$WORK/files/probe/hello.txt"
python3 - "$PROBE_PORT" >/dev/null 2>&1 <<'PY' &
import http.server, sys
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("X-Accel-Redirect", "/protected-files/probe/hello.txt")
        self.send_header("Content-Type", "text/plain")
        self.send_header("Content-Disposition", 'attachment; filename="hello.txt"')
        self.send_header("Cache-Control", "private, no-store")
        self.end_headers()
    def log_message(self, *a): pass
http.server.HTTPServer(("127.0.0.1", int(sys.argv[1])), H).serve_forever()
PY
PROBE_PID=$!
PROBE_LOCATION="$(sed -n '/location \/protected-files\//,/^    }/p' "$NG/orgflow.conf")"
MIME="$(ls /etc/nginx/mime.types /opt/homebrew/etc/nginx/mime.types 2>/dev/null | head -1 || true)"
cat >"$NG/nginx.conf" <<CONF
worker_processes 1; pid $NG/nginx.pid; error_log $NG/error.log;
events { worker_connections 64; }
http { include $MIME; access_log $NG/access.log;
  client_body_temp_path $NG/tmp/body; proxy_temp_path $NG/tmp/proxy; fastcgi_temp_path $NG/tmp/fcgi; uwsgi_temp_path $NG/tmp/uwsgi; scgi_temp_path $NG/tmp/scgi;
  include $NG/orgflow.conf;
  server { listen 127.0.0.1:8444; $PROBE_LOCATION
    location = /probe { proxy_pass http://127.0.0.1:$PROBE_PORT; } } }
CONF
nginx -t -c "$NG/nginx.conf" 2>&1 | sed 's/^/  /'
sed -i.bak "s#^ORGFLOW_PUBLIC_URL=.*#ORGFLOW_PUBLIC_URL=https://$HOSTNAME_UNDER_TEST:8443#" "$ETC/orgflow.env"; rm -f "$ETC/orgflow.env.bak"
"$FAKE" restart orgflow-web; healthy || fail "the API does not answer after the settings change"
nginx -c "$NG/nginx.conf"; sleep 1
W=(curl -sk --resolve "$HOSTNAME_UNDER_TEST:8443:127.0.0.1" --resolve "$HOSTNAME_UNDER_TEST:8080:127.0.0.1"); B="https://$HOSTNAME_UNDER_TEST:8443"
code() { "${W[@]}" -o /dev/null -w '%{http_code}' "$@"; }
chk() { [ "$2" = "$3" ] && echo "  PASS  $1 ($3)" || { echo "  FAIL  $1: expected $3, got $2"; NGFAIL=1; }; }
NGFAIL=0
chk "HTTP redirects to HTTPS" "$(code "http://$HOSTNAME_UNDER_TEST:8080/")" 301
chk "web client index" "$(code "$B/")" 200
chk "single-page fallback for an unknown path" "$(code "$B/employees/123")" 200
chk "the API through the proxy" "$(code "$B/api/v1/health")" 200
chk "a missing build asset is a 404, not index.html" "$(code "$B/assets/nope.js")" 404
HDRS="$("${W[@]}" -sI "$B/")"
for h in "content-security-policy:.*frame-ancestors 'none'" "strict-transport-security" "x-content-type-options: nosniff" "x-frame-options: DENY"; do
  echo "$HDRS" | grep -qi "$h" && echo "  PASS  header $h" || { echo "  FAIL  header $h"; NGFAIL=1; }; done
echo "$HDRS" | grep -qi "^server: nginx/" && { echo "  FAIL  server version is shown"; NGFAIL=1; } || echo "  PASS  server version is hidden"
"${W[@]}" -sI "$B/api/v1/health" | grep -qi "cache-control: no-store" && echo "  PASS  API responses are not cached" || { echo "  FAIL  API cache header"; NGFAIL=1; }
JAR="$WORK/cookies.txt"; CSRF="$("${W[@]}" -c "$JAR" "$B/api/v1/auth/csrf" | python3 -c 'import json,sys; print(json.load(sys.stdin)["csrf_token"])')"
LOGIN="$("${W[@]}" -b "$JAR" -c "$JAR" -o /dev/null -w '%{http_code}' -X POST -H "X-CSRFToken: $CSRF" -H "Origin: $B" -H 'Content-Type: application/json' -d "{\"email\":\"admin@example.invalid\",\"password\":\"$ADMIN_PW\"}" "$B/api/v1/auth/login")"
chk "web login with CSRF over HTTPS" "$LOGIN" 200
grep -q "__Host-orgflow_session" "$JAR" && echo "  PASS  session cookie has the __Host- prefix" || { echo "  FAIL  __Host- cookie"; NGFAIL=1; }
awk '/__Host-orgflow_session/ {print ($1 ~ /^#HttpOnly_/) ? "  PASS  session cookie is HttpOnly" : "  FAIL  session cookie is not HttpOnly"}' "$JAR"
chk "signed-in /me with the cookie" "$(code -b "$JAR" "$B/api/v1/me")" 200
chk "a state-changing call without the CSRF header is refused" "$(code -b "$JAR" -X POST -H 'Content-Type: application/json' -d '{}' "$B/api/v1/auth/logout")" 403
chk "the internal file location cannot be requested from outside" "$(code "$B/protected-files/probe/hello.txt")" 404
chk "an upload within 12 MB reaches the application (not refused by nginx)" "$(head -c 11000000 /dev/zero | "${W[@]}" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/octet-stream' --data-binary @- "$B/api/v1/files")" 401
chk "an upload above 12 MB is refused by nginx" "$(head -c 13000000 /dev/zero | "${W[@]}" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/octet-stream' --data-binary @- "$B/api/v1/files")" 413
chk "other API calls keep the 1 MB limit" "$(head -c 2000000 /dev/zero | "${W[@]}" -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/octet-stream' --data-binary @- "$B/api/v1/me")" 413
PH="$(curl -s -D - -o "$WORK/probe.out" http://127.0.0.1:8444/probe)"
[ "$(cat "$WORK/probe.out")" = "probe-content" ] && echo "  PASS  X-Accel-Redirect serves the file from the file store" || { echo "  FAIL  X-Accel-Redirect did not serve the file"; NGFAIL=1; }
for h in "content-disposition: attachment; filename=\"hello.txt\"" "x-content-type-options: nosniff" "content-security-policy: default-src 'none'; sandbox" "content-type: text/plain" "cache-control: private, no-store"; do
  echo "$PH" | grep -qi "^$h" && echo "  PASS  download header $h" || { echo "  FAIL  download header $h"; NGFAIL=1; }
done
LIMITED=0; for _ in $(seq 1 60); do [ "$(code -X POST -H 'Content-Type: application/json' -d '{}' "$B/api/v1/auth/login")" = 429 ] && LIMITED=$((LIMITED+1)); done
[ "$LIMITED" -gt 0 ] && echo "  PASS  nginx rate-limits the sign-in endpoints ($LIMITED of 60 rapid requests got 429)" || { echo "  FAIL  no rate limit"; NGFAIL=1; }
nginx -c "$NG/nginx.conf" -s stop; [ "$NGFAIL" = 0 ] || fail "an nginx check failed"
fi
unset ADMIN_PW

step "failure injection"
MASTER="$(cat "$RUN/gunicorn.pid")"; pkill -9 -P "$MASTER" || true; kill -9 "$MASTER"; sleep 1  # systemd stops the whole control group
get http://localhost/api/v1/health >/dev/null 2>&1 && fail "the server still answers after kill -9" || echo "  after kill -9 the API does not answer (systemd Restart=on-failure would restart it: VM only)"
"$FAKE" restart orgflow-web; healthy && echo "  restarted: the API answers again"
[ -f "$RUN/worker.pid" ] && kill -0 "$(cat "$RUN/worker.pid")" 2>/dev/null && echo "  the worker survived the web server's kill (separate unit)"
check() { ( set -a; . "$ETC/orgflow.env"; set +a; ORGFLOW_BACKUP_DIR="$WORK/backups" ORGFLOW_CHECK_SKIP_SYSTEMD=1 ORGFLOW_CHECK_DISK_PATH="$WORK" ORGFLOW_CHECK_DISK_PERCENT="$1" "$REL/current/deploy/bin/orgflow-check" 2>&1 | sed 's/^/    /' ) || true; }
echo "  orgflow-check with a 1% disk limit (the job queue is read too):"; check 1
touch -t 202001010000 "$WORK"/backups/orgflow-*.sha256
echo "  orgflow-check with a backup that is years old:"; check 100
# A worker that is gone (stopped here, as a crash would): a job due an hour ago still waits, and the
# check says so (the job is removed again).
[ -f "$RUN/worker.pid" ] && kill "$(cat "$RUN/worker.pid")" 2>/dev/null; sleep 2
jobs_count "INSERT INTO jobs_job (id, created_at, updated_at, task, module, args, run_at, lock, status, attempts, max_attempts, last_error, request_id) VALUES (gen_random_uuid(), now(), now(), 'rehearsal.stuck', 'files', '{}', now() - interval '1 hour', '', 'queued', 0, 1, '', '')" >/dev/null
echo "  orgflow-check with a job that has waited an hour:"; OUT="$(check 100)"; echo "$OUT"
echo "$OUT" | grep -q "WARN job queue: the oldest due job has waited" || fail "orgflow-check did not report the stuck job"
jobs_count "DELETE FROM jobs_job WHERE task = 'rehearsal.stuck'" >/dev/null
echo; echo "rehearsal passed"
