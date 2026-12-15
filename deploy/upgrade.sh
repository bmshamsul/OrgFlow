#!/usr/bin/env bash
# Upgrade to a release tarball (maintenance-guide.md section 3). Run as root on the server.
#   deploy/upgrade.sh --tarball /path/orgflow-X.Y.Z.tar.gz [--yes]
# Stops on the first error. If the new release fails its smoke test after the switch, the previous
# release is switched back automatically; a database restore is NOT automatic (hard to reverse):
# the script prints the backup to restore when the migrations were not backward compatible.
# Settings (environment variables): ORGFLOW_ROOT (/opt/orgflow), ORGFLOW_ENV_FILE (/etc/orgflow/orgflow.env),
# SYSTEMCTL (systemctl), ORGFLOW_PYTHON (python3.12), ORGFLOW_SMOKE_COMMAND (default: health over the
# gunicorn socket), ORGFLOW_MIGRATOR_PASSWORD (otherwise asked on the terminal).
set -euo pipefail
ROOT="${ORGFLOW_ROOT:-/opt/orgflow}"; ENV_FILE="${ORGFLOW_ENV_FILE:-/etc/orgflow/orgflow.env}"
SYSTEMCTL="${SYSTEMCTL:-systemctl}"; PYTHON="${ORGFLOW_PYTHON:-python3.12}"
TARBALL=""; YES=0
while [ $# -gt 0 ]; do case "$1" in --tarball) TARBALL="$2"; shift 2;; --yes) YES=1; shift;; *) echo "unknown option $1" >&2; exit 2;; esac; done
[ -f "$TARBALL" ] || { echo "need --tarball FILE" >&2; exit 2; }
log() { printf '[upgrade] %s\n' "$*"; }
# One upgrade at a time (also keeps it from overlapping a backup that holds the same lock).
if command -v flock >/dev/null 2>&1; then exec 9>"${ORGFLOW_LOCK:-/run/orgflow-upgrade.lock}"; flock -n 9 || { echo "another upgrade is running" >&2; exit 2; }; fi
STAGE_NOTE="before any change"; BACKUP=""
trap 'rc=$?; [ $rc -eq 0 ] || echo "[upgrade] STOPPED ($STAGE_NOTE). Release dir: ${RELEASE:-none}; backup: ${BACKUP:-none yet}. Nothing was switched unless the log says so." >&2' EXIT
confirm() { [ "$YES" = 1 ] && return 0; read -r -p "$1 [y/N] " answer; [ "$answer" = y ]; }
smoke() { if [ -n "${ORGFLOW_SMOKE_COMMAND:-}" ]; then bash -c "$ORGFLOW_SMOKE_COMMAND"
          else curl -fsS --unix-socket "${ORGFLOW_SOCKET:-/run/orgflow/gunicorn.sock}" http://localhost/api/v1/health -H "Host: ${ORGFLOW_ALLOWED_HOSTS%%,*}" -H 'X-Forwarded-Proto: https' >/dev/null; fi; }
wait_healthy() { for _ in $(seq 1 30); do smoke 2>/dev/null && return 0; sleep 1; done; return 1; }
switch_to() { ln -sfn "$1" "$ROOT/current.new" && mv -T "$ROOT/current.new" "$ROOT/current" 2>/dev/null || mv -fh "$ROOT/current.new" "$ROOT/current"; }
# A release from before the worker existed has no jobs_worker command; restarting the unit would
# make it crash every 3 seconds (Restart=always), so it is stopped instead.
restart_worker() {
  if ( cd "$1/backend" && "$1/venv/bin/python" manage.py help jobs_worker >/dev/null 2>&1 ); then
    "$SYSTEMCTL" restart orgflow-worker || log "the worker did not restart (is orgflow-worker.service installed?)"
  else
    "$SYSTEMCTL" stop orgflow-worker 2>/dev/null || true
    log "$1 has no job worker; orgflow-worker is stopped"
  fi
}

log "1/9 verify the checksum"
( cd "$(dirname "$TARBALL")" && { sha256sum -c "$(basename "$TARBALL").sha256" || shasum -a 256 -c "$(basename "$TARBALL").sha256"; } >/dev/null )
VERSION="$(tar -xzOf "$TARBALL" --wildcards '*/VERSION' 2>/dev/null || tar -xzOf "$TARBALL" "$(tar -tzf "$TARBALL" | grep '/VERSION$' | head -1)")"
VERSION="$(echo "$VERSION" | tr -d '[:space:]')"; RELEASE="$ROOT/releases/$VERSION"
[ ! -e "$RELEASE" ] || { echo "release $VERSION is already installed at $RELEASE" >&2; exit 2; }
PREVIOUS="$(readlink -f "$ROOT/current" 2>/dev/null || true)"
log "installing $VERSION (current: ${PREVIOUS:-none})"

log "2/9 extract and build the virtualenv (the running release keeps serving)"
mkdir -p "$ROOT/releases"; tar -xzf "$TARBALL" --no-same-owner -C "$ROOT/releases"; mv "$ROOT/releases/orgflow-$VERSION" "$RELEASE"
chown -R root:root "$RELEASE" 2>/dev/null || true; chmod -R go-w "$RELEASE"; STAGE_NOTE="release extracted, nothing else changed (remove $RELEASE to retry)"
"$PYTHON" -m venv "$RELEASE/venv"
"$RELEASE/venv/bin/pip" install --quiet --disable-pip-version-check --require-hashes --no-deps -r "$RELEASE/requirements.lock"
# Compile now: the service runs on a read-only file system and must not need to write bytecode.
"$RELEASE/venv/bin/python" -m compileall -q "$RELEASE/backend"; export PYTHONDONTWRITEBYTECODE=1

log "3/9 load the environment and check the new release"
set -a; . "$ENV_FILE"; set +a
( cd "$RELEASE/backend" && "$RELEASE/venv/bin/python" manage.py check )

log "4/9 backup"
BACKUP_LOG="$(mktemp)"
"${PREVIOUS:-$RELEASE}/deploy/bin/orgflow-backup" | tee "$BACKUP_LOG"
BACKUP="$(sed -n 's/^backup written: \([^ ]*\) .*/\1/p' "$BACKUP_LOG")"; rm -f "$BACKUP_LOG"; STAGE_NOTE="backup taken, database not yet migrated"

log "5/9 migration plan"
( cd "$RELEASE/backend" && "$RELEASE/venv/bin/python" manage.py showmigrations --plan | grep -F '[ ]' || echo "(no pending migrations)" )
confirm "Apply these migrations and switch to $VERSION?" || { log "stopped before any change; release left in $RELEASE"; exit 1; }

log "6/9 migrate as the schema owner, apply grants"
STAGE_NOTE="MIGRATING: the database may be partly migrated; restore $BACKUP if unsure"
[ -n "${ORGFLOW_MIGRATOR_PASSWORD:-}" ] || { read -r -s -p "Password of orgflow_migrator: " ORGFLOW_MIGRATOR_PASSWORD; echo; }
( export ORGFLOW_DB_USER=orgflow_migrator ORGFLOW_DB_PASSWORD="$ORGFLOW_MIGRATOR_PASSWORD" PGPASSWORD="$ORGFLOW_MIGRATOR_PASSWORD"  # secret-scan: allow (variable reference, no value)
  cd "$RELEASE/backend" && "$RELEASE/venv/bin/python" manage.py migrate --noinput
  psql -X -h "${ORGFLOW_DB_HOST:-127.0.0.1}" -p "${ORGFLOW_DB_PORT:-5432}" -U orgflow_migrator -d "$ORGFLOW_DB_NAME" -v ON_ERROR_STOP=1 \
    -v app_role="${ORGFLOW_DB_APP_ROLE:-orgflow_app}" -f "$RELEASE/deploy/db-grants.sql" >/dev/null )
unset ORGFLOW_MIGRATOR_PASSWORD

log "7/9 switch and restart"
STAGE_NOTE="migrated, switching"; switch_to "$RELEASE"
"$SYSTEMCTL" restart orgflow-web
restart_worker "$RELEASE"
log "8/9 smoke test"
if wait_healthy && ( cd "$RELEASE/backend" && "$RELEASE/venv/bin/python" manage.py orgflow_verify_install ${ORGFLOW_VERIFY_ARGS:-} >/dev/null ); then
  log "smoke test passed"; echo "$PREVIOUS" >"$ROOT/.previous"   # recorded only for a release that works
else
  log "SMOKE TEST FAILED: switching back to ${PREVIOUS:-nothing}"
  if [ -n "$PREVIOUS" ]; then switch_to "$PREVIOUS"; "$SYSTEMCTL" restart orgflow-web; restart_worker "$PREVIOUS"; wait_healthy && log "previous release serves again" || log "previous release does NOT answer: investigate now"; fi
  log "The OLD code now runs on the NEW schema. That is safe only if the new migrations were additive. If in doubt, stop the service and restore the database from $BACKUP (deploy/bin/orgflow-restore; confirm the target first); anything written since the backup is lost."
  STAGE_NOTE="smoke test failed, switched back"
  exit 1
fi
log "9/9 keep the current and the previous release; older ones can be removed after a week"
ls -1dt "$ROOT"/releases/*/ | sed -n '3,$p' | sed 's/^/  removable: /'
log "upgraded to $VERSION; backup before the upgrade: $BACKUP"
