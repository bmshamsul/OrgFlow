#!/usr/bin/env bash
# Seeded performance test (P1-J, extended in Phase 8): a DEDICATED throwaway database (orgflow_perf,
# recreated each run) with 500 employees, about two years of audit entries and the scaled demo
# company (scripts/perf_seed.py: every module on, a year of leave and attendance, 12 payroll runs,
# 2,000 expense claims, 3,000 invoices, 20,000 messages); times the main calls and then every GET
# endpoint of every module in process as the runtime role. Target (architecture-overview.md): p95 < 500 ms on a 2 vCPU / 4 GB VPS. This
# measures the developer machine, so read the numbers as headroom, not as a VPS result.
# Usage: scripts/perf.sh   (PERF_AUDIT_ROWS, PERF_RUNS, PERF_SWEEP_RUNS, PERF_CLAIMS, PERF_INVOICES,
# PERF_MESSAGES override the sizes). PERF_REUSE=1 keeps the seeded database, applies new migrations
# and measures again (used to compare before and after a fix). Only orgflow_perf is ever dropped.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=orgflow_perf
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=$DB
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }
if [ "${PERF_REUSE:-0}" = "1" ] && psql -d postgres -Atc "select 1 from pg_database where datname='$DB'" | grep -q 1; then
  ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
else
  dropdb --if-exists "$DB"; createdb -O orgflow_migrator "$DB"
  ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
  ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 500 >/dev/null
  ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "exec(open('$ROOT/scripts/perf_seed.py').read())"
fi
export PERF_ROOT="$ROOT"
# Seeding audit rows needs INSERT only; the measurement then runs as the runtime role.
# Request logs go to stderr/stdout as JSON lines; only the report lines are kept.
LOG="$(mktemp)"
ORGFLOW_DB_USER=orgflow_app manage shell -v0 -c "exec(open('$ROOT/scripts/perf_measure.py').read())" 2>"$LOG" | grep -vE '^[{]' >"$LOG.report" || true
if [ -s "$LOG.report" ]; then cat "$LOG.report"; else tail -20 "$LOG"; exit 1; fi
rm -f "$LOG" "$LOG.report"
