#!/usr/bin/env bash
# Web E2E journeys (P1-H) with Playwright against a local backend and a DEDICATED throwaway
# database (orgflow_e2e_web, recreated on every run; nothing else is touched). The web build is
# served by `vite preview` on 127.0.0.1:$E2E_WEB_PORT (default 4173; same origin as the API through its /api proxy) and the
# backend runs on 127.0.0.1:8100 with ORGFLOW_PUBLIC_URL set to the origin the browser sees. Passphrases are random per run and printed nowhere.
# The backend uses tests.settings_with_dummies (ORGFLOW_ENV=test) because Phase 1 ships no available
# optional module; the dummy modules give the module-toggle journey a real module and real routes.
# Prerequisites: `make dev-db` roles, `pnpm exec playwright install chromium` once.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
DB=orgflow_e2e_web
API_PORT=8100
# The preview port: E2E_WEB_PORT (default 4173). Use another port while something else holds 4173;
# this script never stops a process that is already listening.
WEB_PORT="${E2E_WEB_PORT:-4173}"  # the Playwright config reads E2E_WEB_PORT from the environment too
export ORGFLOW_ENV=test DJANGO_SETTINGS_MODULE=tests.settings_with_dummies ORGFLOW_DB_NAME=$DB ORGFLOW_API_URL="http://127.0.0.1:$API_PORT" ORGFLOW_PUBLIC_URL="http://127.0.0.1:$WEB_PORT"
: "${ORGFLOW_SECRET_KEY:=$(python3 -c 'import secrets;print(secrets.token_urlsafe(50))')}"; export ORGFLOW_SECRET_KEY
for port in $API_PORT $WEB_PORT; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1; then echo "port $port is in use" >&2; exit 2; fi
done
LOGS="$(mktemp -d)"; PID=""
# Stored files go to a temporary folder for this run (removed on exit, never backend/var).
export ORGFLOW_FILES_DIR="$(mktemp -d)"; E2E_FILES="$ORGFLOW_FILES_DIR"
cleanup() { [ -n "$PID" ] && { pkill -P "$PID" 2>/dev/null; kill "$PID" 2>/dev/null; }; rm -rf "$E2E_FILES"; echo "logs: $LOGS"; }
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
# The built-in Owner level (access step 1): the only account that gives sensitive rights and the
# second person who approves salary changes and finalizes payroll runs (the operator calculates).
owner = User.objects.create(email='owner@example.invalid', display_name='E2E Owner', password=password)
from orgflow.modules.accounts.roles import assign_owner_as_system
assign_owner_as_system('owner@example.invalid')
for email in ('revoked@example.invalid', 'deactivated@example.invalid', 'target@example.invalid'):
    user = User.objects.create(email=email, display_name=email.split('@')[0].title(), password=password)
    UserRole.objects.create(user=user, role=reader)
User.objects.create(email='forced@example.invalid', display_name='Forced', password=password, must_change_password=True)
twostep_user = User.objects.create(email='twostep@example.invalid', display_name='Two Step', password=password)
UserRole.objects.create(user=twostep_user, role=reader)

# Leave journeys (P2-A): an employee with a line manager, the manager, and an HR officer, each
# linked to an employee record. The Leave module itself is enabled by the journey through the UI.
from orgflow.modules.people.models import Employee
def leave_role(name, grants):
    role = Role.objects.create(name=name)
    for code, scope in grants:
        RolePermission.objects.create(role=role, permission=Permission.objects.get(code=code), scope=scope)
    return role
staff = Employee.objects.filter(manager__isnull=False, status='active').order_by('employee_code').first()
boss = staff.manager
hr_person = Employee.objects.filter(status='active').exclude(pk__in=[staff.pk, boss.pk]).order_by('employee_code').first()
leave_employee = leave_role('E2E leave employee', [('leave.application.apply', 'own'), ('people.employee.view', 'own')])
leave_manager = leave_role('E2E leave manager', [('leave.application.apply', 'own'), ('leave.application.view', 'reports'), ('people.employee.view', 'reports')])
leave_hr = leave_role('E2E leave HR', [('leave.type.manage', 'organization'), ('leave.balance.view', 'organization'), ('leave.balance.adjust', 'organization'), ('leave.report.view', 'organization'), ('leave.application.view', 'organization'), ('people.employee.view', 'organization')])
# Someone below the employee: the employee is their line manager and the manager (boss) is a
# superior two levels up, who may decide the request from the team tab (PO decision 2026-12-14).
deep = Employee.objects.filter(manager=staff, status='active').exclude(pk=hr_person.pk).order_by('employee_code').first()
for email, name, person, role in (
    ('deep@example.invalid', 'E2E Junior', deep, leave_employee),
    ('employee@example.invalid', 'E2E Employee', staff, leave_employee),
    ('manager@example.invalid', 'E2E Manager', boss, leave_manager),
    ('hr@example.invalid', 'E2E HR', hr_person, leave_hr),
):
    user = User.objects.create(email=email, display_name=name, password=password, employee=person)
    UserRole.objects.create(user=user, role=role)
# HR records journeys (P2-B): a records officer with every HR, people and organization permission at
# organization scope (test only; the Administrator never holds the HR permissions, see 6a).
import re
hr_records = Role.objects.create(name='E2E HR records')
for p in Permission.objects.all():
    if re.match(r'^(hr|people|organization)[.]', p.code):
        RolePermission.objects.create(role=hr_records, permission=p, scope='organization')
records_user = User.objects.create(email='hrrecords@example.invalid', display_name='E2E HR Records', password=password)
UserRole.objects.create(user=records_user, role=hr_records)
# Attendance journeys (P2-D): the employee and the manager also get attendance access levels (union
# with their leave levels). The module itself is enabled by the journey through the UI.
att_employee = leave_role('E2E attendance employee', [('attendance.record.checkin', 'own'), ('attendance.correction.request', 'own'), ('attendance.record.view', 'own')])
att_manager = leave_role('E2E attendance manager', [('attendance.record.checkin', 'own'), ('attendance.correction.request', 'own'), ('attendance.record.view', 'reports'), ('attendance.correction.approve', 'reports'), ('attendance.report.view', 'reports'), ('people.employee.view', 'reports')])
for email, role in (('employee@example.invalid', att_employee), ('manager@example.invalid', att_manager)):
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
# Phase 4 journeys (requisitions, tasks, projects, forms): access levels added to the same people (union
# with the levels above). The modules themselves are enabled by the journey through the UI.
work_employee = leave_role('E2E work employee', [('requisitions.request.create', 'own'), ('tasks.task.create', 'own'), ('forms.submission.create', 'own')])
work_manager = leave_role('E2E work manager', [('requisitions.request.create', 'own'), ('requisitions.request.view', 'reports'), ('requisitions.request.approve', 'reports'), ('tasks.task.create', 'own'), ('tasks.task.assign', 'reports'), ('tasks.task.view', 'reports'), ('projects.project.create', 'organization'), ('projects.project.view', 'reports'), ('forms.submission.approve', 'reports'), ('forms.submission.view', 'reports')])
work_hr = leave_role('E2E work HR', [('requisitions.request.view', 'organization'), ('requisitions.request.fulfil', 'organization'), ('requisitions.type.manage', 'organization'), ('forms.form.manage', 'organization'), ('forms.submission.view', 'organization'), ('forms.submission.create', 'own')])
for email, role in (('employee@example.invalid', work_employee), ('deep@example.invalid', work_employee), ('manager@example.invalid', work_manager), ('hr@example.invalid', work_hr)):
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
# Finance journeys (P5): access levels for the same people (union with the levels above), two
# categories, an organization currency and an active budget for the employee's department. The
# module itself is enabled by the journey through the UI.
import datetime as dt
from decimal import Decimal
from orgflow.modules.organization.models import Organization
from orgflow.modules.finance.models import Budget, BudgetLine, ExpenseCategory
Organization.objects.filter(base_currency='').update(base_currency='BDT')
fin_employee = leave_role('E2E finance employee', [('finance.expense.create', 'own'), ('finance.advance.create', 'own')])
fin_manager = leave_role('E2E finance manager', [('finance.expense.create', 'own'), ('finance.expense.view', 'reports'), ('finance.expense.approve', 'reports'), ('finance.advance.view', 'reports')])
fin_officer = leave_role('E2E finance officer', [(code, 'organization') for code in ('finance.reimbursement.manage', 'finance.advance.manage', 'finance.advance.view', 'finance.expense.view', 'finance.category.manage', 'finance.budget.manage', 'finance.budget.view', 'finance.report.view')])
for email, role in (('employee@example.invalid', fin_employee), ('manager@example.invalid', fin_manager), ('hr@example.invalid', fin_officer)):
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
ExpenseCategory.objects.create(name='E2E Travel', code='E2ETRAVEL', requires_receipt_above=Decimal('100'))
ExpenseCategory.objects.create(name='E2E Meals', code='E2EMEALS')
assert staff.department_id, 'the employee of the journeys needs a department'
year = dt.date.today().year
e2e_budget = Budget.objects.create(name='E2E Operations', department=staff.department, currency='BDT', start_date=dt.date(year, 1, 1), end_date=dt.date(year, 12, 31), status='active', created_by=operator)
BudgetLine.objects.create(budget=e2e_budget, category=None, allocated=Decimal('1000'))
# Sales journeys (P6): a sales representative (the employee) and a finance clerk (HR) with their
# access levels (union with the levels above), one tax rate and one catalogue item. The module itself
# is enabled by the journey through the UI.
from orgflow.modules.sales.models import Item, TaxRate
sales_rep = leave_role('E2E sales representative', [(code, 'organization') for code in ('sales.party.view', 'sales.party.manage')] + [(code, 'own') for code in ('sales.quotation.view', 'sales.quotation.manage', 'sales.invoice.view', 'sales.invoice.manage', 'sales.invoice.issue', 'sales.invoice.void', 'sales.report.view')])
sales_finance = leave_role('E2E sales finance', [(code, 'organization') for code in ('sales.party.view', 'sales.invoice.view', 'sales.payment.record', 'sales.report.view')])
for email, role in (('employee@example.invalid', sales_rep), ('hr@example.invalid', sales_finance)):
    UserRole.objects.create(user=User.objects.get(email=email), role=role)
e2e_vat = TaxRate.objects.create(name='E2E VAT 15%', percent=Decimal('15'))
Item.objects.create(code='E2EITEM1', name='E2E Consulting day', kind='service', unit='day', unit_price=Decimal('1000'), default_tax=e2e_vat)
# Communication journeys (P7): two branches and two departments of their own, and four people who
# belong to nobody else's journeys (spare employees, moved into those branches and departments),
# so no earlier journey sees a change. An HR publisher, two people in North/Alpha, one in South/Beta.
# The modules themselves are enabled by the journey through the UI.
from orgflow.modules.organization.models import Branch, Department
north = Branch.objects.create(name='E2E North', code='E2EN')
south = Branch.objects.create(name='E2E South', code='E2ES')
alpha = Department.objects.create(name='E2E Alpha', code='E2EA')
beta = Department.objects.create(name='E2E Beta', code='E2EB')
taken = [staff.pk, boss.pk, hr_person.pk, deep.pk]
spare = list(Employee.objects.filter(status='active', direct_reports__isnull=True, headed_departments__isnull=True, headed_branches__isnull=True).exclude(pk__in=taken).order_by('-employee_code')[:4])
assert len(spare) == 4, 'need four spare employees'
comm_member = leave_role('E2E communication member', [(code, 'own') for code in ('messaging.message.send', 'messaging.group.create', 'documents.document.upload', 'calendar.event.create')] + [('people.employee.view', 'organization')])
comm_hr = leave_role('E2E communication publisher', [(code, 'organization') for code in ('announcements.announcement.publish', 'announcements.announcement.manage', 'announcements.report.view', 'documents.folder.create', 'calendar.organization.manage', 'people.employee.view')] + [(code, 'own') for code in ('messaging.message.send', 'messaging.group.create', 'documents.document.upload', 'calendar.event.create')])
for email, name, person, role, branch, department in (
    ('commhr@example.invalid', 'Hana Publisher', spare[0], comm_hr, north, alpha),
    ('north@example.invalid', 'Nora Northwind', spare[1], comm_member, north, alpha),
    ('north2@example.invalid', 'Noel Northcote', spare[2], comm_member, north, alpha),
    ('south@example.invalid', 'Sana Southgate', spare[3], comm_member, south, beta),
):
    Employee.objects.filter(pk=person.pk).update(branch=branch, department=department, first_name=name.split()[0], last_name=name.split()[1])
    user = User.objects.create(email=email, display_name=name, password=password, employee=person)
    UserRole.objects.create(user=user, role=role)
# Reports journey (Phase 8): the manager also heads their department for the reports hub (union with
# the levels above): the employee report and the department report, both limited to the department.
report_head = leave_role('E2E report head', [('organization.report.view', 'department'), ('people.report.view', 'department'), ('people.employee.view', 'department')])
UserRole.objects.create(user=User.objects.get(email='manager@example.invalid'), role=report_head)
# Menu journey (polish): one account per working role, using the real access levels of the demo
# company (seed_demo_company.LEVELS), each linked to an employee of its own that has no other
# account (the Administrator has none). The journey switches every module on first.
from django.db.models import Q
from orgflow.modules.accounts.authorization import administrator_role
from orgflow.modules.accounts.management.commands.seed_demo_company import LEVELS
level_roles = {}
for level_name, (description, grants) in LEVELS.items():
    level_role = Role.objects.create(name=f'Level {level_name}', description=description)
    for code, scope in grants:
        RolePermission.objects.create(role=level_role, permission=Permission.objects.get(code=code), scope=scope)
    level_roles[level_name] = level_role
free = Employee.objects.filter(status='active').exclude(pk__in=User.objects.exclude(employee=None).values('employee'))
managers = list(free.filter(direct_reports__isnull=False).distinct().order_by('employee_code'))
others = list(free.filter(direct_reports__isnull=True).order_by('employee_code'))
for email, name, levels, kind in (
    ('role-staff@example.invalid', 'Role Staff', ('Employee',), 'other'),
    ('role-linemanager@example.invalid', 'Role Line Manager', ('Employee', 'Line Manager'), 'manager'),
    ('role-head@example.invalid', 'Role Department Head', ('Employee', 'Department Head', 'Line Manager'), 'manager'),
    ('role-branch@example.invalid', 'Role Branch Manager', ('Employee', 'Branch Manager', 'Line Manager'), 'manager'),
    ('role-hr@example.invalid', 'Role HR', ('Employee', 'HR Manager', 'HR Officer'), 'other'),
    ('role-payroll@example.invalid', 'Role Payroll', ('Employee', 'Payroll Officer'), 'other'),
    ('role-finance@example.invalid', 'Role Finance', ('Employee', 'Finance Officer'), 'other'),
    ('role-sales@example.invalid', 'Role Sales', ('Employee', 'Sales Executive'), 'other'),
    ('role-management@example.invalid', 'Role Management', ('Employee', 'Management'), 'other'),
    ('role-admin@example.invalid', 'Role Administrator', (), None),
):
    person = None if kind is None else (managers if kind == 'manager' else others).pop(0)
    user = User.objects.create(email=email, display_name=name, password=password, employee=person)
    for level_name in levels:
        UserRole.objects.create(user=user, role=level_roles[level_name])
    if kind is None:
        UserRole.objects.create(user=user, role=administrator_role())
# Access step 3 journey: an account linked to an employee that holds no level yet. The journey
# adds the Auditor level from the ready-made list and gives it to this account.
audit_person = others.pop(0)
User.objects.create(email='audit.user@example.invalid', display_name='Audit User', password=password, employee=audit_person)
# Access levels journey (access step 2): an office of its own with three people, and an HR officer
# who works elsewhere. The journey gives that officer a level limited to the office.
from orgflow.modules.organization.models import Branch as _Branch
ctg = _Branch.objects.create(name='Chittagong Sales Office', code='E2ECTG')
free2 = list(Employee.objects.filter(status='active', direct_reports__isnull=True, headed_departments__isnull=True, headed_branches__isnull=True).exclude(pk__in=User.objects.exclude(employee=None).values('employee')).order_by('-employee_code')[:4])
assert len(free2) == 4, 'need four free employees for the access journey'
for person, (first, last) in zip(free2[:3], (('Chitra', 'Sarker'), ('Chandan', 'Das'), ('Chaity', 'Nath'))):
    Employee.objects.filter(pk=person.pk).update(branch=ctg, first_name=first, last_name=last)
officer = free2[3]
Employee.objects.filter(pk=officer.pk).exclude(branch=ctg).update(first_name='Hasan', last_name='Officer')
User.objects.create(email='hr.officer@example.invalid', display_name='Hasan Officer', password=password, employee=officer)
# Recruitment journeys: a recruiter (hires, so also creates employees) and an interviewer, each with
# an account of their own and no employee record, so no other journey changes. The module itself is
# enabled, and the opening published, by the journey.
rec_hr = leave_role('E2E recruiter', [('recruitment.hiring.manage', 'organization'), ('people.employee.create', 'organization'), ('people.employee.view', 'organization'), ('hr.onboarding.view', 'organization'), ('recruitment.addon.manage', 'organization')])
rec_int = leave_role('E2E interviewer', [('recruitment.interview.conduct', 'own')])
for email, name, role in (('recruiter@example.invalid', 'Rita Recruiter', rec_hr), ('interviewer@example.invalid', 'Ivan Interviewer', rec_int)):
    user = User.objects.create(email=email, display_name=name, password=password)
    UserRole.objects.create(user=user, role=role)
# Performance review journeys: an HR account with no employee record (it runs the cycle and sees every
# review) and the line manager's right to be chosen and to read reviewer lists. The employee (employee@)
# and the manager (manager@, the employee's line manager) review each other through the real services; the
# module itself is switched on by the journey (seedPerformance in web/e2e/fixtures.ts).
perf_hr = leave_role('E2E performance HR', [('performance.cycle.manage', 'organization'), ('performance.review.view_all', 'organization'), ('people.employee.view', 'organization')])
perf_conduct = leave_role('E2E performance reviewer', [('performance.review.conduct', 'reports')])
perf_user = User.objects.create(email='perfhr@example.invalid', display_name='Pia Performance', password=password)
UserRole.objects.create(user=perf_user, role=perf_hr)
UserRole.objects.create(user=User.objects.get(email='manager@example.invalid'), role=perf_conduct)
# Training journeys: an HR account with no employee record (it runs the catalogue, enrols, records and
# reads the report). The employee (employee@) asks, their line manager (manager@) approves in Approvals;
# the module itself is switched on by the journey (seedTraining in web/e2e/fixtures.ts).
train_hr = leave_role('E2E training HR', [('training.catalogue.manage', 'organization'), ('training.enrolment.manage', 'organization'), ('training.report.view', 'organization'), ('people.employee.view', 'organization')])
train_user = User.objects.create(email='traininghr@example.invalid', display_name='Tara Training', password=password)
UserRole.objects.create(user=train_user, role=train_hr)
# Background jobs journey (P2-E): one failed job to list and retry (no worker runs in the journeys).
from orgflow.common import clock
from orgflow.modules.jobs.models import Job
Job.objects.create(task='files.purge_unlinked', module='files', status='failed', attempts=2, max_attempts=2, last_error='OperationalError: seeded failure for the journey', finished_at=clock.now())
print('users: operator, owner, revoked, deactivated, target, forced, deep, employee, manager, hr, hrrecords')
"

echo "== backend on :$API_PORT"
(cd "$ROOT/backend" && ORGFLOW_DB_USER=orgflow_app exec uv run python manage.py runserver --noreload 127.0.0.1:$API_PORT >"$LOGS/backend.log" 2>&1) & PID=$!
for _ in $(seq 1 60); do curl -s -o /dev/null "http://127.0.0.1:$API_PORT/api/v1/health" && break; sleep 1; done

echo "== journeys"
cd "$ROOT/web" && E2E_API=live pnpm exec playwright test "$@"
