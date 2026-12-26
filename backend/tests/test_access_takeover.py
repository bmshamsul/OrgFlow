"""Permission audit 2026-12-26, F3: the Administrator (or anybody who is not an Owner) never sees a
usable password for an account that belongs to a person or holds a business level. The person is
sent a link by email; with no email set up only an Owner can do it."""

from typing import Any

import pytest
from django.core import mail
from rest_framework.test import APIClient

from orgflow.modules.accounts import sessions
from orgflow.modules.accounts.models import PasswordResetToken, User
from orgflow.modules.accounts.services import confirm_password_reset
from orgflow.modules.people.models import Employee
from tests.authz_world import World, add_owner, build_world, give, make_role

pytestmark = pytest.mark.django_db
V = "/api/v1/"


def client(user: User) -> APIClient:
    c = APIClient()
    pair = sessions.start_token_family(User.objects.select_related("employee").get(pk=user.pk))
    c.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return c


@pytest.fixture
def w() -> World:
    world = build_world()
    give(world.users["carol"], make_role("Management", ("people.employee.view", "organization")))
    return world


def post(user: User, path: str, data: Any = None) -> Any:
    return client(user).post(f"{V}{path}", data or {}, format="json")


def test_an_administrator_reset_of_a_persons_account_sends_a_link_and_shows_no_password(
    w: World, settings: Any, django_capture_on_commit_callbacks: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True
    with django_capture_on_commit_callbacks(execute=True):
        r = post(w.users["dan"], f"users/{w.users['carol'].pk}/reset-password")
    assert r.status_code == 200, r.content
    assert r.json()["temporary_password"] is None and r.json()["delivery"] == "link"
    assert [m.to for m in mail.outbox] == [["carol@example.invalid"]]
    token = mail.outbox[0].body.split("#token=")[1].split()[0]
    assert PasswordResetToken.objects.filter(user=w.users["carol"], used_at__isnull=True).exists()
    # Only the person who got the mail can finish: they choose their own password.
    user = confirm_password_reset(token, "a long passphrase of my own choosing")
    assert user.pk == w.users["carol"].pk and not user.must_change_password


def test_without_email_only_an_owner_resets_the_account_of_a_person(
    w: World, settings: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = False
    before = User.objects.get(pk=w.users["carol"].pk).password
    r = post(w.users["dan"], f"users/{w.users['carol'].pk}/reset-password")
    assert r.status_code == 403 and r.json()["error"]["code"] == "OWNER_REQUIRED"
    assert User.objects.get(pk=w.users["carol"].pk).password == before
    owner = add_owner()
    ok = post(owner, f"users/{w.users['carol'].pk}/reset-password")
    assert ok.status_code == 200 and ok.json()["temporary_password"]
    assert ok.json()["delivery"] == "password"


def test_an_account_with_no_person_and_no_business_level_still_gets_a_one_time_password(
    w: World, settings: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = False
    r = post(w.users["dan"], "users", {"email": "service@example.invalid"})
    assert r.status_code == 201 and r.json()["temporary_password"]
    reset = post(w.users["dan"], f"users/{r.json()['user']['id']}/reset-password")
    assert reset.status_code == 200 and reset.json()["temporary_password"]


def test_an_account_made_for_an_employee_gets_a_link_to_the_address_on_their_record(
    w: World, settings: Any, django_capture_on_commit_callbacks: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = True
    Employee.objects.filter(pk=w.employees["fin"].pk).update(work_email="fin@example.invalid")
    body = {"employee_id": str(w.employees["fin"].pk)}
    # An address the administrator controls is not accepted.
    elsewhere = post(w.users["dan"], "users", {**body, "email": "dan.mailbox@example.invalid"})
    assert elsewhere.status_code == 400
    assert elsewhere.json()["error"]["details"][0]["code"] == "EMAIL_MISMATCH"
    assert not User.objects.filter(email="dan.mailbox@example.invalid").exists()
    with django_capture_on_commit_callbacks(execute=True):
        ok = post(w.users["dan"], "users", {**body, "email": "Fin@example.invalid"})
    assert ok.status_code == 201, ok.content
    assert ok.json()["temporary_password"] is None and ok.json()["delivery"] == "link"
    assert [m.to for m in mail.outbox] == [["fin@example.invalid"]]


def test_without_email_only_an_owner_makes_the_account_of_an_employee(
    w: World, settings: Any
) -> None:
    settings.ORGFLOW_EMAIL_CONFIGURED = False
    body = {"employee_id": str(w.employees["fin"].pk), "email": "fin@example.invalid"}
    denied = post(w.users["dan"], "users", body)
    assert denied.status_code == 403 and denied.json()["error"]["code"] == "OWNER_REQUIRED"
    assert not User.objects.filter(email="fin@example.invalid").exists()
    made = post(add_owner(), "users", body)
    assert made.status_code == 201 and made.json()["temporary_password"]


def test_only_an_owner_links_an_existing_account_to_an_employee(w: World) -> None:
    spare = User.objects.get(
        pk=post(w.users["dan"], "users", {"email": "spare@example.invalid"}).json()["user"]["id"]
    )
    path = f"users/{spare.pk}/link-employee"
    denied = post(w.users["dan"], path, {"employee_id": str(w.employees["fin"].pk)})
    assert denied.status_code == 403
    assert User.objects.get(pk=spare.pk).employee_id is None
    ok = post(add_owner(), path, {"employee_id": str(w.employees["fin"].pk)})
    assert ok.status_code == 200
    # Unlinking stays open to the administrator.
    assert post(w.users["dan"], path, {"employee_id": None}).status_code == 200
