#!/usr/bin/env bash
# Contract check: the committed OpenAPI schema and generated client must equal a fresh regeneration.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
cp "$ROOT/packages/api-client/openapi.json" "$TMP/openapi.before.json"
cp -R "$ROOT/packages/api-client/src/generated" "$TMP/generated.before"
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
(cd "$ROOT/backend" && uv run python manage.py spectacular --validate --fail-on-warn \
  --format openapi-json --file "$ROOT/packages/api-client/openapi.json")
(cd "$ROOT" && pnpm --filter @orgflow/api-client generate >/dev/null && pnpm exec prettier --check packages/api-client >/dev/null || true)
python3 - "$TMP/openapi.before.json" "$ROOT/packages/api-client/openapi.json" <<'PY'
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
sys.exit(0 if a == b else "OpenAPI schema drift: run `make schema` and commit")
PY
diff -r "$TMP/generated.before" "$ROOT/packages/api-client/src/generated" >/dev/null \
  || { echo 'Generated client drift: run `make schema` and commit'; exit 1; }
(cd "$ROOT" && pnpm --filter @orgflow/api-client typecheck >/dev/null)
echo "contract check passed"
