"""Server-computed ``can_*`` flags that the screens show buttons from (permission UI audit,
2026-12-22). Each flag is computed with the same test the write uses, so a flag that is true
means the action is accepted and one that is false means it is refused (403 or 404)."""

from collections.abc import Iterator
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.accounts.models import User
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from tests.authz_world import World, add_owner, build_world, give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
V = "/api/v1/"
PAY = "dummy_pay.run.view"


@pytest.fixture
def w() -> World:
    org.create_organization({"name": "Example"})
    return build_world()


@pytest.fixture(autouse=True)
def business() -> Iterator[None]:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    with override(
        registry=registry,
        state=InMemoryModuleStateProvider(registry, enabled_modules=("dummy_pay",)),
    ):
        sync_permissions(registry)
        yield


def as_user(user: User) -> APIClient:
    client = APIClient()
    client.credentials(
        HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
    )
    return client


# --- employees (F1) -------------------------------------------------------------------------


def test_employee_flags_follow_the_scope_of_each_write(w: World) -> None:
    # Sees everyone, but may edit only inside the own department range and transfer nobody.
    give(
        w.users["alice"],
        make_role(
            "Head",
            ("people.employee.view", "organization"),
            ("people.employee.update", "department"),
            ("people.employee.deactivate", "branch"),
        ),
    )
    client = as_user(w.users["alice"])
    carol = client.get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert carol["can_update"] is True  # Backend is under Alice's Engineering
    assert carol["can_transfer"] is False  # not held at all
    assert carol["can_deactivate"] is False  # branch scope reaches HQ only, Carol is at Plant
    fin = client.get(f"{V}employees/{w.employees['fin'].pk}").json()
    assert (fin["can_update"], fin["can_transfer"], fin["can_deactivate"]) == (False, False, False)
    bob = client.get(f"{V}employees/{w.employees['bob'].pk}").json()  # HQ, HR department
    assert bob["can_update"] is False and bob["can_deactivate"] is True
    # The flags agree with what the writes answer.
    assert client.patch(
        f"{V}employees/{w.employees['fin'].pk}", {"job_title": "x"}, format="json"
    ).status_code in (403, 404)
    assert (
        client.patch(
            f"{V}employees/{w.employees['carol'].pk}", {"job_title": "x"}, format="json"
        ).status_code
        == 200
    )


def test_employee_flags_are_all_false_for_a_viewer_and_true_for_an_owner(w: World) -> None:
    give(w.users["bob"], make_role("Viewer", ("people.employee.view", "organization")))
    viewer = as_user(w.users["bob"]).get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert (viewer["can_update"], viewer["can_transfer"], viewer["can_deactivate"]) == (
        False,
        False,
        False,
    )
    owner = as_user(add_owner()).get(f"{V}employees/{w.employees['carol'].pk}").json()
    assert (owner["can_update"], owner["can_transfer"], owner["can_deactivate"]) == (
        True,
        True,
        True,
    )


def test_employee_lists_carry_no_action_flags(w: World) -> None:
    give(w.users["bob"], make_role("Viewer", ("people.employee.view", "organization")))
    row = as_user(w.users["bob"]).get(f"{V}employees").json()["results"][0]
    assert "can_update" not in row


# --- departments and branches (F9) -----------------------------------------------------------


def test_department_and_branch_flags_follow_the_manage_scope(w: World) -> None:
    give(
        w.users["alice"],
        make_role(
            "Head",
            ("organization.department.manage", "department"),
            ("organization.branch.manage", "branch"),
        ),
    )
    client = as_user(w.users["alice"])
    eng, fin = w.departments["Engineering"].pk, w.departments["Finance"].pk
    assert client.get(f"{V}departments/{eng}").json()["can_manage"] is True
    assert client.get(f"{V}departments/{fin}").json()["can_manage"] is False
    assert (
        client.patch(f"{V}departments/{fin}", {"description": "x"}, format="json").status_code
        == 404
    )
    listed = {r["name"]: r for r in client.get(f"{V}departments?page_size=100").json()["results"]}
    assert listed["Backend"]["can_manage"] is True and listed["Finance"]["can_manage"] is False
    assert listed["Company"]["can_manage"] is False  # above the range
    hq, plant = w.branches["HQ"].pk, w.branches["Plant"].pk
    assert client.get(f"{V}branches/{hq}").json()["can_manage"] is True
    assert client.get(f"{V}branches/{plant}").json()["can_manage"] is False
    names = {r["name"]: r["can_manage"] for r in client.get(f"{V}branches").json()["results"]}
    assert names == {"HQ": True, "Plant": False}


def test_department_and_branch_flags_for_viewers_and_organization_managers(w: World) -> None:
    eng = w.departments["Engineering"].pk
    plain = as_user(w.users["bob"])  # signed in, holds no level
    assert plain.get(f"{V}departments/{eng}").json()["can_manage"] is False
    assert plain.get(f"{V}branches/{w.branches['HQ'].pk}").json()["can_manage"] is False
    give(
        w.users["carol"],
        make_role(
            "Org",
            ("organization.department.manage", "organization"),
            ("organization.branch.manage", "organization"),
        ),
    )
    wide = as_user(w.users["carol"])
    assert wide.get(f"{V}departments/{w.departments['Company'].pk}").json()["can_manage"] is True
    assert wide.get(f"{V}branches/{w.branches['Plant'].pk}").json()["can_manage"] is True


# --- user accounts (F4) ----------------------------------------------------------------------


def test_user_can_manage_is_false_for_owner_sensitive_and_administrator_accounts(
    w: World, settings: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True  # a person's account is reset by link (F3)
    owner_user = add_owner()
    give(w.users["carol"], make_role("Payroll Officer", (PAY, "organization")))
    helper = make_role(
        "Helper",
        ("accounts.user.view", "organization"),
        ("accounts.user.reset_password", "organization"),
        ("accounts.user.activate", "organization"),
        ("accounts.session.revoke", "organization"),
    )
    give(w.users["bob"], helper)
    client = as_user(w.users["bob"])

    def flag(user: User) -> bool:
        response = client.get(f"{V}users/{user.pk}")
        assert response.status_code == 200, response.content
        return bool(response.json()["can_manage"])

    assert flag(w.users["dina"]) is True
    assert flag(w.users["carol"]) is False  # holds a sensitive level
    assert flag(owner_user) is False  # holds the Owner level
    assert flag(w.users["dan"]) is False  # holds the Administrator level
    for refused in (w.users["carol"], owner_user, w.users["dan"]):
        assert client.post(f"{V}users/{refused.pk}/reset-password").status_code == 403
    assert client.post(f"{V}users/{w.users['dina'].pk}/reset-password").status_code == 200
    # The list never carries it (it would cost queries per row).
    assert "can_manage" not in client.get(f"{V}users").json()["results"][0]


def test_user_can_manage_for_an_owner_and_for_the_administrator(w: World) -> None:
    owner_user = add_owner()
    give(w.users["carol"], make_role("Payroll Officer", (PAY, "organization")))
    owner = as_user(owner_user)
    assert owner.get(f"{V}users/{w.users['carol'].pk}").json()["can_manage"] is True
    admin = as_user(w.users["dan"])
    assert admin.get(f"{V}users/{w.users['carol'].pk}").json()["can_manage"] is False
    assert admin.get(f"{V}users/{w.users['dina'].pk}").json()["can_manage"] is True
    # Another Administrator account needs accounts.admin_role.assign, which the baseline holds.
    assert admin.get(f"{V}users/{w.users['fay'].pk}").json()["can_manage"] is True
