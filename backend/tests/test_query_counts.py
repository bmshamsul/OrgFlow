"""List endpoints do not run more queries when there is more data (no N+1; testing-strategy.md 10).

Each endpoint is called on the small world, the data is then multiplied (employees with users,
roles with grants and assignments, audit entries, login events) and the count must be equal."""

from typing import Any

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import LoginEvent, Role, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.audit.interface import SYSTEM_ACTOR, record
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.authz_world import World, build_world, give, make_role

pytestmark = pytest.mark.django_db
V = "/api/v1/"

ENDPOINTS = [
    "employees?page_size=100",
    "employees?page_size=100&q=e",
    "users?page_size=100",
    "roles?page_size=100",
    "permissions?page_size=100",
    "role-assignments?page_size=100",
    "departments",
    "branches",
    "audit-entries?limit=100",
    "login-events?limit=100",
    "modules",
]


def _grow(w: World, count: int) -> None:
    department = w.departments["Backend"]
    branch = w.branches["HQ"]
    for i in range(count):
        employee = people.create_employee(
            {
                "employee_code": f"N{i:03d}",
                "first_name": f"Extra{i}",
                "department_id": department.pk,
                "branch_id": branch.pk,
                "manager_id": w.employees["alice"].pk,
            }
        )
        user = User.objects.create(
            email=f"extra{i}@example.invalid",
            password=hash_password("x" * 20),
            employee=employee,
        )
        role = make_role(f"Extra role {i}", ("people.employee.view", "department"))
        give(user, role, ("department", department, True))
        org.create_department({"name": f"Extra dept {i}", "parent_id": w.departments["HR"].pk})
        org.create_branch({"name": f"Extra branch {i}"})
        record(
            module="people",
            action="employee.update",
            entity_type="people.employee",
            entity_id=employee.pk,
            actor=SYSTEM_ACTOR,
            after={"job_title": "x"},
        )
        LoginEvent.objects.create(
            user=user, identifier_hash="h" * 64, outcome="success", channel="web"
        )


@pytest.mark.parametrize("path", ENDPOINTS)
def test_query_count_does_not_grow_with_the_data(path: str) -> None:
    org.create_organization({"name": "Example"})
    w = build_world()
    admin = w.users["dan"]
    give(admin, make_role("Everything", *_every_permission()))
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(admin).access_token}"
    )

    def count() -> tuple[int, int]:
        with CaptureQueriesContext(connection) as queries:
            response: Any = client.get(V + path)
        assert response.status_code == 200, response.content
        body = response.json()
        rows = body["results"] if isinstance(body, dict) and "results" in body else body
        return len(queries), len(rows)

    count()  # warm-up: one-time costs are not growth
    small_queries, small_rows = count()
    _grow(w, 12)
    large_queries, large_rows = count()
    assert large_rows >= small_rows
    assert large_queries == small_queries, f"{path}: {small_queries} -> {large_queries} queries"
    assert UserRole.objects.count() > 12 and Role.objects.count() > 12


def _every_permission() -> list[tuple[str, str]]:
    from orgflow.modules.accounts.models import Permission

    return [(p.code, "organization") for p in Permission.objects.all()]


# --- leave application lists (P2-A review) --------------------------------------------------------


@pytest.mark.parametrize("path", ["leave/me/applications", "leave/applications", "leave/calendar"])
def test_leave_application_lists_do_not_grow_with_the_data(lw: Any, path: str) -> None:
    from orgflow.modules.files import services as files

    lw.grant("dina", ("leave.application.apply", "own"))
    lw.grant("bob", ("leave.application.view", "organization"))
    client = lw.client("dina" if path.startswith("leave/me") else "bob")
    url = V + path + ("?from=2031-03-01&to=2031-05-31" if path == "leave/calendar" else "")

    def one(offset: int, who: str) -> None:
        pdf = files.upload(
            user=lw.user("dina"),
            purpose="leave.attachment",
            filename="a.pdf",
            content=b"%PDF-1.4\n%x\n",
        )
        lw.apply(who, offset, attachment_file_id=str(pdf.pk) if who == "dina" else None)

    def count() -> tuple[int, int]:
        with CaptureQueriesContext(connection) as queries:
            response: Any = client.get(url)
        assert response.status_code == 200, response.content
        body = response.json()
        rows = body["results"] if isinstance(body, dict) and "results" in body else body
        return len(queries), len(rows)

    one(0, "dina")
    count()  # warm-up
    small_queries, small_rows = count()
    for i in range(1, 7):
        one(7 * i, "dina")
        lw.apply("carol", 7 * i)  # other people, with their departments and branches
    large_queries, large_rows = count()
    assert large_rows > small_rows
    assert large_queries == small_queries, f"{path}: {small_queries} -> {large_queries} queries"
