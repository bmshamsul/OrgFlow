#!/usr/bin/env bash
# Walks web login (CSRF, cookie flags), mobile token obtain, forced password change, refresh
# rotation, refresh-token reuse (family revocation) and deactivation against a LOCAL dev server.
# Usage: make migrate && make dev-server (other terminal), then scripts/demo-auth.sh
# Creates a throwaway user on the local development database only (create_dev_user refuses
# anywhere else). Prints status codes and error codes, never tokens or passwords.
set -euo pipefail
BASE="${ORGFLOW_DEMO_URL:-http://127.0.0.1:8000}"
case "$BASE" in http://127.0.0.1:*|http://localhost:*) ;; *) echo "local servers only" >&2; exit 2;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export ORGFLOW_ENV=development
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
EMAIL="demo-$(date +%s)@example.invalid"
NEWPW="demo passphrase $(python3 -c 'import secrets;print(secrets.token_hex(6))')"
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }
json() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {'d': d}))" "$@"; }
step() { printf '\n== %s\n' "$1"; }
call() {  # call NAME METHOD PATH [curl args...]; prints "NAME -> status [error code]"
  local name="$1" method="$2" path="$3"; shift 3
  local status; status=$(curl -s -o "$TMP/$name.json" -w '%{http_code}' -X "$method" "$BASE$path" "$@")
  local err=""; [ -s "$TMP/$name.json" ] && err=$(json "$TMP/$name.json" "d.get('error',{}).get('code','') if isinstance(d,dict) else ''" 2>/dev/null || true)
  echo "$name -> $status ${err}"
}

step "Create a development user (temporary password, must change at first login)"
TEMP=$(manage create_dev_user --email "$EMAIL" | sed -n 's/.*temporary password: //p')
echo "user $EMAIL created"

step "Mobile: obtain tokens with the temporary password"
call token POST /api/v1/auth/token -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$TEMP\",\"device_label\":\"demo\"}"
ACCESS=$(json "$TMP/token.json" "d['access_token']"); REFRESH1=$(json "$TMP/token.json" "d['refresh_token']")
echo "must_change_password = $(json "$TMP/token.json" "d['user']['must_change_password']")"
call change-password POST /api/v1/auth/password/change -H "Authorization: Bearer $ACCESS" \
  -H 'Content-Type: application/json' -d "{\"current_password\":\"$TEMP\",\"new_password\":\"$NEWPW\"}"

step "Mobile: refresh rotation"
call refresh-1 POST /api/v1/auth/token/refresh -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$REFRESH1\"}"
ACCESS2=$(json "$TMP/refresh-1.json" "d['access_token']")
call me-with-new-access GET /api/v1/me -H "Authorization: Bearer $ACCESS2"
call me-with-old-access GET /api/v1/me -H "Authorization: Bearer $ACCESS"

step "Mobile: reuse of the old refresh token revokes the whole family"
call reuse-old-refresh POST /api/v1/auth/token/refresh -H 'Content-Type: application/json' -d "{\"refresh_token\":\"$REFRESH1\"}"
call me-after-reuse GET /api/v1/me -H "Authorization: Bearer $ACCESS2"

step "Web: CSRF, login, cookie flags"
curl -s -c "$TMP/jar" -o "$TMP/csrf.json" "$BASE/api/v1/auth/csrf"
CSRF=$(json "$TMP/csrf.json" "d['csrf_token']")
call login-without-csrf POST /api/v1/auth/login -b "$TMP/jar" -H 'Content-Type: application/json' \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$NEWPW\"}"
curl -s -i -b "$TMP/jar" -c "$TMP/jar" -X POST "$BASE/api/v1/auth/login" -H "X-CSRFToken: $CSRF" \
  -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$NEWPW\"}" -o "$TMP/login.txt"
sed -n '1p' "$TMP/login.txt"
grep -i '^set-cookie: orgflow_session' "$TMP/login.txt" | sed -E 's/(orgflow_session=)[^;]+/\1<redacted>/'
grep -i '^cache-control' "$TMP/login.txt"
call web-me GET /api/v1/me -b "$TMP/jar"

step "Deactivation: a live web session and a live token family both fail on the next request"
call token-2 POST /api/v1/auth/token -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$NEWPW\"}"
ACCESS3=$(json "$TMP/token-2.json" "d['access_token']")
manage shell -c "from orgflow.modules.accounts.interface import User, deactivate_user; deactivate_user(User.objects.get(email='$EMAIL').pk)" >/dev/null
echo "user deactivated (service call)"
call web-me-after-deactivation GET /api/v1/me -b "$TMP/jar"
call mobile-me-after-deactivation GET /api/v1/me -H "Authorization: Bearer $ACCESS3"
call login-after-deactivation POST /api/v1/auth/token -H 'Content-Type: application/json' -d "{\"email\":\"$EMAIL\",\"password\":\"$NEWPW\"}"
