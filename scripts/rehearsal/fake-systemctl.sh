#!/usr/bin/env bash
# Stand-in for `systemctl restart orgflow-web|orgflow-worker` in the LOCAL rehearsal
# (scripts/rehearse-install.sh): stops the previous process and starts the one of
# $ORGFLOW_ROOT/current, as the unit would. systemd itself (Restart=, hardening, journald) can
# only be verified on the Ubuntu VM.
set -uo pipefail
[ "${1:-}" = restart ] || { echo "fake-systemctl: unsupported: $*" >&2; exit 1; }
RUN="$ORGFLOW_RUN_DIR"; mkdir -p "$RUN"
stop() {  # stop PIDFILE
  if [ -f "$1" ]; then kill "$(cat "$1")" 2>/dev/null; sleep 1; rm -f "$1"; fi
}
case "${2:-}" in
  orgflow-web)
    stop "$RUN/gunicorn.pid"; rm -f "$RUN/gunicorn.sock"
    set -a; . "$ORGFLOW_ENV_FILE"; set +a
    cd "$ORGFLOW_ROOT/current/backend"
    nohup "$ORGFLOW_ROOT/current/venv/bin/gunicorn" orgflow.wsgi:application --bind "unix:$RUN/gunicorn.sock" --umask 007 \
      --workers 2 --timeout 30 --pid "$RUN/gunicorn.pid" >>"$RUN/gunicorn.log" 2>&1 &
    ;;
  orgflow-worker)
    stop "$RUN/worker.pid"
    set -a; . "$ORGFLOW_ENV_FILE"; set +a
    cd "$ORGFLOW_ROOT/current/backend"
    nohup "$ORGFLOW_ROOT/current/venv/bin/python" manage.py jobs_worker --poll 1 >>"$RUN/worker.log" 2>&1 &
    echo $! >"$RUN/worker.pid"
    ;;
  *) echo "fake-systemctl: unsupported: $*" >&2; exit 1 ;;
esac
exit 0
