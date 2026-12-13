"""Seeded performance measurement (P1-J). Run through ``manage.py shell`` by scripts/perf.sh against
the dedicated database ``orgflow_perf`` as the runtime role: adds about two years of audit data
on top of the 500 seeded employees, then times API calls in process (real middleware and
database). Prints a Markdown table. Synthetic data only."""

import datetime as dt
import json
import os
import random
import statistics
import time

from django.test import Client

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import Permission, Role, RolePermission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.people.models import Employee

AUDIT_ROWS = int(os.environ.get("PERF_AUDIT_ROWS", "120000"))
RUNS = int(os.environ.get("PERF_RUNS", "60"))
V = "/api/v1/"
rng = random.Random(7)  # noqa: S311 (synthetic data, not security)


def seed_audit() -> None:
    if AuditEntry.objects.count() >= AUDIT_ROWS:
        return
    employees = list(Employee.objects.values_list("pk", flat=True))
    actor = User.objects.get(email="perf-operator@example.invalid").pk
    actions = [
        ("people", "employee.update", "people.employee", "info"),
        ("people", "employee.create", "people.employee", "info"),
        ("accounts", "login.success", "accounts.user", "info"),
        ("accounts", "role_assignment.add", "accounts.userrole", "security"),
        ("organization", "department.update", "organization.department", "info"),
    ]
    end = dt.datetime.now(dt.UTC)
    start = end - dt.timedelta(days=730)
    batch: list[AuditEntry] = []
    for _ in range(AUDIT_ROWS):
        module, action, entity, severity = rng.choice(actions)
        batch.append(
            AuditEntry(
                at=start + (end - start) * rng.random(),
                actor_type="user",
                actor_user_id=actor,
                module=module,
                action=action,
                entity_type=entity,
                entity_id=str(rng.choice(employees)),
                changes={"job_title": {"before": "Analyst", "after": "Lead"}},
                severity=severity,
            )
        )
        if len(batch) == 5000:
            AuditEntry.objects.bulk_create(batch)
            batch = []
    if batch:
        AuditEntry.objects.bulk_create(batch)


def seed_users() -> tuple[User, User]:
    password = hash_password("perf only passphrase 123")
    role = Role.objects.create(name="Perf operator")
    for p in Permission.objects.all():
        RolePermission.objects.create(role=role, permission=p, scope="organization")
    operator = User.objects.create(email="perf-operator@example.invalid", password=password)
    UserRole.objects.create(user=operator, role=role)
    boss = (
        Employee.objects.filter(direct_reports__isnull=False).distinct().first()
        or Employee.objects.first()
    )
    reader = Role.objects.create(name="Perf manager")
    RolePermission.objects.create(
        role=reader, permission=Permission.objects.get(code="people.employee.view"), scope="reports"
    )
    manager = User.objects.create(
        email="perf-manager@example.invalid", password=password, employee=boss
    )
    UserRole.objects.create(user=manager, role=reader)
    return operator, manager


def timed(client: Client, path: str, runs: int = RUNS) -> tuple[float, float, float, int]:
    for _ in range(3):
        client.get(path)
    samples = []
    status = 0
    for _ in range(runs):
        t0 = time.perf_counter()
        status = client.get(path).status_code
        samples.append((time.perf_counter() - t0) * 1000)
    samples.sort()
    return statistics.median(samples), samples[int(len(samples) * 0.95) - 1], samples[-1], status


if not User.objects.filter(email="perf-operator@example.invalid").exists():
    seed_users()
seed_audit()
operator = User.objects.get(email="perf-operator@example.invalid")
manager = User.objects.get(email="perf-manager@example.invalid")


def client_for(user: User) -> Client:
    return Client(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}",
        HTTP_HOST="localhost",
    )


op, mg = client_for(operator), client_for(manager)
sample = Employee.objects.select_related("department").order_by("employee_code")[200]
name = sample.first_name
cases = [
    ("GET /me", op, V + "me"),
    ("employees page 1 (25)", op, V + "employees?page_size=25"),
    ("employees last page", op, V + "employees?page_size=25&page=20"),
    (f"employees search q={name}", op, V + f"employees?q={name}"),
    (
        "employees by department + sub-departments",
        op,
        V + f"employees?department={sample.department_id}&include_sub_departments=true",
    ),
    ("employee detail", op, V + f"employees/{sample.pk}"),
    ("employees list, scope 'reports' user", mg, V + "employees?page_size=25"),
    ("departments (all)", op, V + "departments"),
    ("users list", op, V + "users?page_size=25"),
    ("roles list", op, V + "roles"),
    ("audit feed, newest 50", op, V + "audit-entries?limit=50"),
    ("audit feed, filter action", op, V + "audit-entries?limit=50&action=employee.update"),
    (
        "audit feed, one record's history",
        op,
        V + f"audit-entries?limit=50&entity_type=people.employee&entity_id={sample.pk}",
    ),
    ("audit feed, security only", op, V + "audit-entries?limit=50&severity=security"),
    ("login history, newest 50", op, V + "login-events?limit=50"),
]
rows = []
for label, client, path in cases:
    p50, p95, worst, status = timed(client, path)
    rows.append((label, status, p50, p95, worst))

# Deep paging: follow the audit cursor 40 pages (2000 entries) and time each page.
page_times, url = [], V + "audit-entries?limit=50"
for _ in range(40):
    t0 = time.perf_counter()
    body = json.loads(op.get(url).content)
    page_times.append((time.perf_counter() - t0) * 1000)
    if not body.get("next"):
        break
    url = V + "audit-entries?limit=50&cursor=" + body["next"]
page_times.sort()
rows.append(
    (
        "audit feed, 40 cursor pages deep",
        200,
        statistics.median(page_times),
        page_times[int(len(page_times) * 0.95) - 1],
        page_times[-1],
    )
)

anon = Client(HTTP_HOST="localhost")
login_times = []
for _ in range(5):  # the login throttle allows five failures per window
    t0 = time.perf_counter()
    anon.post(
        V + "auth/login",
        {"email": "perf-operator@example.invalid", "password": "wrong"},
        content_type="application/json",
    )
    login_times.append((time.perf_counter() - t0) * 1000)
login_times.sort()
rows.append(
    (
        "POST login (wrong password; Argon2 verify, by design)",
        401,
        statistics.median(login_times),
        login_times[-1],
        login_times[-1],
    )
)

print(
    f"employees: {Employee.objects.count()}, audit entries: {AuditEntry.objects.count()}, "
    f"runs per case: {RUNS}"
)
print("| Call | Status | p50 ms | p95 ms | max ms | p95 < 500 ms |")
print("|---|---|---|---|---|---|")
for label, status, p50, p95, worst in rows:
    ok = "yes" if p95 < 500 else "NO"
    print(f"| {label} | {status} | {p50:.1f} | {p95:.1f} | {worst:.1f} | {ok} |")
