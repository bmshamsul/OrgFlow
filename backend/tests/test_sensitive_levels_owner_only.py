"""Access step 1 (PO decision 2026-12-22): a level that holds a sensitive right (payroll, private
HR, finance) is given only by an Owner. The Administrator cannot create or widen such a level,
cannot give it, and cannot reset the password of, sign out or deactivate its holders. Taking
such rights away stays open to whoever may manage levels (narrowing is safe)."""

from collections.abc import Iterator
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import administrator_role, sync_permissions
from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE
from orgflow.modules.accounts.models import RolePermission, User, UserRole
from orgflow.modules.audit.models import AuditEntry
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


def level_body(name: str = "Payroll Officer") -> dict[str, object]:
    return {"name": name, "grants": [{"permission": PAY, "scope": "organization"}]}


def test_the_administrator_no_longer_holds_grant_sensitive(w: World) -> None:
    assert "accounts.role.grant_sensitive" not in ADMINISTRATOR_BASELINE
    assert not RolePermission.objects.filter(
        role=administrator_role(), permission__code="accounts.role.grant_sensitive"
    ).exists()
    assert len(ADMINISTRATOR_BASELINE) == 30


def test_a_stale_grant_is_removed_from_the_administrator_when_permissions_sync(w: World) -> None:
    from orgflow.modules.accounts.models import Permission

    RolePermission.objects.create(
        role=administrator_role(),
        permission=Permission.objects.get(code="accounts.role.grant_sensitive"),
        scope="organization",
    )
    sync_permissions()
    assert not RolePermission.objects.filter(
        role=administrator_role(), permission__code="accounts.role.grant_sensitive"
    ).exists()


def test_the_administrator_cannot_create_or_widen_a_level_with_a_sensitive_right(
    w: World,
) -> None:
    admin = as_user(w.users["dan"])
    refused = admin.post(f"{V}roles", level_body(), format="json")
    assert refused.status_code == 403
    assert refused.json()["error"]["code"] == "OWNER_REQUIRED"
    assert (
        "Only an Owner can give rights to payroll, private HR or finance data."
        == (refused.json()["error"]["message"])
    )
    plain = make_role("Plain", ("people.employee.view", "organization"))
    widen = admin.patch(
        f"{V}roles/{plain.pk}",
        {
            "grants": [
                {"permission": "people.employee.view", "scope": "organization"},
                {"permission": PAY, "scope": "organization"},
            ]
        },
        format="json",
    )
    assert widen.status_code == 403 and widen.json()["error"]["code"] == "OWNER_REQUIRED"
    owner = as_user(add_owner())
    made = owner.post(f"{V}roles", level_body(), format="json")
    assert made.status_code == 201, made.content
    assert AuditEntry.objects.filter(action="role.create", severity="security").exists()


def test_the_administrator_cannot_give_a_sensitive_level_but_can_take_it_away(
    w: World,
) -> None:
    owner = as_user(add_owner())
    level = owner.post(f"{V}roles", level_body(), format="json").json()["id"]
    admin = as_user(w.users["dan"])
    refused = admin.post(
        f"{V}role-assignments",
        {"user_id": str(w.users["carol"].pk), "role_id": level},
        format="json",
    )
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "OWNER_REQUIRED"
    given = owner.post(
        f"{V}role-assignments",
        {"user_id": str(w.users["carol"].pk), "role_id": level},
        format="json",
    )
    assert given.status_code == 201, given.content
    # Narrowing: removing the right from the level, and removing the level from the person.
    narrowed = admin.patch(f"{V}roles/{level}", {"grants": []}, format="json")
    assert narrowed.status_code == 200, narrowed.content
    owner.patch(f"{V}roles/{level}", level_body("Payroll Officer"), format="json")
    removed = admin.delete(f"{V}role-assignments/{given.json()['id']}")
    assert removed.status_code == 204, removed.content


def test_nobody_but_an_owner_acts_on_an_account_that_holds_a_sensitive_level(
    w: World, settings: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True  # a person's account is reset by link (F3)
    owner_user = add_owner()
    level = make_role("Payroll Officer", (PAY, "organization"))
    give(w.users["carol"], level)
    admin, owner = as_user(w.users["dan"]), as_user(owner_user)
    carol = w.users["carol"].pk
    for action in ("reset-password", "revoke-sessions", "deactivate"):
        response = admin.post(f"{V}users/{carol}/{action}")
        assert response.status_code == 403, (action, response.status_code)
    assert User.objects.get(pk=carol).is_active
    assert owner.post(f"{V}users/{carol}/reset-password").status_code == 200
    # An ordinary account stays open to the Administrator.
    ordinary = admin.post(f"{V}users/{w.users['dina'].pk}/reset-password")
    assert ordinary.status_code == 200 and ordinary.json()["delivery"] == "link"


def test_a_level_without_sensitive_rights_is_still_managed_by_the_administrator(
    w: World,
) -> None:
    admin = as_user(w.users["dan"])
    made = admin.post(
        f"{V}roles",
        {"name": "Viewer", "grants": [{"permission": "people.employee.view", "scope": "reports"}]},
        format="json",
    )
    assert made.status_code == 201, made.content
    given = admin.post(
        f"{V}role-assignments",
        {"user_id": str(w.users["dina"].pk), "role_id": made.json()["id"]},
        format="json",
    )
    assert given.status_code == 201
    assert UserRole.objects.filter(user=w.users["dina"], role_id=made.json()["id"]).exists()
