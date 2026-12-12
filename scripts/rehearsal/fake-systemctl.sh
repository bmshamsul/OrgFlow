#!/usr/bin/env bash
# Stand-in for `systemctl restart orgflow-web` in the LOCAL rehearsal (scripts/rehearse-install.sh):
# stops the previous gunicorn and starts the one of $ORGFLOW_ROOT/current, as the unit would.
# systemd itself (Restart=, hardening, journald) can only be verified on the Ubuntu VM.
set -uo pipefail
[ "${1:-}" = restart ] && [ "${2:-}" = orgflow-web ] || { echo "fake-systemctl: unsupported: $*" >&2; exit 1; }
RUN="$ORGFLOW_RUN_DIR"; mkdir -p "$RUN"
if [ -f "$RUN/gunicorn.pid" ]; then kill "$(cat "$RUN/gunicorn.pid")" 2>/dev/null; sleep 1; rm -f "$RUN/gunicorn.pid" "$RUN/gunicorn.sock"; fi
set -a; . "$ORGFLOW_ENV_FILE"; set +a
cd "$ORGFLOW_ROOT/current/backend"
nohup "$ORGFLOW_ROOT/current/venv/bin/gunicorn" orgflow.wsgi:application --bind "unix:$RUN/gunicorn.sock" --umask 007 \
  --workers 2 --timeout 30 --pid "$RUN/gunicorn.pid" >>"$RUN/gunicorn.log" 2>&1 &
exit 0
