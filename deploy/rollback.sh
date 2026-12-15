#!/usr/bin/env bash
# Code rollback (maintenance-guide.md section 4): switch back to the previous release and restart.
# Only valid when the migrations of the newer release are backward compatible (release notes);
# otherwise restore the pre-upgrade database backup first (deploy/bin/orgflow-restore).
#   deploy/rollback.sh [--to /opt/orgflow/releases/X.Y.Z]
set -euo pipefail
ROOT="${ORGFLOW_ROOT:-/opt/orgflow}"; SYSTEMCTL="${SYSTEMCTL:-systemctl}"
set -a; . "${ORGFLOW_ENV_FILE:-/etc/orgflow/orgflow.env}"; set +a
TARGET=""; [ "${1:-}" = "--to" ] && TARGET="$2"
[ -n "$TARGET" ] || TARGET="$(cat "$ROOT/.previous" 2>/dev/null || true)"
[ -d "$TARGET" ] || { echo "no previous release recorded; pass --to DIR" >&2; exit 2; }
CURRENT="$(readlink -f "$ROOT/current")"
echo "[rollback] $CURRENT -> $TARGET"
ln -sfn "$TARGET" "$ROOT/current.new" && { mv -T "$ROOT/current.new" "$ROOT/current" 2>/dev/null || mv -fh "$ROOT/current.new" "$ROOT/current"; }
echo "$CURRENT" >"$ROOT/.previous"
"$SYSTEMCTL" restart orgflow-web
# A release from before the worker existed has no jobs_worker command: restarting the unit would
# make it crash every 3 seconds (Restart=always), so stop it instead.
if ( cd "$TARGET/backend" && "$TARGET/venv/bin/python" manage.py help jobs_worker >/dev/null 2>&1 ); then
  "$SYSTEMCTL" restart orgflow-worker || echo "[rollback] the worker did not restart (is orgflow-worker.service installed?)" >&2
else
  "$SYSTEMCTL" stop orgflow-worker 2>/dev/null || true
  echo "[rollback] $TARGET has no job worker; orgflow-worker is stopped (reminders and automatic closing pause until you upgrade again)" >&2
fi
smoke() { if [ -n "${ORGFLOW_SMOKE_COMMAND:-}" ]; then bash -c "$ORGFLOW_SMOKE_COMMAND"
          else curl -fsS --unix-socket "${ORGFLOW_SOCKET:-/run/orgflow/gunicorn.sock}" http://localhost/api/v1/health -H "Host: ${ORGFLOW_ALLOWED_HOSTS%%,*}" -H 'X-Forwarded-Proto: https' >/dev/null; fi; }
for _ in $(seq 1 30); do smoke 2>/dev/null && { echo "[rollback] previous release answers"; exit 0; }; sleep 1; done
echo "[rollback] the previous release does NOT answer; investigate (journalctl -u orgflow-web)" >&2; exit 1
