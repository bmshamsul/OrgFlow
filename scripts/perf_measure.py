"""Seeded performance measurement (P1-J). Run through ``manage.py shell`` by scripts/perf.sh against
the dedicated database ``orgflow_perf`` as the runtime role: adds about two years of audit data
on top of the 500 seeded employees, then times API calls in process (real middleware and
database). Prints a Markdown table. Synthetic data only."""

import datetime as dt
import json
import os
import random
import re
import secrets
import statistics
import time

from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext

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
    password = hash_password(secrets.token_urlsafe(24))  # nobody signs in: sessions are forced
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


# --- every module: main list, detail, report and summary endpoints (Phase 8) ---------------------
ROOT = os.environ.get("PERF_ROOT", ".")
SWEEP_RUNS = int(os.environ.get("PERF_SWEEP_RUNS", "15"))
THIS_MONTH = dt.date.today().strftime("%Y-%m")
LAST_MONTH = (dt.date.today().replace(day=1) - dt.timedelta(days=1)).strftime("%Y-%m")
YEAR = dt.date.today().year
# Query strings the endpoints need to answer at all (found by the first run; no value is secret).
DAYS = f"from={YEAR}-01-01&to={YEAR}-12-31"
QUERY = {
    "attendance/reports/monthly": f"month={LAST_MONTH}",
    "attendance/reports/monthly/export": f"month={LAST_MONTH}",
    "attendance/inputs": f"month={LAST_MONTH}",
    "leave/reports/summary": DAYS,
    "leave/reports/summary/export": DAYS,
    "leave/calendar": f"from={YEAR}-01-01&to={YEAR}-01-31",
    "calendar/events": f"from={YEAR}-06-01&to={YEAR}-06-30",
    "reports/employees": DAYS,
    "reports/employees/export": DAYS,
    # A month with a finalized run, so the payroll section of the department report is measured.
    "reports/departments/{department_id}": f"month={LAST_MONTH}",
    "reports/departments/{department_id}/export": f"month={LAST_MONTH}",
    "finance/reports/expenses": DAYS,
    "finance/reports/export": "report=expenses&" + DAYS,
    "sales/reports/invoices": DAYS,
    "sales/reports/quotations": DAYS,
    "sales/reports/sales": DAYS,
    "sales/reports/export": "report=invoices&" + DAYS,
    "messaging/search": "q=quarterly",
    "documents/search": "q=policy",
    "users/{user_id}/effective-access": "permission=people.employee.view",
}
# Query strings that need a row of the database (filled in by ``context()``).
NEEDS = {
    "employees/manager-suggestions": "department={department}&branch={branch}",
    "payroll/reports/run-summary": "run={run}",
    "payroll/reports/components": "run={run}",
    "payroll/reports/export": "report=run-summary&run={run}",
    "forms/submissions/export": "form={form}",
}
SKIP = {"auth/csrf", "health", "system/info", "reference-data"}
ID_SOURCES = {
    "employee_id": "employees",
    "user_id": "users",
    "department_id": "departments",
    "branch_id": "branches",
    "conversation_id": "messaging/conversations",
    "event_id": "calendar/events",
    "correction_id": "attendance/corrections",
    "advance_id": "finance/advances",
    "submission_id": "forms/submissions",
    "payslip_id": "payroll/me/payslips",
    "batch_id": "payroll/imports",
    "template_id": "payroll/import-templates",
    "request_id": "approvals/inbox",
    "document_id": "documents/search",
    "folder_id": "documents/folders",
}
# The first row of some lists is not one this account may open: choose by name.
PREFER = {"folder_id": "Folder "}


def first_ids(client: Client, path: str, limit: int = 1, prefer: str = "") -> list[str]:
    if path in QUERY:
        path += "?" + QUERY[path]
    response = client.get(V + path + ("&" if "?" in path else "?") + f"page_size={limit}")
    if response.status_code == 400:  # a list that is not paged
        response = client.get(V + path)
    if response.status_code != 200:
        return []
    body = json.loads(response.content)
    rows = (
        body
        if isinstance(body, list)
        else next(
            (v for v in body.values() if isinstance(v, list) and v and isinstance(v[0], dict)), []
        )
    )
    rows = [r for r in rows if isinstance(r, dict) and "id" in r]
    if prefer:
        rows = [r for r in rows if str(r.get("name", "")).startswith(prefer)]
    return [str(r["id"]) for r in rows][:limit]


def context(client: Client) -> dict[str, str]:
    """Ids the query strings above need, taken from the first row of each list."""
    found = {
        "department": first_ids(client, "departments"),
        "branch": first_ids(client, "branches"),
        "run": first_ids(client, "payroll/runs"),
        "form": first_ids(client, "forms"),
    }
    return {k: (v[0] if v else "") for k, v in found.items()}


def measure(client: Client, path: str) -> dict:
    full = V + path
    with CaptureQueriesContext(connection) as ctx:
        response = client.get(full)
    queries = len(ctx)
    status = response.status_code
    size = len(response.content)
    samples = []
    if status < 400:
        for _ in range(2):
            client.get(full)
        for _ in range(SWEEP_RUNS):
            t0 = time.perf_counter()
            client.get(full)
            samples.append((time.perf_counter() - t0) * 1000)
        samples.sort()
    return {
        "path": path,
        "status": status,
        "queries": queries,
        "bytes": size,
        "p50": statistics.median(samples) if samples else 0.0,
        "p95": samples[max(int(len(samples) * 0.95) - 1, 0)] if samples else 0.0,
    }


def rows_in(client: Client, path: str) -> int:
    response = client.get(V + path)
    if response.status_code != 200:
        return -1
    body = json.loads(response.content)
    rows = (
        body
        if isinstance(body, list)
        else next((v for v in body.values() if isinstance(v, list)), [])
    )
    return len(rows)


def per_row_queries(client: Client, path: str) -> str:
    """Compare the query count of a short and a long page: it must not grow with the rows."""
    sep = "&" if "?" in path else "?"
    counts = []
    for size in (3, 30):
        target = f"{path}{sep}page_size={size}"
        with CaptureQueriesContext(connection) as ctx:
            response = client.get(V + target)
        if response.status_code != 200:
            return ""  # not a paged list
        counts.append((len(ctx), rows_in(client, target)))
    (few_q, few_n), (many_q, many_n) = counts
    if many_n > few_n and many_q - few_q > 2:
        return f"PER-ROW ({few_q} queries for {few_n} rows, {many_q} for {many_n})"
    return ""


def sweep(client: Client) -> list[dict]:
    schema = json.load(open(os.path.join(ROOT, "packages/api-client/openapi.json")))
    gets = [p.removeprefix("/api/v1/") for p, v in schema["paths"].items() if "get" in v]
    results = []
    ctx = context(client)
    for path in sorted(gets):
        if path in SKIP:
            continue
        target = path
        if "{" in path:
            if path.startswith("messaging/messages/"):
                results.append({"path": path, "status": 0, "note": "needs an edited message"})
                continue
            match = re.search(r"\{(\w+)\}", path)
            name = match.group(1)
            if name == "month":
                value = LAST_MONTH
            else:
                source = ID_SOURCES.get(name) or path[: path.index("{")].rstrip("/")
                ids = first_ids(client, source, prefer=PREFER.get(name, ""))
                if not ids:
                    results.append({"path": path, "status": 0, "note": "no sample row"})
                    continue
                value = ids[0]
            target = path.replace(match.group(0), value)
            if "{" in target:
                continue
        query = QUERY.get(path, "")
        if path in NEEDS:
            query = NEEDS[path].format(**ctx)
        row = measure(client, target + (("?" + query) if query else ""))
        row["path"] = path
        if "{" not in path and row["status"] == 200:
            row["note"] = per_row_queries(client, target + (("?" + query) if query else ""))
        results.append(row)
    return results


sweep_rows = sweep(op)

print(
    f"employees: {Employee.objects.count()}, audit entries: {AuditEntry.objects.count()}, "
    f"runs per case: {RUNS}"
)
print("| Call | Status | p50 ms | p95 ms | max ms | p95 < 500 ms |")
print("|---|---|---|---|---|---|")
for label, status, p50, p95, worst in rows:
    ok = "yes" if p95 < 500 else "NO"
    print(f"| {label} | {status} | {p50:.1f} | {p95:.1f} | {worst:.1f} | {ok} |")

print()
print(
    f"All GET endpoints as the operator, {SWEEP_RUNS} timed runs each (in process, real database)."
)
print("| Endpoint | Status | Queries | KB | p50 ms | p95 ms | p95 < 500 ms | Note |")
print("|---|---|---|---|---|---|---|---|")
for r in sweep_rows:
    if "queries" not in r:
        print(f"| {r['path']} | - | - | - | - | - | - | {r.get('note', '')} |")
        continue
    ok = "yes" if r["p95"] < 500 or r["status"] >= 400 else "NO"
    print(
        f"| {r['path']} | {r['status']} | {r['queries']} | {r['bytes'] / 1024:.1f} "
        f"| {r['p50']:.1f} | {r['p95']:.1f} | {ok} | {r.get('note', '')} |"
    )
