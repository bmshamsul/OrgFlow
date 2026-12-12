"""Findings of the independent Phase 1 security review (P1-L) on privilege escalation:
Z-01 acting on privileged accounts, Z-03 widening a role one holds, Z-04 linking one's own account,
Z-06 a malformed employee reference."""

from collections.abc import Iterator

import pytest
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.authorization import sync_permissions
from orgflow.modules.accounts.models import User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules.interface import (
    InMemoryModuleStateProvider,
    ModuleRegistry,
    current,
    override,
)
from orgflow.modules.organization import interface as org
from tests.authz_world import World, build_world, give, make_role
from tests.dummy_modules.manifests import AUTHZ_MANIFESTS

pytestmark = pytest.mark.django_db
V = "/api/v1/"
HELPDESK = (
    ("accounts.user.view", "organization"),
    ("accounts.user.reset_password", "organization"),
    ("accounts.user.activate", "organization"),
    ("accounts.session.revoke", "organization"),
)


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


def denied_audit(action: str) -> list[AuditEntry]:
    return [
        e
        for e in AuditEntry.objects.filter(action=action, severity="security")
        if e.context.get("outcome") == "denied"
    ]


def test_helpdesk_cannot_take_over_or_lock_out_an_administrator(w: World) -> None:
    give(w.users["alice"], make_role("Helpdesk", *HELPDESK))
    client = as_user(w.users["alice"])
    admin = w.users["dan"].pk
    before = User.objects.get(pk=admin).password
    for path in ("reset-password", "deactivate", "revoke-sessions"):
        response = client.post(f"{V}users/{admin}/{path}")
        assert response.status_code == 403, path
        assert response.json()["error"]["code"] == "PERMISSION_DENIED"
    after = User.objects.get(pk=admin)
    assert after.password == before and after.is_active
    assert len(denied_audit("user.reset_password")) == 1
    # An ordinary account is still manageable by the helpdesk.
    assert client.post(f"{V}users/{w.users['bob'].pk}/reset-password").status_code == 200


def test_an_administrator_may_still_manage_another_administrator(w: World) -> None:
    client = as_user(w.users["dan"])
    assert client.post(f"{V}users/{w.users['fay'].pk}/reset-password").status_code == 200
    assert client.post(f"{V}users/{w.users['fay'].pk}/revoke-sessions").status_code == 200


@pytest.fixture
def business() -> Iterator[None]:
    registry = ModuleRegistry([*current().registry, *AUTHZ_MANIFESTS])
    with override(
        registry=registry,
        state=InMemoryModuleStateProvider(registry, enabled_modules=("dummy_pay",)),
    ):
        sync_permissions(registry)
        yield


def test_helpdesk_cannot_act_on_a_holder_of_sensitive_permissions(w: World, business: None) -> None:
    give(w.users["carol"], make_role("Payroll Officer", ("dummy_pay.run.view", "organization")))
    give(w.users["alice"], make_role("Helpdesk", *HELPDESK))
    response = as_user(w.users["alice"]).post(f"{V}users/{w.users['carol'].pk}/reset-password")
    assert response.status_code == 403
    # An administrator holds grant_sensitive and may.
    admin = as_user(w.users["dan"])
    assert admin.post(f"{V}users/{w.users['carol'].pk}/reset-password").status_code == 200


def test_a_holder_of_a_role_cannot_widen_it_but_may_narrow_it(w: World) -> None:
    auditor = make_role("Auditor", ("people.employee.view", "organization"))
    give(w.users["dan"], auditor)
    client = as_user(w.users["dan"])
    widen = {
        "grants": [
            {"permission": "people.employee.view", "scope": "organization"},
            {"permission": "people.employee.update", "scope": "organization"},
        ]
    }
    response = client.patch(f"{V}roles/{auditor.pk}", widen, format="json")
    assert response.status_code == 403
    assert len(denied_audit("role.update")) == 1
    assert client.patch(f"{V}roles/{auditor.pk}", {"grants": []}, format="json").status_code == 200
    # Someone who does not hold the role may widen it.
    other = as_user(w.users["fay"])
    assert other.patch(f"{V}roles/{auditor.pk}", widen, format="json").status_code == 200


def test_nobody_can_link_their_own_account_to_an_employee(w: World) -> None:
    give(
        w.users["alice"],
        make_role(
            "Account manager",
            ("accounts.user.view", "organization"),
            ("accounts.user.link_employee", "organization"),
            ("people.employee.view", "organization"),
        ),
    )
    client = as_user(w.users["alice"])
    own = client.post(
        f"{V}users/{w.users['alice'].pk}/link-employee",
        {"employee_id": str(w.employees["fin"].pk)},
        format="json",
    )
    assert own.status_code == 403
    assert User.objects.get(pk=w.users["alice"].pk).employee_id == w.employees["alice"].pk
    assert len(denied_audit("user.link_employee")) == 1
    # Linking somebody else's account is unchanged.
    other = client.post(
        f"{V}users/{w.users['dan'].pk}/link-employee",
        {"employee_id": str(w.employees["fin"].pk)},
        format="json",
    )
    assert other.status_code == 200


def test_a_malformed_employee_reference_is_a_400_for_a_narrow_creator(w: World) -> None:
    give(
        w.users["alice"],
        make_role(
            "Local account creator",
            ("accounts.user.create", "department"),
            ("accounts.user.view", "department"),
            ("people.employee.view", "department"),
        ),
    )
    response = as_user(w.users["alice"]).post(
        V + "users", {"email": "x@example.invalid", "employee_id": "not-a-uuid"}, format="json"
    )
    assert response.status_code == 400, response.content


def test_failed_logins_do_not_pile_up_state_in_a_shared_exception() -> None:
    """A-01: a module-level exception instance keeps every failure's traceback (and the plaintext
    passwords in those frames) alive for the life of the process."""
    from orgflow.modules.accounts import services

    first = services.invalid_credentials()
    second = services.invalid_credentials()
    assert first is not second
    for exc in (first, second):
        assert exc.__traceback__ is None


def test_a_mail_failure_does_not_change_the_reset_answer(
    w: World, settings: object, django_capture_on_commit_callbacks: object
) -> None:
    """A-02: the reset request answers 202 whether or not the account exists and whether or not the
    mail server works."""
    from unittest import mock

    from orgflow.modules.accounts import services

    settings.ORGFLOW_EMAIL_CONFIGURED = True  # type: ignore[attr-defined]
    client = APIClient()
    with (
        mock.patch.object(services, "send_mail", side_effect=OSError("smtp down")),
        django_capture_on_commit_callbacks(execute=True),  # type: ignore[operator]
    ):
        existing = client.post(
            V + "auth/password/reset-request", {"email": "alice@example.invalid"}, format="json"
        )
        unknown = client.post(
            V + "auth/password/reset-request", {"email": "nobody@example.invalid"}, format="json"
        )
    assert existing.status_code == unknown.status_code == 202
