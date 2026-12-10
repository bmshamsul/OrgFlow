#!/usr/bin/env bash
# Frozen installs must succeed and reproduce the committed baselines of resolved versions.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="$ROOT/scripts/baselines"
(cd "$ROOT/backend" && uv lock --check && uv sync --frozen)
(cd "$ROOT" && pnpm install --frozen-lockfile)
if [ "${1:-}" = "--update" ]; then
  mkdir -p "$BASE"
  python3 "$ROOT/scripts/lock_baseline.py" python > "$BASE/python.txt"
  python3 "$ROOT/scripts/lock_baseline.py" js > "$BASE/js.txt"
  echo "baselines updated"; exit 0
fi
diff <(python3 "$ROOT/scripts/lock_baseline.py" python) "$BASE/python.txt"
diff <(python3 "$ROOT/scripts/lock_baseline.py" js) "$BASE/js.txt"
echo "lockfiles reproduce the committed baselines"
