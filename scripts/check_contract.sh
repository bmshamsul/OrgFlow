#!/usr/bin/env bash
# Contract check: the committed OpenAPI schema and generated client must equal a fresh regeneration.
# Everything is generated into a temporary directory and compared; committed files are never written
# (use `make schema` to regenerate them). Any failure of an export, generation, comparison or type
# check makes this script exit non-zero.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SCHEMA="$ROOT/packages/api-client/openapi.json"
GENERATED="$ROOT/packages/api-client/src/generated"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
fail() { echo "contract check FAILED: $1" >&2; exit 1; }
: "${ORGFLOW_ENV:=development}"; export ORGFLOW_ENV
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY

(cd "$ROOT/backend" && uv run python manage.py spectacular --validate --fail-on-warn \
  --format openapi-json --file "$TMP/openapi.json") || fail "OpenAPI schema export failed"
[ -s "$TMP/openapi.json" ] || fail "OpenAPI schema export produced no file"
python3 - "$SCHEMA" "$TMP/openapi.json" <<'PY' || fail 'OpenAPI schema drift: run `make schema` and commit'
import json, sys
committed, fresh = (json.load(open(p)) for p in sys.argv[1:3])
sys.exit(0 if committed == fresh else 1)
PY

(cd "$ROOT" && pnpm --filter @orgflow/api-client exec openapi-ts \
  -i "$TMP/openapi.json" -o "$TMP/generated" --no-log-file >/dev/null) || fail "client generation failed"
# The generator can exit 0 without writing anything (for example for an unreadable input).
[ -n "$(ls -A "$TMP/generated" 2>/dev/null)" ] || fail "client generation produced no output"
diff -r "$TMP/generated" "$GENERATED" >/dev/null \
  || fail 'Generated client drift: run `make schema` and commit'

(cd "$ROOT" && pnpm --filter @orgflow/api-client typecheck >/dev/null) || fail "client type check failed"
echo "contract check passed"
