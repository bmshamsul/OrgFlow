"""Employees without access and notes about employees (PO decision 2026-12-21 08:52).

Alice manages Carol, Carol manages Dina; Bob works in HR; Fin has no account.
"""

from typing import Any

import pytest
from django.db import connection

from orgflow.modules.accounts.models import User
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.hr import completion, config
from orgflow.modules.hr.models import EmployeeNote, HrField
from orgflow.modules.people import interface as people
from tests.authz_world import give, make_role
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
NOTES = (("hr.note.manage", "organization"),)
PROFILE = (("hr.profile.view", "organization"), ("hr.profile.update", "organization"))


def notes_url(hw: HrWorld, who: str) -> str:
    return f"{V}hr/employees/{hw.emp(who).pk}/notes"


def add(hw: HrWorld, by: str, about: str, text: str = "Good progress.") -> Any:
    return hw.client(by).post(notes_url(hw, about), {"body": text}, format="json")


# --- who may read and add -----------------------------------------------------------------------


def test_the_manager_and_the_managers_manager_can_add_and_read(hw: HrWorld) -> None:
    assert add(hw, "carol", "dina", "From the manager").status_code == 201
    assert add(hw, "alice", "dina", "From the manager's manager").status_code == 201
    import datetime as dt

    EmployeeNote.objects.filter(body="From the manager").update(
        created_at=dt.datetime(2031, 1, 1, tzinfo=dt.UTC)
    )
    EmployeeNote.objects.filter(body__startswith="From the manager's").update(
        created_at=dt.datetime(2031, 1, 2, tzinfo=dt.UTC)
    )
    for who in ("carol", "alice"):
        body = hw.client(who).get(notes_url(hw, "dina")).json()
        assert [n["body"] for n in body["results"]] == [
            "From the manager's manager",
            "From the manager",
        ]
        assert body["results"][0]["author"]["display_name"] == "Alice"
        assert body["results"][0]["created_at"]


def test_a_peer_and_somebody_below_get_not_found(hw: HrWorld) -> None:
    erin = people.create_employee(
        {
            "employee_code": "E9",
            "first_name": "Erin",
            "manager_id": hw.emp("alice").pk,
            "department_id": hw.emp("carol").department_id,
            "branch_id": hw.emp("carol").branch_id,
        }
    )
    User.objects.create(email="erin@example.invalid", employee=erin)
    assert add(hw, "carol", "dina").status_code == 201
    erin_client = _client_for(hw, "erin@example.invalid")
    for client, about in (
        (erin_client, "carol"),  # peer of Carol
        (hw.client("dina"), "carol"),  # below
        (hw.client("carol"), "alice"),  # below
    ):
        assert client.get(notes_url(hw, about)).status_code == 404
        assert client.post(notes_url(hw, about), {"body": "x"}, format="json").status_code == 404


def _client_for(hw: HrWorld, email: str) -> Any:
    from rest_framework.test import APIClient

    from orgflow.modules.accounts import sessions

    client = APIClient()
    pair = sessions.start_token_family(User.objects.get(email=email))
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {pair.access_token}")
    return client


def test_the_employee_cannot_read_or_add_notes_about_themselves(hw: HrWorld) -> None:
    add(hw, "carol", "dina", "Private view of the manager")
    assert hw.client("dina").get(notes_url(hw, "dina")).status_code == 404
    assert add(hw, "dina", "dina").status_code == 404
    # Not even with the HR permission.
    hw.grant("dina", *NOTES)
    assert hw.client("dina").get(notes_url(hw, "dina")).status_code == 404
    # No own route shows them either.
    for tail in ("hr/me/profile", "hr/me/history", "hr/me/requests", "hr/me/documents"):
        assert "Private view" not in hw.client("dina").get(V + tail).content.decode()


def test_hr_in_scope_can_and_hr_out_of_scope_gets_not_found(hw: HrWorld) -> None:
    role = make_role("notes-backend", ("hr.note.manage", "department"))
    give(hw.user("bob"), role, ("department", hw.w.departments["Backend"], True))
    assert hw.client("bob").get(notes_url(hw, "carol")).status_code == 200
    assert add(hw, "bob", "carol").status_code == 201
    assert hw.client("bob").get(notes_url(hw, "dina")).status_code == 404  # Mobile, not Backend
    assert add(hw, "bob", "dina").status_code == 404


def test_organization_scope_hr_reads_everybody_but_themselves(hw: HrWorld) -> None:
    hw.grant("bob", *NOTES)
    assert add(hw, "bob", "dina").status_code == 201
    assert add(hw, "bob", "fin").status_code == 201  # no account is fine
    assert hw.client("bob").get(notes_url(hw, "bob")).status_code == 404


def test_the_administrator_cannot(hw: HrWorld) -> None:
    add(hw, "carol", "dina")
    admin = _client_for(hw, "dan@example.invalid")
    assert admin.get(notes_url(hw, "dina")).status_code == 404
    assert admin.post(notes_url(hw, "dina"), {"body": "x"}, format="json").status_code == 404


def test_the_owner_holds_every_permission(hw: HrWorld) -> None:
    from orgflow.modules.accounts.roles import assign_owner_as_system

    add(hw, "carol", "dina", "Seen by the Owner")
    assign_owner_as_system("fay@example.invalid")
    body = _client_for(hw, "fay@example.invalid").get(notes_url(hw, "dina")).json()
    assert [n["body"] for n in body["results"]] == ["Seen by the Owner"]


def test_a_superior_who_left_loses_the_right(hw: HrWorld) -> None:
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=hw.emp("carol").pk).update(status="inactive")
    assert hw.client("carol").get(notes_url(hw, "dina")).status_code == 404


# --- validation, order, audit, append-only ------------------------------------------------------


def test_body_must_be_1_to_2000_characters(hw: HrWorld) -> None:
    for bad in ("", "   ", "x" * 2001, 5):
        response = hw.client("carol").post(notes_url(hw, "dina"), {"body": bad}, format="json")
        assert response.status_code == 400, bad
    assert add(hw, "carol", "dina", "x" * 2000).status_code == 201
    unknown = hw.client("carol").post(
        notes_url(hw, "dina"), {"body": "a", "author_name": "Mallory"}, format="json"
    )
    assert unknown.status_code == 400


def test_the_author_is_recorded_not_chosen(hw: HrWorld) -> None:
    add(hw, "carol", "dina")
    note = EmployeeNote.objects.get()
    assert note.author_id == hw.user("carol").pk and note.author_name == "Carol"


def test_the_list_is_newest_first_and_paginated(hw: HrWorld) -> None:
    import datetime as dt

    for i in range(3):
        add(hw, "carol", "dina", f"n{i}")
        EmployeeNote.objects.filter(body=f"n{i}").update(
            created_at=dt.datetime(2031, 1, 1 + i, tzinfo=dt.UTC)
        )
    body = hw.client("carol").get(notes_url(hw, "dina") + "?page_size=2").json()
    assert body["count"] == 3 and [n["body"] for n in body["results"]] == ["n2", "n1"]


def test_there_are_no_update_or_delete_routes(hw: HrWorld) -> None:
    add(hw, "carol", "dina")
    note = EmployeeNote.objects.get()
    client = hw.client("carol")
    for method in ("put", "patch", "delete"):
        assert getattr(client, method)(notes_url(hw, "dina")).status_code == 405
    assert client.delete(f"{notes_url(hw, 'dina')}/{note.pk}").status_code == 404


def test_the_audit_entry_never_holds_the_text(hw: HrWorld) -> None:
    add(hw, "carol", "dina", "SECRET-CANARY-TEXT")
    entry = AuditEntry.objects.get(action="employee_note.create")
    assert entry.actor_user_id == hw.user("carol").pk
    assert "SECRET-CANARY-TEXT" not in str(entry.__dict__)
    assert entry.context["body_length"] == len("SECRET-CANARY-TEXT")


def test_the_runtime_role_can_add_but_not_change_notes(hw: HrWorld) -> None:
    from django.conf import settings

    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT privilege_type FROM information_schema.role_table_grants "
            "WHERE table_name = 'hr_employeenote' AND grantee = %s",
            [settings.ORGFLOW_DB_APP_ROLE],
        )
        granted = {row[0] for row in cursor.fetchall()}
    assert {"SELECT", "INSERT"} <= granted
    assert not granted & {"UPDATE", "DELETE", "TRUNCATE"}


def test_rights_tell_the_page_whether_to_show_the_tab(hw: HrWorld) -> None:
    url = f"{notes_url(hw, 'dina')}/rights"
    assert hw.client("carol").get(url).json() == {"can_read": True, "can_add": True}
    # Dina may open her own page and is told no.
    assert hw.client("dina").get(url).json() == {"can_read": False, "can_add": False}
    # The Administrator may open the page (people view) and is told no.
    admin = _client_for(hw, "dan@example.invalid")
    assert admin.get(url).json() == {"can_read": False, "can_add": False}


def test_notes_follow_the_hr_profiles_feature(hw: HrWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    assert hw.client("carol").get(notes_url(hw, "dina")).status_code == 403


# --- employees without access -------------------------------------------------------------------


def test_a_request_for_somebody_who_cannot_sign_in_is_refused(hw: HrWorld) -> None:
    hw.grant("bob", *PROFILE)
    response = hw.client("bob").post(
        f"{V}hr/employees/{hw.emp('fin').pk}/requests",
        {"fields": ["marital_status"]},
        format="json",
    )
    assert response.status_code == 400
    detail = response.json()["error"]["details"][0]
    assert detail["code"] == "NO_ACCOUNT"
    assert detail["message"] == "This person cannot sign in. Fill in or upload the items yourself."
    ok = hw.client("bob").post(
        f"{V}hr/employees/{hw.emp('dina').pk}/requests",
        {"fields": ["marital_status"]},
        format="json",
    )
    assert ok.status_code == 201


def test_a_deactivated_account_counts_as_no_account(hw: HrWorld) -> None:
    from orgflow.modules.accounts.interface import deactivate_user

    hw.grant("bob", *PROFILE)
    deactivate_user(hw.user("dina").pk)
    response = hw.client("bob").post(
        f"{V}hr/employees/{hw.emp('dina').pk}/requests",
        {"fields": ["marital_status"]},
        format="json",
    )
    assert response.status_code == 400
    assert response.json()["error"]["details"][0]["code"] == "NO_ACCOUNT"


def test_every_missing_item_of_somebody_without_access_is_for_hr(hw: HrWorld) -> None:
    field = HrField.objects.get(key="marital_status")
    config.update_field(field.pk, {"required": True, "employee_can_edit": True})
    with_account = completion.completion_of(hw.emp("dina"))
    without = completion.completion_of(hw.emp("fin"))
    assert [i["who"] for i in with_account["missing"]] == ["employee"]
    assert [i["who"] for i in without["missing"]] == ["hr"]


def test_the_profile_says_whether_the_person_can_sign_in(hw: HrWorld) -> None:
    hw.grant("bob", *PROFILE)
    mine = hw.client("bob")
    assert mine.get(f"{V}hr/employees/{hw.emp('dina').pk}/profile").json()["can_sign_in"] is True
    assert mine.get(f"{V}hr/employees/{hw.emp('fin').pk}/profile").json()["can_sign_in"] is False


# --- visibility: shared (default) or only the author --------------------------------------------


def _bodies(hw: HrWorld, who: str, about: str = "dina") -> list[str]:
    return [n["body"] for n in hw.client(who).get(notes_url(hw, about)).json()["results"]]


def _private(hw: HrWorld, by: str, text: str) -> Any:
    return hw.client(by).post(
        notes_url(hw, "dina"), {"body": text, "visibility": "private"}, format="json"
    )


def test_a_note_is_shared_by_default(hw: HrWorld) -> None:
    response = add(hw, "carol", "dina", "Default")
    assert response.status_code == 201 and response.json()["visibility"] == "shared"
    assert EmployeeNote.objects.get().visibility == "shared"


def test_a_shared_note_is_seen_by_hr_the_manager_the_managers_manager_and_the_owner(
    hw: HrWorld,
) -> None:
    from orgflow.modules.accounts.roles import assign_owner_as_system

    hw.grant("bob", *NOTES)
    assign_owner_as_system("fay@example.invalid")
    assert (
        hw.client("carol")
        .post(notes_url(hw, "dina"), {"body": "Shared", "visibility": "shared"}, format="json")
        .status_code
        == 201
    )
    owner = _client_for(hw, "fay@example.invalid")
    assert _bodies(hw, "bob") == ["Shared"]
    assert _bodies(hw, "carol") == ["Shared"]
    assert _bodies(hw, "alice") == ["Shared"]
    assert [n["body"] for n in owner.get(notes_url(hw, "dina")).json()["results"]] == ["Shared"]


def test_a_private_note_is_seen_only_by_its_author(hw: HrWorld) -> None:
    from orgflow.modules.accounts.roles import assign_owner_as_system

    hw.grant("bob", *NOTES)
    assign_owner_as_system("fay@example.invalid")
    created = _private(hw, "carol", "Only me")
    assert created.status_code == 201 and created.json()["visibility"] == "private"
    add(hw, "carol", "dina", "Shared too")
    assert sorted(_bodies(hw, "carol")) == ["Only me", "Shared too"]
    for who in ("bob", "alice"):
        assert _bodies(hw, who) == ["Shared too"], who
    owner = _client_for(hw, "fay@example.invalid").get(notes_url(hw, "dina")).json()
    assert [n["body"] for n in owner["results"]] == ["Shared too"] and owner["count"] == 1
    # The employee still sees nothing, and another superior's own private note is theirs alone.
    assert hw.client("dina").get(notes_url(hw, "dina")).status_code == 404
    assert _private(hw, "alice", "Alice only").status_code == 201
    assert "Alice only" not in _bodies(hw, "carol")


def test_an_invalid_visibility_is_refused(hw: HrWorld) -> None:
    for bad in ("public", "", None, 3, ["private"]):
        response = hw.client("carol").post(
            notes_url(hw, "dina"), {"body": "x", "visibility": bad}, format="json"
        )
        assert response.status_code == 400, bad
    assert EmployeeNote.objects.count() == 0


def test_the_audit_entry_records_the_visibility_but_not_the_text(hw: HrWorld) -> None:
    _private(hw, "carol", "SECRET-PRIVATE-TEXT")
    entry = AuditEntry.objects.get(action="employee_note.create")
    assert "private" in str(entry.changes)
    assert "SECRET-PRIVATE-TEXT" not in str(entry.__dict__)
