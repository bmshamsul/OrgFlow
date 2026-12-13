#!/usr/bin/env bash
# P1-F walkthrough on a NEW local scratch database: bootstrap, first sign-in with forced password
# change, structure, an employee, a scoped role, and enforcement (404 out of scope, 403 for the
# Administrator on business data does not exist in Phase 1, self-assignment refused, audit feed).
# Usage: scripts/demo-admin.sh orgflow_demo_<name>   (the database must not exist; it is kept
# afterwards; remove it with: dropdb <name>). Prints status and error codes, never secrets.
set -euo pipefail
DB="${1:-}"
case "$DB" in orgflow_demo_*) ;; *) echo "give a new database name starting with orgflow_demo_" >&2; exit 2;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${ORGFLOW_DEMO_PORT:-8011}"; BASE="http://127.0.0.1:$PORT"
export ORGFLOW_ENV=development ORGFLOW_DB_NAME="$DB"
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
TMP="$(mktemp -d)"; SERVER_PID=""
cleanup() {
  # Stop the server and its reloader children (they would keep serving the old database).
  [ -n "$SERVER_PID" ] && pkill -P "$SERVER_PID" 2>/dev/null; [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null
  pkill -f "runserver 127.0.0.1:$PORT" 2>/dev/null || true
  rm -rf "$TMP"
}
trap cleanup EXIT
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }
json() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {'d': d}))" "$@"; }
step() { printf '\n== %s\n' "$1"; }
call() {  # call NAME METHOD PATH TOKEN [JSON]
  local name="$1" method="$2" path="$3" token="$4" data="${5:-}"
  local args=(-s -o "$TMP/$name.json" -w '%{http_code}' -X "$method" "$BASE/api/v1/$path" -H 'Content-Type: application/json')
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  [ -n "$data" ] && args+=(-d "$data")
  local status; status=$(curl "${args[@]}")
  local err=""; [ -s "$TMP/$name.json" ] && err=$(json "$TMP/$name.json" "d.get('error',{}).get('code','') if isinstance(d,dict) else ''" 2>/dev/null || true)
  echo "$name -> $status $err"
}
token() { json "$TMP/$1.json" "d['access_token']"; }

if curl -s -o /dev/null "$BASE/api/v1/health"; then echo "port $PORT is already in use; stop that server first" >&2; exit 2; fi

step "Scratch database, migrations as the migrator role, bootstrap (DR-36)"
createdb -O orgflow_migrator "$DB"
ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
OUT=$(ORGFLOW_DB_USER=orgflow_migrator manage bootstrap_organization --organization-name "Demo Org" --admin-email admin@example.invalid --admin-name Admin)
echo "$OUT" | sed -E 's/(one-time password: ).*/\1<printed once, hidden here>/'
TEMP=$(echo "$OUT" | sed -n 's/.*one-time password: //p')
echo "second run:"; ORGFLOW_DB_USER=orgflow_migrator manage bootstrap_organization --organization-name X --admin-email y@example.invalid 2>&1 | tail -1 || true

(cd "$ROOT/backend" && exec uv run python manage.py runserver --noreload "127.0.0.1:$PORT" >"$TMP/server.log" 2>&1) &
SERVER_PID=$!
for _ in $(seq 1 40); do curl -s "$BASE/api/v1/health" >/dev/null && break; sleep 0.25; done

step "First sign-in: everything else is blocked until the password is changed"
call admin-token POST auth/token "" "{\"email\":\"admin@example.invalid\",\"password\":\"$TEMP\"}"
ADMIN=$(token admin-token)
call blocked-before-change GET employees "$ADMIN"
NEWPW="admin passphrase $(python3 -c 'import secrets;print(secrets.token_hex(6))')"
call change-password POST auth/password/change "$ADMIN" "{\"current_password\":\"$TEMP\",\"new_password\":\"$NEWPW\"}"

step "Structure and directory as the Administrator (installation-management baseline)"
call dept-sales POST departments "$ADMIN" '{"name":"Sales","parent_id":null}'
SALES=$(json "$TMP/dept-sales.json" "d['id']")
call dept-ops POST departments "$ADMIN" '{"name":"Operations","parent_id":null}'
OPS=$(json "$TMP/dept-ops.json" "d['id']")
call branch-hq POST branches "$ADMIN" '{"name":"Head Office","code":"HQ"}'
HQ=$(json "$TMP/branch-hq.json" "d['id']")
call emp-lead POST employees "$ADMIN" "{\"employee_code\":\"S1\",\"first_name\":\"Sara\",\"department_id\":\"$SALES\",\"branch_id\":\"$HQ\"}"
LEAD=$(json "$TMP/emp-lead.json" "d['id']")
call emp-ops POST employees "$ADMIN" "{\"employee_code\":\"O1\",\"first_name\":\"Omar\",\"department_id\":\"$OPS\",\"branch_id\":\"$HQ\"}"
OMAR=$(json "$TMP/emp-ops.json" "d['id']")
call user-sara POST users "$ADMIN" "{\"email\":\"sara@example.invalid\",\"employee_id\":\"$LEAD\"}"
SARA_ID=$(json "$TMP/user-sara.json" "d['user']['id']"); SARA_TEMP=$(json "$TMP/user-sara.json" "d['temporary_password']")

step "A department-scoped role (Sales head sees Sales only)"
call role POST roles "$ADMIN" '{"name":"Department Head","grants":[{"permission":"people.employee.view","scope":"department"}]}'
ROLE=$(json "$TMP/role.json" "d['id']")
call assign POST role-assignments "$ADMIN" "{\"user_id\":\"$SARA_ID\",\"role_id\":\"$ROLE\"}"
ADMIN_ID=$(json "$TMP/admin-token.json" "d['user']['id']")
call self-assign POST role-assignments "$ADMIN" "{\"user_id\":\"$ADMIN_ID\",\"role_id\":\"$ROLE\"}"
call sara-token POST auth/token "" "{\"email\":\"sara@example.invalid\",\"password\":\"$SARA_TEMP\"}"
SARA=$(token sara-token)
SARA_NEW="sara passphrase $(python3 -c 'import secrets;print(secrets.token_hex(6))')"
call sara-change POST auth/password/change "$SARA" "{\"current_password\":\"$SARA_TEMP\",\"new_password\":\"$SARA_NEW\"}"
call sara-list GET employees "$SARA"
echo "sara sees: $(json "$TMP/sara-list.json" "[e['employee_code'] for e in d['results']]")"
call sara-sees-omar GET "employees/$OMAR" "$SARA"
call sara-users GET users "$SARA"
call effective GET "users/$SARA_ID/effective-access?permission=people.employee.view" "$ADMIN"
SUMMARY=$(json "$TMP/effective.json" 'dict((k, len(v) if isinstance(v, list) else v) for k, v in d["scope"].items())')
echo "effective scope (counts): $SUMMARY"

step "Audit feed and protections"
call audit GET "audit-entries?limit=50" "$ADMIN"
echo "recent actions: $(json "$TMP/audit.json" "sorted({e['action'] for e in d['results']})")"
call security GET "audit-entries?severity=security" "$ADMIN"
echo "security entries: $(json "$TMP/security.json" "[(e['action'], e['context'].get('outcome','ok')) for e in d['results']]")"
call roles GET roles "$ADMIN"
ADMIN_ROLE=$(json "$TMP/roles.json" 'next(r["id"] for r in d["results"] if r["is_system"])')
call admin-role-edit PATCH "roles/$ADMIN_ROLE" "$ADMIN" '{"description":"x"}'
call deactivate-last-admin POST "users/$ADMIN_ID/deactivate" "$ADMIN"
echo; echo "scratch database $DB kept; remove it with: dropdb $DB"
