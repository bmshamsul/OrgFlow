"""HTTP-level authorization scenarios (P1-F.2; authorization-model.md 9 items 9, 10, 14, 15, 17,
21, 22; P1-E deferrals: role removal is immediate, last administrator via the API)."""

import io
from collections.abc import Iterator
from typing import Any

import pytest
from django.core.management import CommandError, call_command
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import administrator_role, resolve, sync_permissions
from orgflow.modules.accounts.models import User, UserRole
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.authz_world import World, build_world, give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
V = "/api/v1/"


@pytest.fixture
def w() -> World:
    org.create_organization({"name": "Example"})
    return build_world()


def as_user(user: User) -> APIClient:
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
    )
    return client


def ids_of(response: Any) -> set[str]:
    return {row["id"] for row in response.json()["results"]}


def test_list_detail_search_and_count_parity(w: World) -> None:
    give(w.users["alice"], make_role("Head", ("people.employee.view", "department")))
    client = as_user(w.users["alice"])
    listed = client.get(V + "employees?page_size=100")
    expected = {str(w.employees[n].pk) for n in ("alice", "carol", "dina")}
    assert ids_of(listed) == expected and listed.json()["count"] == 3
    for employee in people.employees():
        status = client.get(f"{V}employees/{employee.pk}").status_code
        assert status == (200 if str(employee.pk) in expected else 404)
    assert ids_of(client.get(V + "employees?q=fin")) == set()  # out of scope even when it matches
    assert ids_of(client.get(V + "employees?q=dina")) == {str(w.employees["dina"].pk)}
    assert client.get(V + "employees?status=all").json()["count"] == 3


def test_write_references_must_be_in_scope(w: World) -> None:
    give(
        w.users["alice"],
        make_role(
            "Head",
            ("people.employee.view", "department"),
            ("people.employee.update", "department"),
            ("people.employee.create", "department"),
            ("people.employee.transfer", "department"),
        ),
    )
    client = as_user(w.users["alice"])
    carol = w.employees["carol"].pk
    outside_manager = client.patch(
        f"{V}employees/{carol}", {"manager_id": str(w.employees["fin"].pk)}, format="json"
    )
    assert (
        outside_manager.status_code == 400
        and outside_manager.json()["error"]["details"][0]["field"] == "manager_id"
    )
    to_finance = client.post(
        f"{V}employees/{carol}/transfer",
        {"department_id": str(w.departments["Finance"].pk)},
        format="json",
    )
    assert to_finance.status_code == 400
    create_outside = client.post(
        V + "employees",
        {
            "employee_code": "X1",
            "first_name": "X",
            "department_id": str(w.departments["Finance"].pk),
            "branch_id": str(w.branches["Plant"].pk),
        },
        format="json",
    )
    assert create_outside.status_code == 400
    ok = client.post(
        f"{V}employees/{carol}/transfer",
        {"department_id": str(w.departments["Mobile"].pk)},
        format="json",
    )
    assert ok.status_code == 200 and ok.json()["department"]["name"] == "Mobile"


def test_user_link_to_out_of_scope_employee_is_rejected(w: World) -> None:
    hana = people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "Hana",
            "department_id": w.departments["Engineering"].pk,
            "branch_id": w.branches["HQ"].pk,
        }
    )
    target = User.objects.create(email="t@example.invalid", employee=hana)
    give(
        w.users["alice"],
        make_role(
            "Accounts",
            ("accounts.user.view", "department"),
            ("accounts.user.link_employee", "department"),
            ("people.employee.view", "department"),
        ),
    )
    response = as_user(w.users["alice"]).post(
        f"{V}users/{target.pk}/link-employee",
        {"employee_id": str(w.employees["fin"].pk)},
        format="json",
    )
    assert (
        response.status_code == 400
        and response.json()["error"]["details"][0]["field"] == "employee_id"
    )


def test_linked_user_field_is_only_shown_to_account_managers(w: World) -> None:
    give(w.users["bob"], make_role("Directory", ("people.employee.view", "organization")))
    plain = as_user(w.users["bob"]).get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert "user_id" not in plain
    admin = as_user(w.users["dan"]).get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert admin["user_id"] == str(w.users["carol"].pk)


@pytest.fixture
def business(settings: Any) -> Iterator[ModuleRegistry]:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    with override(
        registry=registry,
        state=InMemoryModuleStateProvider(registry, enabled_modules=("dummy_pay",)),
    ):
        sync_permissions(registry)
        settings.ROOT_URLCONF = "tests.urls_business"
        yield registry


def test_administrator_is_denied_on_business_routes(w: World, business: ModuleRegistry) -> None:
    business_routes = [
        spec.code
        for m in current().registry
        for spec in m.permissions
        if spec.category == "business"
    ]
    assert "dummy_pay.run.view" in business_routes
    response = as_user(w.users["dan"]).get("/t/pay-runs")
    assert response.status_code == 403 and response.json()["error"]["code"] == "PERMISSION_DENIED"
    payroll = make_role("Payroll Officer", ("dummy_pay.run.view", "organization"))
    give(w.users["carol"], payroll)
    assert as_user(w.users["carol"]).get("/t/pay-runs").status_code == 200


def test_effective_access_endpoint_uses_the_enforcement_resolver(w: World) -> None:
    give(w.users["alice"], make_role("Head", ("people.employee.view", "department")))
    response = as_user(w.users["dan"]).get(
        f"{V}users/{w.users['alice'].pk}/effective-access?permission=people.employee.view"
    )
    assert response.status_code == 200
    expected = resolve(User.objects.get(pk=w.users["alice"].pk), "people.employee.view").as_dict()
    assert response.json() == {"permission": "people.employee.view", "scope": expected}
    unknown = as_user(w.users["dan"]).get(
        f"{V}users/{w.users['alice'].pk}/effective-access?permission=nope"
    )
    assert unknown.status_code == 400


def test_system_role_is_protected_through_the_api(w: World) -> None:
    client = as_user(w.users["dan"])
    admin = administrator_role().pk
    assert client.patch(f"{V}roles/{admin}", {"grants": []}, format="json").status_code == 403
    assert client.delete(f"{V}roles/{admin}").status_code == 403
    assert client.post(f"{V}roles/{admin}/deactivate").status_code == 403
    clash = client.post(V + "roles", {"name": "Administrator"}, format="json")
    assert clash.status_code == 400 and clash.json()["error"]["details"][0]["code"] == "RESERVED"
    detail = client.get(f"{V}roles/{admin}").json()
    assert detail["is_system"] and len(detail["grants"]) == 30


def test_self_assignment_is_refused_and_audited_through_the_api(w: World) -> None:
    role = make_role("Viewer", ("people.employee.view", "own"))
    response = as_user(w.users["dan"]).post(
        V + "role-assignments",
        {"user_id": str(w.users["dan"].pk), "role_id": str(role.pk)},
        format="json",
    )
    assert response.status_code == 403
    assert (
        AuditEntry.objects.filter(
            action="role_assignment.add", severity="security", context__outcome="denied"
        ).count()
        == 1
    )


def test_role_removal_takes_effect_on_the_next_request(w: World) -> None:
    assignment = give(
        w.users["bob"], make_role("Directory", ("people.employee.view", "organization"))
    )
    client = as_user(w.users["bob"])
    assert client.get(V + "employees").status_code == 200
    removed = as_user(w.users["dan"]).delete(f"{V}role-assignments/{assignment.pk}")
    assert removed.status_code == 204
    assert client.get(V + "employees").status_code == 403


def test_last_administrator_cannot_be_deactivated_or_unassigned_through_the_api(w: World) -> None:
    dan, fay = as_user(w.users["dan"]), as_user(w.users["fay"])
    assert dan.post(f"{V}users/{w.users['fay'].pk}/deactivate").status_code == 200
    blocked = fay.post(f"{V}users/{w.users['dan'].pk}/deactivate")
    assert blocked.status_code == 401  # fay was deactivated: her token is revoked
    last = UserRole.objects.get(user=w.users["dan"], role=administrator_role())
    helper = give(
        w.users["alice"],
        make_role(
            "Helper",
            ("accounts.user.assign_role", "organization"),
            ("accounts.admin_role.assign", "organization"),
            ("accounts.user.activate", "organization"),
            ("accounts.user.view", "organization"),
        ),
    )
    client = as_user(w.users["alice"])
    assert (
        client.delete(f"{V}role-assignments/{last.pk}").json()["error"]["code"]
        == "DEPENDENCY_VIOLATION"
    )
    assert (
        client.post(f"{V}users/{w.users['dan'].pk}/deactivate").json()["error"]["code"]
        == "DEPENDENCY_VIOLATION"
    )
    assert helper.pk


def test_sensitive_access_report(w: World, business: ModuleRegistry) -> None:
    give(w.users["carol"], make_role("Payroll Officer", ("dummy_pay.run.view", "organization")))
    response = as_user(w.users["dan"]).get(V + "sensitive-access")
    assert response.status_code == 200
    rows = {
        row["permission"]: {u["id"] for u in row["users"]} for row in response.json()["results"]
    }
    # Every sensitive permission is listed, also those nobody holds.
    assert rows == {
        "dummy_pay.run.view": {str(w.users["carol"].pk)},
        "people.employee.view_personal": set(),
        "hr.private.view": set(),
        "hr.document.manage": set(),
        "hr.note.manage": set(),
        "leave.application.view_detail": set(),
        "performance.review.view_all": set(),
        "recruitment.hiring.manage": set(),
        "messaging.admin.moderate": set(),
        "hr.field.manage": set(),
        "hr.private.update": set(),
        "hr.document_private.view": set(),
        "performance.increment.propose": set(),
        **{
            f"payroll.{code}": set()
            for code in (
                "salary.view",
                "salary.manage",
                "salary.approve",
                "input.manage",
                "import.manage",
                "run.view",
                "run.process",
                "run.finalize",
                "payment_file.export",
                "settlement.manage",
                "payslip.view",
                "report.view",
            )
        },
    }


def test_unknown_query_parameters_are_rejected(w: World) -> None:
    response = as_user(w.users["dan"]).get(V + "employees?departmnt=x")
    assert response.status_code == 400 and response.json()["error"]["code"] == "INVALID_FILTER"


def test_inactive_departments_are_listed_only_for_managers(w: World) -> None:
    old = org.create_department({"name": "Old"})
    org.deactivate_department(old.pk)
    give(w.users["bob"], make_role("Nothing", ("people.employee.view", "own")))
    plain = as_user(w.users["bob"])
    assert str(old.pk) not in ids_of(
        plain.get(V + "departments?include_inactive=true&page_size=100")
    )
    assert plain.get(f"{V}departments/{old.pk}").status_code == 404
    admin = as_user(w.users["dan"])
    assert str(old.pk) in ids_of(admin.get(V + "departments?include_inactive=true&page_size=100"))


def test_audit_and_login_feeds_paginate_with_an_opaque_cursor(w: World) -> None:
    client = as_user(w.users["dan"])
    first = client.get(V + "audit-entries?limit=5")
    assert first.status_code == 200 and len(first.json()["results"]) == 5
    cursor = first.json()["next"]
    second = client.get(V + f"audit-entries?limit=5&cursor={cursor}")
    assert not ids_of(first) & ids_of(second)
    security = client.get(V + "audit-entries?severity=security").json()["results"]
    assert all(e["severity"] == "security" for e in security)
    assert client.get(V + "login-events").status_code == 200


# --- bootstrap (DR-36; scenario 17) -------------------------------------------------------------


def _bootstrap(**extra: str) -> str:
    out = io.StringIO()
    call_command(
        "bootstrap_organization",
        "--organization-name",
        "Acme",
        "--admin-email",
        "admin@example.invalid",
        stdout=out,
        **extra,
    )
    return out.getvalue()


def test_bootstrap_creates_the_organization_and_a_baseline_only_administrator(
    business: ModuleRegistry,
) -> None:
    output = _bootstrap()
    password = output.split("one-time password: ")[1].split()[0]
    admin = User.objects.get(email="admin@example.invalid")
    assert admin.must_change_password
    assert list(UserRole.objects.filter(user=admin).values_list("role__system_key", flat=True)) == [
        "administrator"
    ]
    assert org.get_organization().name == "Acme"
    for code in ("dummy_pay.run.view", "dummy_pay.slip.view"):
        assert resolve(User.objects.get(pk=admin.pk), code).empty
    effective = as_user(admin)
    User.objects.filter(pk=admin.pk).update(must_change_password=False)
    body = effective.get(
        f"{V}users/{admin.pk}/effective-access?permission=dummy_pay.run.view"
    ).json()
    assert body["scope"]["all"] is False and body["scope"]["employee_ids"] == []
    assert effective.get("/t/pay-runs").status_code == 403
    assert password not in str(list(AuditEntry.objects.values_list("changes", "context")))
    assert AuditEntry.objects.filter(action="role_assignment.add", severity="security").count() == 1


def test_bootstrap_refuses_on_a_non_empty_installation(business: ModuleRegistry) -> None:
    _bootstrap()
    before = (User.objects.count(), AuditEntry.objects.count())
    with pytest.raises(CommandError, match="not empty"):
        _bootstrap()
    assert (User.objects.count(), AuditEntry.objects.count()) == before


def test_bootstrap_creates_the_plain_ready_made_levels_unassigned(
    business: ModuleRegistry,
) -> None:
    from orgflow.modules.accounts import roles, templates
    from orgflow.modules.accounts.models import Permission, Role

    _bootstrap()
    plain, owner_only = roles.split_templates()
    registered = set(Permission.objects.filter(is_registered=True).values_list("code", flat=True))
    assert {t.name for t in owner_only} == {
        "HR Manager",
        "HR Officer",
        "Payroll Approver",
        "Payroll Officer",
    }
    for template in plain:
        role = Role.objects.get(name=template.name)
        assert not role.is_system and role.is_active and not role.assignments.exists()
        held = {(g.permission.code, g.scope) for g in role.grants.select_related("permission")}
        assert held == set(templates.grants_of(template, registered))
        assert not any(g.permission.sensitive for g in role.grants.select_related("permission"))
    for template in owner_only:
        assert not Role.objects.filter(name=template.name).exists()
    assert AuditEntry.objects.filter(
        action="role.create", context__reason="bootstrap"
    ).count() == len(plain)


def test_permission_list_marks_organization_only_permissions(w: World) -> None:
    give(w.users["alice"], make_role("Roles", ("accounts.role.view", "organization")))
    client = as_user(w.users["alice"])
    rows: list[dict] = []  # type: ignore[type-arg]
    for page in (1, 2):  # more than 100 permissions are registered
        rows += client.get(V + f"permissions?page_size=100&page={page}").json()["results"]
    flags = {row["code"]: row["organization_only"] for row in rows}
    assert flags["accounts.role.manage"] is True
    assert flags["people.employee.view"] is False
