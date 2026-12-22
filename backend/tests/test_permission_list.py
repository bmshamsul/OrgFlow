"""The permissions list carries everything the access-level editor needs (access step 2), and a
level with a reach per permission round-trips through the roles API."""

from collections.abc import Iterator
from typing import Any

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import owner_role, sync_permissions
from orgflow.modules.accounts.baseline import ORGANIZATION_ONLY
from orgflow.modules.accounts.models import Permission, User, UserRole
from orgflow.modules.accounts.passwords import hash_password
from orgflow.modules.modules.interface import InMemoryModuleStateProvider, current, override
from orgflow.modules.organization import interface as org

pytestmark = pytest.mark.django_db
V = "/api/v1/"


@pytest.fixture
def owner_client() -> Iterator[APIClient]:
    registry = current().registry
    enabled = tuple(m.key for m in registry if m.available)
    with override(
        registry=registry, state=InMemoryModuleStateProvider(registry, enabled_modules=enabled)
    ):
        sync_permissions(registry)
        org.create_organization({"name": "Example"})
        user = User.objects.create(
            email="owner@example.invalid", password=hash_password("x" * 20), display_name="Owner"
        )
        UserRole.objects.create(user=user, role=owner_role())
        client = APIClient()
        client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {sessions.start_token_family(user).access_token}"
        )
        yield client


def all_permissions(client: APIClient) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for number in (1, 2):
        rows += client.get(f"{V}permissions?page_size=100&page={number}").json()["results"]
    return rows


def test_every_registered_permission_is_listed_with_label_description_and_scopes(
    owner_client: APIClient,
) -> None:
    rows = all_permissions(owner_client)
    registered = Permission.objects.filter(is_registered=True).count()
    assert len(rows) == registered >= 130
    for row in rows:
        assert row["label"] and row["label"] != row["code"], row["code"]
        assert len(row["description"]) >= 20, row["code"]
        assert row["module_label"] and row["group"] == row["module_label"]
        assert isinstance(row["order"], int)
        if row["code"] in ORGANIZATION_ONLY:
            assert row["allowed_scopes"] == ["organization"], row["code"]
        else:
            assert row["allowed_scopes"] == [
                "own",
                "reports",
                "department",
                "branch",
                "organization",
            ]
    assert len({row["order"] for row in rows}) == len(rows)
    sensitive = {row["code"] for row in rows if row["sensitive"]}
    assert "payroll.salary.view" in sensitive and "leave.application.view" not in sensitive


def test_a_level_with_a_reach_per_permission_round_trips(owner_client: APIClient) -> None:
    grants = [
        {"permission": "leave.application.view", "scope": "department"},
        {"permission": "payroll.payslip.view", "scope": "own"},
        {"permission": "people.employee.view", "scope": "branch"},
        {"permission": "audit.log.view", "scope": "organization"},
    ]
    created = owner_client.post(
        f"{V}roles", {"name": "Mixed reach", "grants": grants}, format="json"
    )
    assert created.status_code == 201, created.content
    fetched = owner_client.get(f"{V}roles/{created.json()['id']}").json()
    assert sorted((g["permission"], g["scope"]) for g in fetched["grants"]) == sorted(
        (g["permission"], g["scope"]) for g in grants
    )


def test_an_organization_only_right_refuses_a_narrower_reach(owner_client: APIClient) -> None:
    response = owner_client.post(
        f"{V}roles",
        {"name": "Bad", "grants": [{"permission": "audit.log.view", "scope": "branch"}]},
        format="json",
    )
    assert response.status_code == 400
