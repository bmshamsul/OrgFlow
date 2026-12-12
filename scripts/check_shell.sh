#!/usr/bin/env bash
# Syntax check of every shell script (bash -n) and a compile check of the Python helpers without
# an extension, so a typo in deploy/ or scripts/ fails lint instead of failing during an upgrade.
set -euo pipefail
cd "$(dirname "$0")/.."
status=0
for f in scripts/*.sh scripts/rehearsal/*.sh deploy/*.sh deploy/bin/*; do
  [ -f "$f" ] || continue
  head -1 "$f" | grep -q 'python' && continue
  bash -n "$f" || { echo "syntax error in $f" >&2; status=1; }
done
for f in deploy/bin/orgflow-prune; do
  python3 -c "import ast,sys; ast.parse(open('$f').read())" || { echo "syntax error in $f" >&2; status=1; }
done
exit $status
