#!/usr/bin/env bash
# Seeded performance test (P1-J): a DEDICATED throwaway database (orgflow_perf, recreated each run)
# with 500 employees and about two years of audit entries; times typical list/detail calls in process
# as the runtime role. Target (architecture-overview.md): p95 < 500 ms on a 2 vCPU / 4 GB VPS. This
# measures the developer machine, so read the numbers as headroom, not as a VPS result.
# Usage: scripts/perf.sh   (PERF_AUDIT_ROWS, PERF_RUNS override the sizes)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=orgflow_perf
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=$DB
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }
dropdb --if-exists "$DB"; createdb -O orgflow_migrator "$DB"
ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 500 >/dev/null
# Seeding audit rows needs INSERT only; the measurement then runs as the runtime role.
# Request logs go to stderr/stdout as JSON lines; only the report lines are kept.
LOG="$(mktemp)"
ORGFLOW_DB_USER=orgflow_app manage shell -v0 -c "exec(open('$ROOT/scripts/perf_measure.py').read())" 2>"$LOG" | grep -E '^(employees:|\|)' >"$LOG.report" || true
if [ -s "$LOG.report" ]; then cat "$LOG.report"; else tail -20 "$LOG"; exit 1; fi
rm -f "$LOG" "$LOG.report"
