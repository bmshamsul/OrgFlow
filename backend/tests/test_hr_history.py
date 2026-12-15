"""Employment history: events from people changes, notes, the backfill and the gates."""

import datetime as dt
from collections.abc import Callable
from contextlib import AbstractContextManager
from typing import Any

import pytest
from django.core.management import call_command

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.hr import history
from orgflow.modules.hr.models import EmploymentEvent
from orgflow.modules.modules import services as module_services
from orgflow.modules.organization import interface as org
from orgflow.modules.people import interface as people
from tests.hr_world import HrWorld, V

pytestmark = pytest.mark.django_db
Capture = Callable[..., AbstractContextManager[list[Any]]]
VIEW = ("hr.history.view", "organization")
MANAGE = ("hr.history.manage", "organization")


def kinds(employee: Any) -> list[str]:
    rows = EmploymentEvent.objects.filter(employee=employee).order_by("created_at", "id")
    return [e.kind for e in rows]


def test_a_new_employee_gets_a_joined_entry(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    hr = hw.w.departments["HR"].pk
    hq = hw.w.branches["HQ"].pk
    manager = hw.emp("bob")
    with django_capture_on_commit_callbacks(execute=True):
        created = people.create_employee(
            {
                "first_name": "Nila",
                "department_id": hr,
                "branch_id": hq,
                "manager_id": manager.pk,
                "job_title": "Analyst",
                "joined_on": "2031-02-01",
            }
        )
    event = EmploymentEvent.objects.get(employee=created)
    assert event.kind == "joined" and event.effective_date == dt.date(2031, 2, 1)
    assert event.details == {
        "job_title": "Analyst",
        "department": "HR",
        "branch": "HQ",
        "manager": "Bob",
    }


def test_transfers_manager_and_job_title_changes_are_recorded(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    dina = hw.emp("dina")
    with django_capture_on_commit_callbacks(execute=True):
        people.transfer_employee(
            dina.pk,
            department_id=hw.w.departments["Finance"].pk,
            branch_id=hw.w.branches["Plant"].pk,
        )
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(dina.pk, {"manager_id": hw.emp("alice").pk, "job_title": "Lead"})
    assert sorted(kinds(dina)) == ["job_title_change", "manager_change", "transfer"]
    transfer = EmploymentEvent.objects.get(employee=dina, kind="transfer")
    assert (
        transfer.details["from_department"] == "Mobile" and transfer.details["to_branch"] == "Plant"
    )
    assert transfer.effective_date == dt.date(2031, 3, 3)
    manager = EmploymentEvent.objects.get(employee=dina, kind="manager_change")
    assert manager.details["from"] == "Carol" and manager.details["to"] == "Alice"


def test_an_unrelated_change_records_nothing(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(hw.emp("dina").pk, {"work_email": "d@example.com"})
    assert kinds(hw.emp("dina")) == []


def test_leaving_and_returning_and_the_reports_that_move(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    carol = hw.emp("carol")
    with django_capture_on_commit_callbacks(execute=True):
        people.deactivate_employee(
            carol.pk, left_on=dt.date(2031, 3, 1), replacement_manager_id=hw.emp("alice").pk
        )
    left = EmploymentEvent.objects.get(employee=carol)
    assert left.kind == "status_change" and left.effective_date == dt.date(2031, 3, 1)
    assert left.details == {"from": "active", "to": "inactive"}
    moved = EmploymentEvent.objects.get(employee=hw.emp("dina"))
    assert moved.kind == "manager_change" and moved.details["reason"] == "manager_deactivated"
    with django_capture_on_commit_callbacks(execute=True):
        people.reactivate_employee(carol.pk)
    assert kinds(carol) == ["status_change", "status_change"]


def test_nothing_is_recorded_while_hr_or_the_feature_is_off(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    module_services.set_feature("hr.history", False, actor=SYSTEM_ACTOR)
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(hw.emp("dina").pk, {"job_title": "A"})
    module_services.set_feature("hr.history", True, actor=SYSTEM_ACTOR)
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(hw.emp("dina").pk, {"job_title": "B"})
    assert not EmploymentEvent.objects.exists()


def test_a_failing_handler_never_undoes_the_change(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture, monkeypatch: pytest.MonkeyPatch
) -> None:
    def boom(payload: Any) -> None:
        raise RuntimeError("history down")

    monkeypatch.setattr(history, "events_for", boom)
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(hw.emp("dina").pk, {"job_title": "Boss"})
    changed = people.employee(hw.emp("dina").pk)
    assert changed is not None and changed.job_title == "Boss"
    assert not EmploymentEvent.objects.exists()


def test_the_history_is_read_through_scope(
    hw: HrWorld, django_capture_on_commit_callbacks: Capture
) -> None:
    with django_capture_on_commit_callbacks(execute=True):
        people.update_employee(hw.emp("dina").pk, {"job_title": "Lead"})
    url = f"{V}hr/employees/{hw.emp('dina').pk}/history"
    assert hw.client("bob").get(url).status_code == 403
    hw.grant("alice", ("hr.history.view", "reports"))
    page = hw.client("alice").get(url).json()
    assert page["count"] == 1 and page["results"][0]["kind"] == "job_title_change"
    assert hw.client("alice").get(f"{V}hr/employees/{hw.emp('fin').pk}/history").status_code == 404


def test_hr_adds_notes_and_confirmations(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, MANAGE)
    url = f"{V}hr/employees/{hw.emp('dina').pk}/history"
    note = hw.client("bob").post(url, {"kind": "note", "text": "Completed training"}, format="json")
    assert note.status_code == 201 and note.json()["created_by"]["display_name"] == "Bob"
    confirmation = hw.client("bob").post(
        url, {"kind": "confirmation", "effective_date": "2031-02-01"}, format="json"
    )
    assert confirmation.status_code == 201
    listing = hw.client("bob").get(url).json()
    assert [r["kind"] for r in listing["results"]] == ["note", "confirmation"]  # newest first
    for bad in (
        {"kind": "transfer", "text": "x"},
        {"kind": "note"},
        {"kind": "note", "text": "x", "effective_date": "nope"},
        {"kind": "note", "text": "x", "extra": 1},
    ):
        assert hw.client("bob").post(url, bad, format="json").status_code == 400


def test_an_employee_reads_their_own_history_only(hw: HrWorld) -> None:
    EmploymentEvent.objects.create(
        employee=hw.emp("dina"),
        kind="note",
        effective_date=dt.date(2031, 1, 1),
        details={"text": "x"},
    )
    EmploymentEvent.objects.create(
        employee=hw.emp("carol"),
        kind="note",
        effective_date=dt.date(2031, 1, 1),
        details={"text": "y"},
    )
    mine = hw.client("dina").get(f"{V}hr/me/history").json()
    assert mine["count"] == 1 and mine["results"][0]["details"] == {"text": "x"}


def test_the_backfill_gives_every_employee_one_joined_entry(hw: HrWorld) -> None:
    assert not EmploymentEvent.objects.exists()
    created = history.backfill_joined()
    assert created == people.employees(include_inactive=True).count()
    assert history.backfill_joined() == 0  # idempotent
    call_command("hr_backfill_history")
    assert all(kinds(e) == ["joined"] for e in people.employees())


def test_history_needs_hr_to_be_enabled(hw: HrWorld) -> None:
    hw.grant("bob", VIEW, MANAGE)
    module_services.set_module("hr", False, actor=SYSTEM_ACTOR)
    url = f"{V}hr/employees/{hw.emp('dina').pk}/history"
    response = hw.client("bob").get(url)
    assert response.status_code == 403 and response.json()["error"]["code"] == "MODULE_DISABLED"
    assert org.get_organization() is not None
