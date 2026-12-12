#!/usr/bin/env bash
# Gate proofs (P1-J): each deliberate break must make its gate FAIL, and the repository is restored
# afterwards. Needs a clean working tree (commit or stash first); touches only the files named below.
#   scripts/gate-proofs.sh
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
[ -z "$(git status --porcelain)" ] || { echo "working tree must be clean; commit or stash first" >&2; exit 2; }
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
export ORGFLOW_ENV=development
RESULTS=(); BAD=0; ADDED=()
restore() {
  git checkout -q -- . 2>/dev/null
  for f in "${ADDED[@]:-}"; do [ -n "$f" ] && { git rm -q --cached -f "$f" 2>/dev/null; rm -f "$f"; }; done
  ADDED=()
}
trap restore EXIT

# prove NAME "gate command" -- the break is applied by the caller before calling prove
prove() {
  local name="$1" gate="$2"
  if bash -c "$gate" >/tmp/gate-proof.log 2>&1; then
    RESULTS+=("| $name | **NOT CAUGHT** | $gate |"); BAD=1
  else
    local why; why="$(grep -E -i -m1 'undeclared|drift|BROKEN|possible|error TS|dangerously|rules-of-hooks|no-restricted|FAILED|Error' /tmp/gate-proof.log | cut -c1-110 | tr '|' '/')"
    RESULTS+=("| $name | caught: ${why:-exit status only} | $gate |")
  fi
  restore
}

# 1. A route without a declaration (module, feature, access).
cat >> backend/orgflow/urls.py <<'PY'

from django.urls import path as _p  # noqa: E402
from rest_framework.views import APIView as _V  # noqa: E402

urlpatterns.append(_p("api/v1/undeclared", _V.as_view()))
PY
prove "route without a declaration" "cd backend && uv run python manage.py check"

# 2. Contract drift: an API field changes without regenerating the schema and client.
python3 - <<'PY'
p = "backend/orgflow/modules/accounts/admin_api.py"
s = open(p).read()
s = s.replace('"category": serializers.CharField(),', '"category": serializers.CharField(),\n        "gate_proof": serializers.CharField(),', 1)
open(p, "w").write(s)
PY
prove "contract drift (schema not regenerated)" "make test-contract"

# 3. Module boundary violation: a module imports another module's internals.
cat >> backend/orgflow/modules/organization/services.py <<'PY'

from orgflow.modules.people.models import Employee as _Internal  # noqa: E402,F401
PY
prove "boundary violation (module imports another module's model)" "make check-boundaries"

# 4. A planted secret in a tracked file (the key is assembled here so this script carries none).
F=docs/gate-proof-secret.txt; printf 'key=%s%s\n' "AKIA" "ABCDEFGHIJKLMNOP" >"$F"; git add "$F"; ADDED+=("$F")
prove "planted secret" "git ls-files -z | xargs -0 python3 scripts/secret_scan.py"

# 5. A TypeScript type error in the web client.
printf '\nexport const gateProof: number = "not a number";\n' >>web/src/permissions.ts
prove "web type error" "make typecheck"

# 6. Raw HTML injection in the web client (banned by lint).
cat >web/src/GateProof.tsx <<'TSX'
export function GateProof({ html }: { html: string }) {
  return <div dangerouslySetInnerHTML={{ __html: html }} />;
}
TSX
git add web/src/GateProof.tsx; ADDED+=(web/src/GateProof.tsx)
prove "dangerouslySetInnerHTML" "pnpm exec eslint web/src"

# 7. A route added to the matrix test's world but not to the matrix: reuse the undeclared-route meta test.
cat >> backend/orgflow/modules/people/urls.py <<'PY'

from django.urls import path as _q  # noqa: E402
from rest_framework.views import APIView as _W  # noqa: E402

urlpatterns.append(_q("gate-proof", _W.as_view()))
PY
prove "route missing from the authorization matrix" "cd backend && uv run pytest -q tests/test_authz_matrix.py tests/test_routes.py"

echo; echo "| Break | Result (first matching line of the gate output) | Gate |"; echo "|---|---|---|"; printf '%s\n' "${RESULTS[@]}"
[ "$BAD" = 0 ] && echo "all gates caught their break" || { echo "AT LEAST ONE BREAK WAS NOT CAUGHT"; exit 1; }
git status --porcelain | grep . && echo "WARNING: tree not clean after proofs" || echo "working tree restored"
