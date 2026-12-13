#!/usr/bin/env bash
# Local pipeline (P1-J, documented alternative while DR-23 is open): the same jobs a hosted CI would
# run, path-scoped by what changed against a base ref, with a pass/fail table and timings.
#
#   scripts/ci.sh [--base REF] [--all] [--e2e] [JOB ...]
#
# --base REF  compare with REF (default origin/main); changed = committed + uncommitted + untracked
# --all       ignore path scoping and run every job
# --e2e       also run the web E2E journeys (needs the dev DB roles and Playwright's Chromium)
# JOB ...     run only these jobs. Jobs: lint typecheck boundaries authz backend web mobile contract
#             security lockfiles e2e-web
# Required set (every job that runs must pass): all of the above. The Android emulator flows
# (make e2e-mobile) and the cross-client run (scripts/e2e-cross.sh) need an emulator and are run by hand.
# Exit status is non-zero when any job fails; every selected job runs even after a failure.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
BASE=origin/main; ALL=0; E2E=0; ONLY=()
while [ $# -gt 0 ]; do
  case "$1" in
    --base) BASE="$2"; shift 2;;
    --all) ALL=1; shift;;
    --e2e) E2E=1; shift;;
    -h|--help) sed -n 2,16p "$0"; exit 0;;
    *) ONLY+=("$1"); shift;;
  esac
done
LOGS="${CI_LOG_DIR:-$(mktemp -d)}"; mkdir -p "$LOGS"

changed() { { git diff --name-only "$BASE" -- 2>/dev/null; git ls-files --others --exclude-standard; } | sort -u; }
FILES="$(changed)"
touches() { [ "$ALL" = 1 ] || echo "$FILES" | grep -Eq "$1"; }
# Root configuration affects everything.
ROOTCFG='^(Makefile|package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|tsconfig\.base\.json|eslint\.config\.|\.pre-commit-config\.yaml|\.github/|scripts/(ci|check_|audit|secret|lock))'
BACKEND='^(backend/|deploy/|scripts/.*\.(py|sh)$)'
WEB='^(web/|packages/)'
MOBILE='^(mobile/|packages/)'
CONTRACT='^(backend/|packages/)'

wanted() {  # wanted JOB: explicit selection wins, otherwise path scoping
  local job="$1"
  if [ ${#ONLY[@]} -gt 0 ]; then printf '%s\n' "${ONLY[@]}" | grep -qx "$job"; return; fi
  if [ "$ALL" = 1 ] || echo "$FILES" | grep -Eq "$ROOTCFG"; then [ "$job" != e2e-web ] || [ "$E2E" = 1 ]; return; fi
  case "$job" in
    lint|security|lockfiles) return 0;;
    typecheck) touches "$BACKEND|$WEB|$MOBILE";;
    boundaries|backend|authz) touches "$BACKEND";;
    web) touches "$WEB";;
    mobile) touches "$MOBILE";;
    contract) touches "$CONTRACT";;
    e2e-web) [ "$E2E" = 1 ] && touches "$BACKEND|^web/|^packages/";;
  esac
}

command_for() {
  case "$1" in
    lint) echo "make lint";;
    typecheck) echo "make typecheck";;
    boundaries) echo "make check-boundaries";;
    authz) echo "cd backend && uv run pytest -q tests/test_authz_matrix.py tests/test_routes.py tests/test_registry.py tests/test_gates.py tests/test_module_config.py";;
    backend) echo "make test-backend";;
    web) echo "make test-web";;
    mobile) echo "make test-mobile";;
    contract) echo "make test-contract";;
    security) echo "make check-security";;
    lockfiles) echo "make check-lockfiles";;
    e2e-web) echo "make e2e-web";;
  esac
}

RESULTS=(); FAILED=0
for job in lint typecheck boundaries authz backend web mobile contract security lockfiles e2e-web; do
  if ! wanted "$job"; then RESULTS+=("| $job | skipped (no matching changes) | - |"); continue; fi
  start=$(date +%s)
  if bash -c "$(command_for "$job")" >"$LOGS/$job.log" 2>&1; then status=passed; else status=FAILED; FAILED=1; fi
  RESULTS+=("| $job | $status | $(( $(date +%s) - start )) s |")
  echo "[$status] $job"
done
echo; echo "base: $BASE; logs: $LOGS"
echo "| Job | Result | Time |"; echo "|---|---|---|"; printf '%s\n' "${RESULTS[@]}"
[ "$FAILED" = 0 ] || { echo "pipeline FAILED (see logs above)"; exit 1; }
echo "pipeline passed"
