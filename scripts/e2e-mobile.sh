#!/usr/bin/env bash
# Android E2E smoke (P1-I) with Maestro on the local emulator, against a local dev server and a
# DEDICATED throwaway database (orgflow_e2e_mobile, recreated on every run; nothing else is touched).
# Prerequisites: JAVA_HOME (JDK 17+), ANDROID_HOME, the AVD below, the Maestro CLI (default
# ~/.cache/orgflow/maestro-2.13.0; override with ORGFLOW_MAESTRO), a debug APK
# (mobile/android/app/build/outputs/apk/debug/app-debug.apk; build steps in AGENTS.md).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AVD="${ORGFLOW_AVD:-Medium_Phone_API_37.0}"
DB=orgflow_e2e_mobile
MAESTRO="${ORGFLOW_MAESTRO:-$HOME/.cache/orgflow/maestro-2.13.0/maestro/bin/maestro}"
APK="$ROOT/mobile/android/app/build/outputs/apk/debug/app-debug.apk"
# Every adb and Maestro command names the emulator: a connected phone is never touched.
SERIAL="${ORGFLOW_EMULATOR_SERIAL:-emulator-5554}"
# Host port of the throwaway API. The emulator always reaches it as localhost:8000 (adb reverse), so
# another server may keep 8000 on the host, so the throwaway API defaults to 8200.
API_PORT="${ORGFLOW_E2E_API_PORT:-8200}"
case "$SERIAL" in emulator-*) ;; *) echo "ORGFLOW_EMULATOR_SERIAL must name an emulator (emulator-NNNN)" >&2; exit 2;; esac
ADB_BIN="$ANDROID_HOME/platform-tools/adb"
ADB=("$ADB_BIN" -s "$SERIAL")
export ORGFLOW_ENV=development ORGFLOW_DB_NAME=$DB MAESTRO_CLI_NO_ANALYTICS=1
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
[ -x "$MAESTRO" ] || { echo "Maestro CLI not found at $MAESTRO" >&2; exit 2; }
[ -f "$APK" ] || { echo "debug APK not found: $APK" >&2; exit 2; }
for port in $API_PORT 8081; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is in use" >&2; exit 2; fi
done
LOGS="$(mktemp -d)"; PIDS=()
# Stored files go to a temporary folder for this run (removed on exit, never backend/var).
export ORGFLOW_FILES_DIR="$(mktemp -d)"; E2E_FILES="$ORGFLOW_FILES_DIR"
cleanup() {
  if [ "${LARGE_FONT:-0}" = 1 ]; then
    "${ADB[@]}" shell wm density reset >/dev/null 2>&1 || true
    "${ADB[@]}" shell settings put system font_scale 1.0 >/dev/null 2>&1 || true
  fi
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
# The large-font check at the end changes density and font scale; a run stopped half way must not
# leave them for the next one (they live in the emulator's user data).
"${ADB[@]}" shell wm density reset >/dev/null 2>&1 || true
"${ADB[@]}" shell settings put system font_scale 1.0 >/dev/null 2>&1 || true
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
echo "booted: $("${ADB[@]}" shell getprop ro.build.version.release | tr -d '\r') (API $("${ADB[@]}" shell getprop ro.build.version.sdk | tr -d '\r'))"

echo "== database and data (synthetic)"
dropdb --if-exists "$DB"; createdb -O orgflow_migrator "$DB"
ORGFLOW_DB_USER=orgflow_migrator manage migrate -v0
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_data --employees 30 >/dev/null
PASSWORD="e2e passphrase $(python3 -c 'import secrets;print(secrets.token_hex(8))')"
EMAIL=e2e@example.invalid
ORGFLOW_DB_USER=orgflow_migrator E2E_PASSWORD="$PASSWORD" manage shell -v0 -c "
import os
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.people.interface import employees
role = Role.objects.create(name='Directory reader')
RolePermission.objects.create(role=role, permission=Permission.objects.get(code='people.employee.view'), scope='organization')
RolePermission.objects.create(role=role, permission=Permission.objects.get(code='organization.profile.view'), scope='organization')
user = User.objects.create(email='$EMAIL', password=hash_password(os.environ['E2E_PASSWORD']), employee=employees().get(employee_code='E00002'))
UserRole.objects.create(user=user, role=role)
"
echo "user $EMAIL with role 'Directory reader' (people.employee.view and organization.profile.view: organization)"
ADMIN_EMAIL=e2e-admin@example.invalid
ORGFLOW_DB_USER=orgflow_migrator E2E_PASSWORD="$PASSWORD" manage shell -v0 -c "
import os
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.accounts.authorization import administrator_role
from orgflow.modules.people.interface import employees
employee = Role.objects.create(name='Employee', description='Own record')
RolePermission.objects.create(role=employee, permission=Permission.objects.get(code='people.employee.view'), scope='own')
user = User.objects.create(email='$ADMIN_EMAIL', password=hash_password(os.environ['E2E_PASSWORD']), employee=employees().get(employee_code='E00001'))
UserRole.objects.create(user=user, role=administrator_role())
"
echo "user $ADMIN_EMAIL with the Administrator role; access level 'Employee' exists"
# Leave (P2-A): the module is switched on, the organization has no weekly off days or holidays (so
# "today" is always a working day), and an employee (E00003, reporting to E00001 = the Administrator
# account above) may apply for leave. The Administrator account is the approver.
LEAVE_EMAIL=e2e-leave@example.invalid
JUNIOR_EMAIL=e2e-junior@example.invalid
ORGFLOW_DB_USER=orgflow_migrator E2E_PASSWORD="$PASSWORD" manage shell -v0 -c "
import os
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.leave.models import Holiday, LeaveType
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization.models import Organization
from orgflow.modules.people.interface import employees
module_services.set_module('leave', True, actor=SYSTEM_ACTOR)
Organization.objects.update(weekly_off_days=[])
Holiday.objects.all().delete()
assert LeaveType.objects.filter(code='AL').exists(), 'no leave types seeded'
role = Role.objects.create(name='Leave user', description='Applies for leave')
for code in ('leave.application.apply', 'people.employee.view'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='own')
manager = employees().get(employee_code='E00001')
employee = employees().get(employee_code='E00003')
assert employee.manager_id == manager.pk, 'E00003 must report to E00001'
user = User.objects.create(email='$LEAVE_EMAIL', password=hash_password(os.environ['E2E_PASSWORD']), employee=employee)
UserRole.objects.create(user=user, role=role)
# A junior (E00014) who reports to E00003, who reports to E00001: the Administrator account is two
# levels above the junior and decides from the team tab (leave-superior-approves.yaml).
junior = employees().get(employee_code='E00014')
assert junior.manager_id == employee.pk, 'E00014 must report to E00003'
user = User.objects.create(email='$JUNIOR_EMAIL', password=hash_password(os.environ['E2E_PASSWORD']), employee=junior)
UserRole.objects.create(user=user, role=role)
"
echo "leave module on; user $LEAVE_EMAIL (E00003) may apply for leave; approver: $ADMIN_EMAIL (E00001)"

echo "== servers"
(cd "$ROOT/backend" && exec uv run python manage.py runserver --noreload 127.0.0.1:$API_PORT >"$LOGS/backend.log" 2>&1) & PIDS+=($!)
(cd "$ROOT/mobile" && CI=1 exec npx expo start --port 8081 >"$LOGS/metro.log" 2>&1) & PIDS+=($!)
for _ in $(seq 1 120); do curl -s -o /dev/null "http://127.0.0.1:$API_PORT/api/v1/health" && curl -s -o /dev/null "http://127.0.0.1:8081/status" && break; sleep 1; done
"${ADB[@]}" reverse tcp:8000 tcp:$API_PORT >/dev/null; "${ADB[@]}" reverse tcp:8081 tcp:8081 >/dev/null
"${ADB[@]}" install -r "$APK" >/dev/null && echo "installed $(basename "$APK")"
# A small PDF in the emulator's Downloads folder, for the leave flow to attach through the system
# file chooser (ADB addresses the emulator serial only).
printf '%%PDF-1.4\n%% OrgFlow e2e attachment\n' > "$LOGS/orgflow-e2e.pdf"
"${ADB[@]}" push "$LOGS/orgflow-e2e.pdf" /sdcard/Download/orgflow-e2e.pdf >/dev/null
# Warm the JS bundle so the first launch does not time out.
curl -s -o /dev/null "http://127.0.0.1:8081/node_modules/expo-router/entry.bundle?platform=android&dev=true&minify=false" || true

# E2E_FROM=<substring of a flow file name> skips the flows before it (seeding still runs), for quick
# iteration; the default runs every flow. A skipped flow's data is not created.
SKIPPING=0; [ -n "${E2E_FROM:-}" ] && SKIPPING=1
mt() {
  local last="${*: -1}"
  if [ "$SKIPPING" = 1 ]; then
    case "$last" in *"$E2E_FROM"*) SKIPPING=0;; *) echo "-- skipped $last"; return 0;; esac
  fi
  "$MAESTRO" --device "$SERIAL" test "$@"
}

cd "$ROOT/mobile/e2e"
OUT="${ORGFLOW_E2E_OUT:-$LOGS/screenshots}"; mkdir -p "$OUT"
ENVS=(-e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$EMAIL" -e PASSWORD="$PASSWORD")
echo "== flow: smoke (connect, sign in, directory, detail, profile, sign out)"
mt --test-output-dir "$OUT" "${ENVS[@]}" smoke.yaml
echo "== flow: organization, departments, branches, direct reports (read-only)"
mt --test-output-dir "$OUT" "${ENVS[@]}" structure.yaml
echo "== flow: forced re-login after server-side deactivation"
mt --test-output-dir "$OUT" "${ENVS[@]}" revoked-1-sign-in.yaml
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.interface import User, deactivate_user
deactivate_user(User.objects.get(email='$EMAIL').pk)
print('deactivated on the server: $EMAIL')"
mt --test-output-dir "$OUT" "${ENVS[@]}" revoked-2-after-deactivation.yaml
ADMIN=(-e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$ADMIN_EMAIL" -e PASSWORD="$PASSWORD")
echo "== flow: administration: add an employee (personal contact, automatic code, reporting line, access)"
mt --test-output-dir "$OUT" "${ADMIN[@]}" admin-create-employee.yaml
echo "== flow: administration: add a department"
mt --test-output-dir "$OUT" "${ADMIN[@]}" admin-create-department.yaml
echo "== flow: administration: add a sign-in account"
mt --test-output-dir "$OUT" "${ADMIN[@]}" -e NEW_EMAIL=new.account@example.invalid admin-create-user.yaml
echo "== flow: administration: organization settings"
mt --test-output-dir "$OUT" "${ADMIN[@]}" admin-organization-settings.yaml
echo "== flow: leave: an employee requests leave, the line manager approves it, the employee is told"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e APPROVER_EMAIL="$ADMIN_EMAIL" -e PASSWORD="$PASSWORD" leave-request-and-approve.yaml
# The first leave flow approved a day of leave today for the junior's line manager (E00003). With
# the default chain of command the junior's request would pass up to the Administrator account and
# be assigned to it; this flow is about a superior who is not assigned, so the level waits instead.
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.approvals.models import ApprovalLevel
ApprovalLevel.objects.filter(workflow__subject_type='leave.application').update(when_unavailable='wait')
print('leave approval levels wait for an approver on leave')"
echo "== flow: leave: a superior two levels up approves from the team tab"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$JUNIOR_EMAIL" -e SUPERIOR_EMAIL="$ADMIN_EMAIL" -e PASSWORD="$PASSWORD" leave-superior-approves.yaml
# Attendance (P2-D): switched on only now, so the earlier flows run as before. The employee (E00003)
# may check in and out and ask for corrections; the line manager (the Administrator account, E00001)
# decides them through Approvals (the line-manager rule needs no extra permission).
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.interface import User
from orgflow.modules.accounts.models import Permission, Role, RolePermission, UserRole
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
module_services.set_module('attendance', True, actor=SYSTEM_ACTOR)
role = Role.objects.create(name='Attendance user', description='Checks in and out, asks for corrections')
for code in ('attendance.record.checkin', 'attendance.correction.request'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='own')
UserRole.objects.create(user=User.objects.get(email='$LEAVE_EMAIL'), role=role)
print('attendance module on; $LEAVE_EMAIL may check in and ask for corrections')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: attendance: check in and out, ask for a correction, the line manager approves it"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e APPROVER_EMAIL="$ADMIN_EMAIL" -e PASSWORD="$PASSWORD" attendance-check-and-correct.yaml
# HR records (P2-B): switched on only now, so the earlier flows run as before. A required onboarding
# field, a default onboarding template with one HR task, and an "HR e2e" access level for the
# Administrator account (the Administrator holds no HR data rights of its own).
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.interface import User
from orgflow.modules.accounts.models import Permission, Role, RolePermission, UserRole
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.hr.models import HrField, HrFieldSection, OnboardingTaskTemplate, OnboardingTemplate
from orgflow.modules.modules import services as module_services
module_services.set_module('hr', True, actor=SYSTEM_ACTOR)
HrField.objects.create(key='tshirt_size', label='T-shirt size', field_type='text', section=HrFieldSection.objects.get(key='personal'), required=True, on_onboarding=True, order=999)
template = OnboardingTemplate.objects.create(name='E2E onboarding', is_default=True)
OnboardingTaskTemplate.objects.create(template=template, order=10, title='Issue laptop', assignee_rule='hr', due_offset_days=0)
role = Role.objects.create(name='HR e2e', description='HR records for the E2E flow')
for code in ('hr.profile.view', 'hr.profile.update', 'hr.onboarding.view', 'hr.onboarding.manage'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='organization')
UserRole.objects.create(user=User.objects.get(email='$ADMIN_EMAIL'), role=role)
print('hr module on; required onboarding field T-shirt size; default template E2E onboarding')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: HR: add an employee with a required HR field, then mark an onboarding task done"
mt --test-output-dir "$OUT" "${ADMIN[@]}" hr-onboarding.yaml
# Payroll (Phase 3): switched on only now. Demo components, a structure and a salary for everybody
# (seed_demo_payroll), a "Payroll e2e" access level for the Administrator account (it holds no pay
# rights of its own), and last month's run calculated, finalized and published, so that the
# employee (E00003) has a payslip and a notification. The run is built through the payroll services.
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_payroll >/dev/null
ORGFLOW_DB_USER=orgflow_migrator E2E_PASSWORD="$PASSWORD" manage shell -v0 -c "
import os
from datetime import datetime, timezone
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.people.interface import employees
from orgflow.modules.accounts.interface import User
from orgflow.modules.accounts.models import Permission, Role, RolePermission, UserRole
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization.models import Organization
from orgflow.modules.payroll import payslips, runs
module_services.set_module('payroll', True, actor=SYSTEM_ACTOR)
Organization.objects.update(base_currency='BDT')
role = Role.objects.create(name='Payroll e2e', description='Payroll rights for the E2E flow')
for code in ('payroll.component.manage', 'payroll.structure.manage', 'payroll.salary.view', 'payroll.salary.manage', 'payroll.input.manage', 'payroll.import.manage', 'payroll.run.view', 'payroll.run.process', 'payroll.run.finalize', 'payroll.payslip.view', 'payroll.report.view', 'people.employee.view'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='organization')
officer = User.objects.get(email='$ADMIN_EMAIL')
UserRole.objects.create(user=officer, role=role)
now = datetime.now(timezone.utc)
year, month = (now.year, now.month - 1) if now.month > 1 else (now.year - 1, 12)
run = runs.create_run(year, month, user=officer)
runs.request_calculation(run.pk, user=officer)
# The person who calculated a run cannot finalize it: a second account (E00006) does.
finalizer = User.objects.create(email='e2e-payroll2@example.invalid', password=hash_password(os.environ['E2E_PASSWORD']), employee=employees().get(employee_code='E00006'))
second = Role.objects.create(name='Payroll e2e finalizer', description='Finalizes and publishes runs')
for code in ('payroll.run.view', 'payroll.run.finalize', 'payroll.payslip.view', 'people.employee.view'):
    RolePermission.objects.create(role=second, permission=Permission.objects.get(code=code), scope='organization')
UserRole.objects.create(user=finalizer, role=second)
runs.finalize_run(run.pk, user=finalizer, confirm_own_line=True)
made = payslips.publish_pending(runs.get_run(run.pk), finalizer)
print(f'payroll module on; run {year}-{month:02d} finalized; {made} payslips published')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: payroll: an employee opens a published payslip from the notification and from Me"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" payroll-payslip.yaml
echo "== flow: payroll: an officer reviews the finalized run and one pay line"
mt --test-output-dir "$OUT" "${ADMIN[@]}" -e EMPLOYEE_CODE=E00003 payroll-run-review.yaml
# Background jobs (P2-E): one failed job for the Administrator to list and queue again.
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.common import clock
from orgflow.modules.jobs.models import Job
Job.objects.create(task='files.purge_unlinked', module='files', status='failed', attempts=2, max_attempts=2, last_error='OperationalError: seeded failure for the flow', finished_at=clock.now())
print('one failed background job seeded')"
echo "== flow: background jobs: list a failed job and queue it again"
mt --test-output-dir "$OUT" "${ADMIN[@]}" admin-failed-jobs.yaml
# Work (Phase 4): requisitions, tasks, projects and forms are switched on only now. Demo requisition
# types and forms (seed_demo_requisitions, seed_demo_forms; no tasks, the flows create them). The
# employee (E00003) may create requisitions and tasks and fill forms; the Administrator account
# (E00001, the employee's line manager) gets a "Work e2e" access level to approve, view and assign.
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_requisitions >/dev/null
ORGFLOW_DB_USER=orgflow_migrator manage seed_demo_forms >/dev/null
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.interface import User
from orgflow.modules.accounts.models import Permission, Role, RolePermission, UserRole
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
for key in ('requisitions', 'tasks', 'projects', 'forms'):
    module_services.set_module(key, True, actor=SYSTEM_ACTOR)
mine = Role.objects.create(name='Work e2e employee', description='Own requests, tasks and forms')
for code in ('requisitions.request.create', 'tasks.task.create', 'forms.submission.create'):
    RolePermission.objects.create(role=mine, permission=Permission.objects.get(code=code), scope='own')
UserRole.objects.create(user=User.objects.get(email='$LEAVE_EMAIL'), role=mine)
boss = Role.objects.create(name='Work e2e manager', description='Approves and assigns for the E2E flows')
for code in ('requisitions.request.view', 'requisitions.request.approve', 'tasks.task.create', 'tasks.task.view', 'tasks.task.assign', 'forms.submission.view', 'forms.submission.approve'):
    RolePermission.objects.create(role=boss, permission=Permission.objects.get(code=code), scope='organization')
UserRole.objects.create(user=User.objects.get(email='$ADMIN_EMAIL'), role=boss)
print('requisitions, tasks, projects and forms on; demo types and forms seeded')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: requisitions: an employee sends a requisition, the line manager approves it"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" -e APPROVER_EMAIL="$ADMIN_EMAIL" requisition-submit-approve.yaml
echo "== flow: tasks: a manager assigns a task, the employee completes it"
mt --test-output-dir "$OUT" "${ADMIN[@]}" -e EMPLOYEE_EMAIL="$LEAVE_EMAIL" -e EMPLOYEE_CODE=E00003 task-assign-complete.yaml
echo "== flow: forms: an employee fills in and sends a form"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" form-submit.yaml
# Finance (Phase 5): the module is switched on only now. Two expense categories (Travel needs a receipt
# above 50). The employee (E00003) may make claims and ask for advances; the Administrator account
# (E00001, the employee's line manager) gets a "Finance e2e manager" access level to view and approve;
# a finance officer account (E00005) pays claims and advances. No demo claims: the flows make them.
FINANCE_EMAIL=e2e-finance@example.invalid
ORGFLOW_DB_USER=orgflow_migrator E2E_PASSWORD="$PASSWORD" manage shell -v0 -c "
import os
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.finance import categories
from orgflow.modules.modules import services as module_services
from orgflow.modules.people.interface import employees
module_services.set_module('finance', True, actor=SYSTEM_ACTOR)
categories.create_category({'name': 'Travel', 'code': 'TRAVEL', 'requires_receipt_above': '50'}, actor=SYSTEM_ACTOR)
categories.create_category({'name': 'Meals', 'code': 'MEALS'}, actor=SYSTEM_ACTOR)
def level(name, description, own, everyone, email):
    role = Role.objects.create(name=name, description=description)
    for code in own:
        RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='own')
    for code in everyone:
        RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='organization')
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
level('Finance e2e employee', 'Own claims and advances', ['finance.expense.create', 'finance.advance.create'], [], '$LEAVE_EMAIL')
level('Finance e2e manager', 'Views and approves for the E2E flows', [], ['finance.expense.view', 'finance.expense.approve', 'finance.advance.view'], '$ADMIN_EMAIL')
officer = User.objects.create(email='$FINANCE_EMAIL', password=hash_password(os.environ['E2E_PASSWORD']), employee=employees().get(employee_code='E00005'))
role = Role.objects.create(name='Finance e2e officer', description='Pays claims and advances')
for code in ('finance.reimbursement.manage', 'finance.expense.view', 'finance.advance.view', 'finance.advance.manage'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='organization')
UserRole.objects.create(user=officer, role=role)
print('finance on; categories Travel and Meals; officer $FINANCE_EMAIL (E00005)')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: finance: an employee makes an expense claim with a receipt, the line manager approves it"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" -e APPROVER_EMAIL="$ADMIN_EMAIL" finance-claim-approve.yaml
echo "== flow: finance: an employee asks for an advance, the line manager approves it"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" -e APPROVER_EMAIL="$ADMIN_EMAIL" finance-advance-approve.yaml
echo "== flow: finance: the finance officer pays the approved claim and the approved advance"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$FINANCE_EMAIL" -e PASSWORD="$PASSWORD" finance-pay.yaml
# Sales (Phase 6): the module is switched on only now. One tax rate, one catalogue item and one customer
# with a contact (currency BDT, as the organization's). The employee (E00003) gets one access level with
# every sales right for the flows: quotation to invoice and payment. No demo documents: the flows make them.
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.modules import services as module_services
from orgflow.modules.sales import config as sales_config, parties
module_services.set_module('sales', True, actor=SYSTEM_ACTOR)
vat = sales_config.create_tax_rate({'name': 'Maestro VAT 15%', 'percent': '15'})
sales_config.create_item({'name': 'Maestro Consulting', 'kind': 'service', 'unit': 'day', 'unit_price': '1000', 'default_tax_id': str(vat.pk)})
seller = User.objects.get(email='$LEAVE_EMAIL')
buyer = parties.create_party({'name': 'Maestro Buyer', 'is_customer': True, 'default_currency': 'BDT', 'payment_terms_days': 30}, user=seller)
parties.add_contact(buyer.pk, {'name': 'Mina Chowdhury', 'email': 'mina@buyer.example', 'is_primary': True}, user=seller)
role = Role.objects.create(name='Sales e2e', description='Every sales right, for the E2E flows')
for code in ('sales.party.view', 'sales.party.manage', 'sales.item.manage', 'sales.tax.manage', 'sales.quotation.view', 'sales.quotation.manage', 'sales.invoice.view', 'sales.invoice.manage', 'sales.invoice.issue', 'sales.invoice.void', 'sales.payment.record', 'sales.report.view', 'sales.settings.manage'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='organization')
UserRole.objects.create(user=seller, role=role)
print('sales on; tax rate, item and customer Maestro Buyer; seller $LEAVE_EMAIL')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: sales: a salesperson makes a quotation with two lines, sends it, converts it to an invoice and issues it"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" sales-quotation-to-invoice.yaml
echo "== flow: sales: the salesperson records a part payment and then the balance"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" sales-payment.yaml
# Communication (Phase 7): the four modules are switched on only now. Two accounts write to each other:
# the employee (E00003) and the Administrator account (E00001), who also holds a "Comm e2e author" level
# (publish, report, calendar). Both may see each other in the directory (people.employee.view). One
# announcement for everyone that asks for an acknowledgement, and a personal event of the author's with
# the employee invited. No messages: the flow writes them.
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
import datetime as dt
from orgflow.common import clock
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.announcements import services as announcements
from orgflow.modules.audit.services import SYSTEM_ACTOR
from orgflow.modules.calendar import services as calendar
from orgflow.modules.modules import services as module_services
for key in ('announcements', 'messaging', 'documents', 'calendar'):
    module_services.set_module(key, True, actor=SYSTEM_ACTOR)
def level(name, description, codes, scope, email):
    role = Role.objects.create(name=name, description=description)
    for code in codes:
        RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope=scope)
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
employee = User.objects.get(email='$LEAVE_EMAIL')
author = User.objects.get(email='$ADMIN_EMAIL')
level('Comm e2e colleague', 'Writes messages and sees the directory', ['messaging.message.send', 'people.employee.view'], 'organization', '$LEAVE_EMAIL')
level('Comm e2e author', 'Writes to colleagues, publishes announcements, makes events', ['messaging.message.send', 'people.employee.view', 'announcements.announcement.publish', 'announcements.report.view', 'calendar.event.create'], 'organization', '$ADMIN_EMAIL')
made = announcements.create({'title': 'Maestro all-hands', 'body': 'Please read this today.\n\n- Item one\n- Item two', 'audience': 'organization', 'requires_acknowledgement': True}, user=author)
announcements.publish(made.pk, {}, user=author)
start = (clock.now() + dt.timedelta(days=1)).replace(hour=9, minute=0, second=0, microsecond=0)
calendar.create(author, {'title': 'Maestro planning', 'calendar': 'personal', 'start': start.isoformat(), 'end': (start + dt.timedelta(hours=1)).isoformat(), 'invitee_ids': [str(employee.pk)]})
print('announcements, messaging, documents and calendar on; announcement Maestro all-hands; event Maestro planning with $LEAVE_EMAIL invited')"
sleep 3  # the API re-reads module state every ORGFLOW_MODULE_STATE_TTL_SECONDS (2 s by default)
echo "== flow: announcements: an employee acknowledges an announcement, the author reads the report"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" -e AUTHOR_EMAIL="$ADMIN_EMAIL" announcement-acknowledge.yaml
echo "== flow: messages: two colleagues write to each other, signing out and in"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" -e OTHER_EMAIL="$ADMIN_EMAIL" -e API="http://127.0.0.1:$API_PORT" message-exchange.yaml
echo "== flow: calendar: an employee accepts an invitation to an event"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" calendar-invitation.yaml
# Reports (Phase 8): a department head. The employee (E00003) moves into a department of their own (no
# sub-departments, so the department report opens at once), becomes its head and gets the report
# levels at department scope. Last on purpose: nothing after it depends on where E00003 works.
ORGFLOW_DB_USER=orgflow_migrator manage shell -v0 -c "
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.organization import interface as org
from orgflow.modules.people.models import Employee
head = User.objects.get(email='$LEAVE_EMAIL')
team = org.create_department({'name': 'Maestro Reports Team', 'code': 'MRT'})
Employee.objects.filter(pk=head.employee_id).update(department=team)
org.update_department(team.pk, {'head_id': str(head.employee_id)})
role = Role.objects.create(name='Reports head e2e', description='Employee and department reports of the own department')
for code in ('organization.report.view', 'people.report.view', 'people.employee.view'):
    RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope='department')
UserRole.objects.create(user=head, role=role)
print('department Maestro Reports Team; head $LEAVE_EMAIL')"
echo "== flow: reports: a department head opens the reports hub and the department report"
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" department-report.yaml
# Home app bar at 360dp width with the largest font (emulator only; both settings reset afterwards).
mt --test-output-dir "$OUT" -e SERVER=http://localhost:8000 -e HOST=localhost:8000 -e EMAIL="$LEAVE_EMAIL" -e PASSWORD="$PASSWORD" home-large-font-sign-in.yaml
WIDTH_PX="$("${ADB[@]}" shell wm size | tr -d '\r' | sed -E 's/.* ([0-9]+)x[0-9]+$/\1/' | tail -1)"
"${ADB[@]}" shell wm density "$((WIDTH_PX * 160 / 360))"
LARGE_FONT=1
"${ADB[@]}" shell settings put system font_scale 2.0
echo "== flow: Home app bar at 360dp with the largest font"
LARGE_OK=0
mt --test-output-dir "$OUT" home-large-font.yaml || LARGE_OK=$?
"${ADB[@]}" shell wm density reset
"${ADB[@]}" shell settings put system font_scale 1.0
[ "$LARGE_OK" = 0 ] || exit "$LARGE_OK"
echo "== all mobile E2E flows passed; screenshots in $OUT"
