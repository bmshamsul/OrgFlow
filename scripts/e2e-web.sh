#!/usr/bin/env bash
# Web E2E journeys (P1-H) with Playwright against a local backend and a DEDICATED throwaway
# database (orgflow_e2e_web, recreated on every run; nothing else is touched). The web build is
# served by `vite preview` on 127.0.0.1:4173 (same origin as the API through its /api proxy) and the
# backend runs on 127.0.0.1:8100 with ORGFLOW_PUBLIC_URL set to the origin the browser sees. Passphrases are random per run and printed nowhere.
# The backend uses tests.settings_with_dummies (ORGFLOW_ENV=test) because Phase 1 ships no available
# optional module; the dummy modules give the module-toggle journey a real module and real routes.
# Prerequisites: `make dev-db` roles, `pnpm exec playwright install chromium` once.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=orgflow_e2e_web
API_PORT=8100
export ORGFLOW_ENV=test DJANGO_SETTINGS_MODULE=tests.settings_with_dummies ORGFLOW_DB_NAME=$DB ORGFLOW_API_URL="http://127.0.0.1:$API_PORT" ORGFLOW_PUBLIC_URL=http://127.0.0.1:4173
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
for port in $API_PORT 4173; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is in use" >&2; exit 2; fi
done
LOGS="$(mktemp -d)"; PID=""
cleanup() { [ -n "$PID" ] && { pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null; }; echo "logs: $LOGS"; }
trap cleanup EXIT
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }

echo "== database and data (synthetic)"
dropdb --if-exists "$DB"; createdb -O orgflow_migrator "$DB"
ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 40 >/dev/null
export E2E_PASSWORD="e2e passphrase $(python3 -c 'import secrets;print(secrets.token_hex(8))')"
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
import os
from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.organization.interface import organization
sync_permissions()
if organization() is None:
    raise SystemExit('seed_demo_data did not create the organization')
operator_role = Role.objects.create(name='E2E operator', description='All permissions, organization scope (test only)')
for p in Permission.objects.all():
    RolePermission.objects.create(role=operator_role, permission=p, scope='organization')
reader = Role.objects.create(name='E2E directory reader')
RolePermission.objects.create(role=reader, permission=Permission.objects.get(code='people.employee.view'), scope='own')
password = hash_password(os.environ['E2E_PASSWORD'])
operator = User.objects.create(email='operator@example.invalid', display_name='E2E Operator', password=password)
UserRole.objects.create(user=operator, role=operator_role)
for email in ('revoked@example.invalid', 'deactivated@example.invalid', 'target@example.invalid'):
    user = User.objects.create(email=email, display_name=email.split('@')[0].title(), password=password)
    UserRole.objects.create(user=user, role=reader)
User.objects.create(email='forced@example.invalid', display_name='Forced', password=password, must_change_password=True)
print('users: operator, revoked, deactivated, target, forced')
"

echo "== backend on :$API_PORT"
(cd "$ROOT/backend" && ORGFLOW_DB_USER=orgflow_app exec uv run python manage.py runserver --noreload 127.0.0.1:$API_PORT >"$LOGS/backend.log" 2>&1) & PID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$API_PORT/api/v1/health" && break; sleep 1; done

echo "== journeys"
cd "$ROOT/web" && E2E_API=live pnpm exec playwright test "$@"
