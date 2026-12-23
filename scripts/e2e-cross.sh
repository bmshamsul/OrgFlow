#!/usr/bin/env bash
# Cross-client E2E (P1-J): one backend, the web client (Playwright) and the Android app (Maestro on the
# emulator) against a DEDICATED throwaway database (orgflow_e2e_cross, recreated each run).
#   1. Android: the user signs in; the employee XCROSS01 does not exist.
#   2. Web: an operator creates XCROSS01, the same user signs in on the web.
#   3. Android: the directory shows XCROSS01 (a web action is visible on Android).
#   4. Web: the operator deactivates the user; the user's web session ends (checked in the browser).
#   5. Android: the next request returns the app to sign-in ("session has ended").
# Prerequisites: those of `make e2e-mobile` (JAVA_HOME, ANDROID_HOME, AVD, Maestro, debug APK) and of
# `make e2e-web` (Playwright Chromium). Ports 8000 (API, adb-reversed), 8081 (Metro), 4173 (web).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AVD="${ORGFLOW_AVD:-Medium_Phone_API_37.0}"
DB=orgflow_e2e_cross
MAESTRO="${ORGFLOW_MAESTRO:-$HOME/.cache/orgflow/maestro-2.13.0/maestro/bin/maestro}"
APK="$ROOT/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
# Every adb and Maestro command names the emulator: a connected phone is never touched.
SERIAL="${ORGFLOW_EMULATOR_SERIAL:-emulator-5554}"
case "$SERIAL" in emulator-*) ;; *) echo "ORGFLOW_EMULATOR_SERIAL must name an emulator (emulator-NNNN)" >&2; exit 2;; esac
ADB_BIN="$ANDROID_HOME/platform-tools/adb"
ADB=("$ADB_BIN" -s "$SERIAL")
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=$DB MAESTRO_CLI_NO_ANALYTICS=1 \
  ORGFLOW_API_URL=http://127.0.0.1:8000 ORGFLOW_PUBLIC_URL=http://127.0.0.1:4173 E2E_CROSS=1
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
[ -x "$MAESTRO" ] || { echo "Maestro CLI not found at $MAESTRO" >&2; exit 2; }
[ -f "$APK" ] || { echo "debug APK not found: $APK" >&2; exit 2; }
for port in 8000 8081 4173; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is in use" >&2; exit 2; fi
done
LOGS="$(mktemp -d)"; PIDS=(); STATE="$LOGS/shared-web-state.json"
# Stored files go to a temporary folder for this run (removed on exit, never backend/var).
export ORGFLOW_FILES_DIR="$(mktemp -d)"; E2E_FILES="$ORGFLOW_FILES_DIR"
cleanup() {
  for pid in "${PIDS[@]:-}"; do [ -n "$pid" ] || continue; pkill -P "$pid" 2>/dev/null || true; kill "$pid" 2>/dev/null || true; done
  pkill -f "expo start --port 8081" 2>/dev/null || true  # npx starts Metro as a grandchild
  pkill -f netsimd 2>/dev/null || true
  rm -rf "$E2E_FILES"
  echo "logs: $LOGS"
}
trap cleanup EXIT
manage() { (cd "$ROOT/backend" && uv run python manage.py "$@"); }

echo "== emulator"
if ! "$ADB_BIN" devices | grep -q "^$SERIAL[[:space:]]*device$"; then
  "$ANDROID_HOME/emulator/emulator" -avd "$AVD" -no-window -no-audio -no-boot-anim -no-snapshot-save >"$LOGS/emulator.log" 2>&1 &
  PIDS+=($!)
fi
"${ADB[@]}" wait-for-device
# Refuse anything that is not an emulator, even if the serial was reused.
[ "$("${ADB[@]}" shell getprop ro.kernel.qemu 2>/dev/null | tr -d '\r')" = "1" ] || { echo "$SERIAL is not an emulator; stopping" >&2; exit 2; }
until [ "$("${ADB[@]}" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = "1" ]; do sleep 2; done
# A freshly booted emulator often shows "System UI isn't responding" over the app for a while.
# Wait until no such dialog has been seen for three checks in a row (15 s), choosing "Wait" on it.
# Test emulator only: suppress system "not responding" and crash dialogs (Android developer setting).
"${ADB[@]}" shell settings put global hide_error_dialogs 1 >/dev/null 2>&1 || true
SETTLED=0
for _ in $(seq 1 36); do
  if "${ADB[@]}" shell dumpsys window 2>/dev/null | grep -q "mCurrentFocus=.*Application Not Responding"; then
    "${ADB[@]}" shell input keyevent KEYCODE_DPAD_DOWN >/dev/null; "${ADB[@]}" shell input keyevent KEYCODE_ENTER >/dev/null
    SETTLED=0
  else
    SETTLED=$((SETTLED + 1)); [ "$SETTLED" -ge 3 ] && break
  fi
  sleep 5
done

echo "== database and data (synthetic)"
dropdb --if-exists "$DB"; createdb -O orgflow_migrator "$DB"
ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 30 >/dev/null
export E2E_PASSWORD="e2e passphrase $(python3 -c 'import secrets;print(secrets.token_hex(8))')"
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
import os
from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.people.interface import employees
sync_permissions()
password = hash_password(os.environ['E2E_PASSWORD'])
operator_role = Role.objects.create(name='E2E operator')
for p in Permission.objects.all():
    RolePermission.objects.create(role=operator_role, permission=p, scope='organization')
UserRole.objects.create(user=User.objects.create(email='operator@example.invalid', display_name='E2E Operator', password=password), role=operator_role)
reader = Role.objects.create(name='E2E directory reader')
RolePermission.objects.create(role=reader, permission=Permission.objects.get(code='people.employee.view'), scope='organization')
shared = User.objects.create(email='shared@example.invalid', display_name='Shared', password=password, employee=employees().get(employee_code='E00002'))
UserRole.objects.create(user=shared, role=reader)
"

echo "== servers"
(cd "$ROOT/backend" && ORGFLOW_DB_USER=orgflow_app exec uv run python manage.py runserver --noreload 127.0.0.1:8000 >"$LOGS/backend.log" 2>&1) & PIDS+=($!)
(cd "$ROOT/mobile" && CI=1 exec npx expo start --port 8081 >"$LOGS/metro.log" 2>&1) & PIDS+=($!)
for _ in $(seq 1 120); do curl -s -o /dev/null "http://127.0.0.1:8000/api/v1/health" && curl -s -o /dev/null "http://127.0.0.1:8081/status" && break; sleep 1; done
"${ADB[@]}" reverse tcp:8000 tcp:8000 >/dev/null; "${ADB[@]}" reverse tcp:8081 tcp:8081 >/dev/null
"${ADB[@]}" install -r "$APK" >/dev/null
curl -s -o /dev/null "http://127.0.0.1:8081/node_modules/expo-router/entry.bundle?platform=android&dev=true&minify=false" || true

OUT="${ORGFLOW_E2E_OUT:-$LOGS/screenshots}"; mkdir -p "$OUT"
PW="$E2E_PASSWORD"
ENVS=(-e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL=shared@example.invalid -e PASSWORD="$PW")
web() { (cd "$ROOT/web" && CROSS_STEP="$1" CROSS_STATE="$STATE" pnpm exec playwright test cross.spec.ts); }
android() { (cd "$ROOT/mobile/e2e" && "$MAESTRO" --device "$SERIAL" test --test-output-dir "$OUT" "${ENVS[@]}" "$1"); }

echo "== 1 android: signed in, employee XCROSS01 does not exist";  android cross-1-sign-in.yaml
echo "== 2 web: operator creates XCROSS01";                        web create
echo "== 2b web: the same user signs in on the web";               web web-session
echo "== 3 android: the web-created employee is visible";          android cross-2-visible.yaml
echo "== 4 web: operator deactivates the user; web session ends";  web deactivate
echo "== 5 android: the session ended";                            android cross-3-ended.yaml
echo "== cross-client E2E passed; screenshots in $OUT"
