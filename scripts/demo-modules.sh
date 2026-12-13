#!/usr/bin/env bash
# P1-G demonstration on a NEW local scratch database with TWO gunicorn workers: a module toggle
# made through one worker is visible in every worker within the TTL, and the API answers
# MODULE_DISABLED / 200 accordingly. Uses the test settings that add the dummy modules (there are
# no implemented optional modules in Phase 1). Usage: scripts/demo-modules.sh orgflow_demo_<name>
set -euo pipefail
DB="${1:-}"
case "$DB" in orgflow_demo_*) ;; *) echo "give a new database name starting with orgflow_demo_" >&2; exit 2;; esac
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${ORGFLOW_DEMO_PORT:-8012}"; BASE="http://127.0.0.1:$PORT"
TTL=2
export ORGFLOW_ENV=test ORGFLOW_DB_NAME="$DB" ORGFLOW_MODULE_STATE_TTL_SECONDS=$TTL DJANGO_SETTINGS_MODULE=tests.settings_with_dummies
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
TMP="$(mktemp -d)"; GPID=""
cleanup() { [ -n "$GPID" ] && kill "$GPID" 2>/dev/null; rm -rf "$TMP"; }
trap cleanup EXIT
if curl -s -o /dev/null "$BASE/api/v1/health"; then echo "port $PORT is in use" >&2; exit 2; fi
manage() { (cd "$ROOT/backend" && ORGFLOW_DB_USER=orgflow_migrator uv run python manage.py "$@"); }
json() { python3 -c "import json,sys; d=json.load(open(sys.argv[1])); print(eval(sys.argv[2], {'d': d}))" "$@"; }

createdb -O orgflow_migrator "$DB"
manage migrate -v0
OUT=$(manage bootstrap_organization --organization-name "Demo Org" --admin-email admin@example.invalid)
TEMP=$(echo "$OUT" | sed -n 's/.*one-time password: //p')
# Give the administrator a business role on dummy_a (via a second administrator is not needed for a
# demo of availability: the role is created and assigned by the system here).
manage shell -c "
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
u = User.objects.get(email='admin@example.invalid'); u.must_change_password = False; u.save()
r = Role.objects.create(name='Dummy A user')
RolePermission.objects.create(role=r, permission=Permission.objects.get(code='dummy_a.item.view'), scope='organization')
UserRole.objects.create(user=u, role=r)
" >/dev/null

(cd "$ROOT/backend" && exec uv run gunicorn orgflow.wsgi --workers 2 --bind "127.0.0.1:$PORT" \
  --access-logfile "$TMP/access.log" --access-logformat '%(p)s %(m)s %(U)s %(s)s' >"$TMP/gunicorn.log" 2>&1) &
GPID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "$BASE/api/v1/health" && break; sleep 0.25; done
TOKEN=$(curl -s -X POST "$BASE/api/v1/auth/token" -H 'Content-Type: application/json' \
  -d "{\"email\":\"admin@example.invalid\",\"password\":\"$TEMP\"}" | python3 -c 'import json,sys;print(json.load(sys.stdin)["access_token"])')
probe() {  # 12 requests spread over the workers; prints status counts
  local label="$1"; : > "$TMP/codes"
  for _ in $(seq 1 12); do curl -s -o "$TMP/r.json" -w '%{http_code} ' -H "Authorization: Bearer $TOKEN" "$BASE/t/a/items" >> "$TMP/codes"; done
  echo "$label: $(tr ' ' '\n' < "$TMP/codes" | sort | uniq -c | tr -s ' ' | tr '\n' ';')"
}
probe "before enabling (dummy_a off)"
STATUS=$(curl -s -o "$TMP/enable.json" -w '%{http_code}' -X POST -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/modules/dummy_a/enable")
echo "POST /modules/dummy_a/enable -> $STATUS enabled=$(json "$TMP/enable.json" "d['enabled']")"
STATUS=$(curl -s -o "$TMP/c.json" -w '%{http_code}' -X POST -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/modules/dummy_c/enable")
echo "POST /modules/dummy_c/enable -> $STATUS (dummy_c requires dummy_a, now on)"
STATUS=$(curl -s -o "$TMP/d.json" -w '%{http_code}' -X POST -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/modules/dummy_a/disable")
echo "POST /modules/dummy_a/disable -> $STATUS $(json "$TMP/d.json" "d['error']['code'] + ': ' + d['error']['message']")"
sleep $TTL; sleep 0.5
probe "after the TTL (${TTL}s), dummy_a on"
curl -s -o /dev/null -X POST -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/modules/dummy_c/disable"
curl -s -o /dev/null -X POST -H "Authorization: Bearer $TOKEN" "$BASE/api/v1/modules/dummy_a/disable"
sleep $TTL; sleep 0.5
probe "after disabling again"
echo "requests to /t/a/items were served by $(awk '$3=="/t/a/items"{print $1}' "$TMP/access.log" | sort -u | wc -l | tr -d ' ') distinct worker processes: $(awk '$3=="/t/a/items"{print $1}' "$TMP/access.log" | sort -u | tr '\n' ' ')"
echo "audit: $(manage shell -v0 -c "from orgflow.modules.audit.models import AuditEntry as A; print([(e.action, e.entity_id) for e in A.objects.filter(module='modules').order_by('at')])")"
echo "scratch database $DB kept; remove it with: dropdb $DB"
