"""Exits and offboarding (delivery B, PO decision 2026-12-25 00:34): starting an exit, the seeded
offboarding checklist and its evidence tasks, employment ending on the last working day, the
sign-in account deactivated the day after, the private reason and interview notes, scope, and
the settlement status HR reads through a provider."""

import datetime as dt
from typing import Any

import pytest

from orgflow.modules.accounts.authorization import forget
from orgflow.modules.hr import exits, onboarding
from orgflow.modules.hr.models import (
    EmployeeEquipment,
    EmployeeExit,
    EmploymentEvent,
    OnboardingTemplate,
)
from orgflow.modules.people.models import Employee
from tests.authz_world import give, make_role
from tests.hr_world import HrWorld, V
from tests.leave_world import MONDAY

pytestmark = pytest.mark.django_db
EXIT = (("hr.exit.manage", "organization"), ("hr.onboarding.view", "organization"))
PRIVATE = (("hr.private.view", "organization"), ("hr.private.update", "organization"))
START = {
    "exit_type": "resignation",
    "notice_given_on": "2031-02-01",
    "last_working_day": "2031-03-31",
    "reason": "Moving abroad",
    "rehire_eligible": True,
    "interview_notes": "Good experience",
}


PLAIN = {k: v for k, v in START.items() if k not in ("reason", "interview_notes")}


def url(hw: HrWorld, who: str, tail: str = "") -> str:
    return f"{V}hr/employees/{hw.emp(who).pk}/exit{tail}"


def tasks(hw: HrWorld, who: str) -> dict[str, Any]:
    checklist = onboarding.checklists_of(hw.emp(who).pk).filter(purpose="offboarding").first()
    assert checklist is not None
    return {t.title: t for t in checklist.tasks.all()}


def test_no_exit_is_not_an_error(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT)
    response = hw.client("bob").get(url(hw, "dina"))
    assert response.status_code == 200
    assert response.json() == {"id": None, "status": "none", "can_see_private": False}
    assert hw.client("dan").get(url(hw, "dina")).status_code == 403


def test_the_seed_has_exit_types_and_an_offboarding_template(hw: HrWorld) -> None:
    keys = [t["key"] for t in exits.types_for_payroll()]
    assert keys == [
        "resignation",
        "termination",
        "retirement",
        "end_of_contract",
        "death",
        "other",
    ]
    template = OnboardingTemplate.objects.get(purpose="offboarding")
    assert [t.kind for t in template.tasks.all()] == [
        "equipment",
        "account",
        "manual",
        "manual",
        "manual",
        "settlement",
    ]
    assert template.is_default is False


def test_starting_an_exit_makes_the_checklist_and_employment_ends_on_the_last_day(
    hw: HrWorld,
) -> None:
    hw.grant("bob", *EXIT, *PRIVATE)
    response = hw.client("bob").post(url(hw, "dina"), {**START}, format="json")
    assert response.status_code == 201, response.content
    data = response.json()
    assert data["status"] == "planned" and data["exit_type"]["key"] == "resignation"
    assert data["reason"] == "Moving abroad"  # bob may see private details
    dina = Employee.objects.get(pk=hw.emp("dina").pk)
    assert dina.status == "active" and dina.left_on is None  # the last day has not come
    found = tasks(hw, "dina")
    assert list(found) == [
        "Return equipment",
        "Deactivate sign-in account",
        "Collect ID card",
        "Handover of work",
        "Exit interview",
        "Final settlement approved",
    ]
    assert found["Return equipment"].done_at is not None  # nothing was issued
    assert found["Deactivate sign-in account"].done_at is None  # the account is still active
    assert found["Final settlement approved"].done_at is None


def test_employment_ends_through_the_people_service_with_a_history_event(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch, django_capture_on_commit_callbacks: Any
) -> None:
    hw.grant("bob", *EXIT)
    hw.client("bob").post(
        url(hw, "dina"), {**PLAIN, "last_working_day": "2031-03-10"}, format="json"
    )
    monkeypatch.setattr(exits, "today", lambda: dt.date(2031, 3, 10))
    with django_capture_on_commit_callbacks(execute=True):
        assert exits.run_due() == {"ended": 1, "accounts_deactivated": 0}
    dina = Employee.objects.get(pk=hw.emp("dina").pk)
    assert dina.status == "inactive" and dina.left_on == dt.date(2031, 3, 10)
    assert EmployeeExit.objects.get(employee=dina).status == "ended"
    assert EmploymentEvent.objects.filter(employee=dina, kind="status_change").exists()
    # the job is idempotent
    assert exits.run_due() == {"ended": 0, "accounts_deactivated": 0}


def test_the_account_is_deactivated_the_day_after_when_asked(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    hw.grant("bob", *EXIT)
    hw.client("bob").post(
        url(hw, "dina"),
        {**PLAIN, "last_working_day": "2031-03-10", "deactivate_account": True},
        format="json",
    )
    monkeypatch.setattr(exits, "today", lambda: dt.date(2031, 3, 10))
    exits.run_due()
    assert hw.user("dina").is_active  # not on the last day itself
    monkeypatch.setattr(exits, "today", lambda: dt.date(2031, 3, 11))
    assert exits.run_due()["accounts_deactivated"] == 1
    assert not hw.user("dina").is_active
    assert tasks(hw, "dina")["Deactivate sign-in account"].done_at is not None


def test_the_account_stays_when_not_ticked(hw: HrWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    hw.grant("bob", *EXIT)
    hw.client("bob").post(
        url(hw, "dina"),
        {**PLAIN, "last_working_day": "2031-03-10", "deactivate_account": False},
        format="json",
    )
    monkeypatch.setattr(exits, "today", lambda: dt.date(2031, 3, 20))
    assert exits.run_due() == {"ended": 1, "accounts_deactivated": 0}
    assert hw.user("dina").is_active


def test_a_past_last_day_ends_employment_at_once(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT)
    response = hw.client("bob").post(
        url(hw, "dina"), {**PLAIN, "last_working_day": "2031-02-20"}, format="json"
    )
    assert response.status_code == 201
    assert response.json()["status"] == "ended"
    assert Employee.objects.get(pk=hw.emp("dina").pk).left_on == dt.date(2031, 2, 20)


def test_returning_equipment_finishes_the_task(hw: HrWorld) -> None:
    hw.grant(
        "bob", *EXIT, ("hr.equipment.manage", "organization"), ("hr.equipment.view", "organization")
    )
    laptop = EmployeeEquipment.objects.create(
        employee=hw.emp("dina"),
        kind="laptop",
        make_model="Dell",
        serial_or_tag="DL-1",
        issued_on=dt.date(2030, 1, 1),
        condition="good",
    )
    hw.client("bob").post(url(hw, "dina"), {**PLAIN}, format="json")
    assert tasks(hw, "dina")["Return equipment"].done_at is None
    response = hw.client("bob").patch(
        f"{V}hr/employees/{hw.emp('dina').pk}/equipment/{laptop.pk}",
        {"returned_on": "2031-03-02"},
        format="json",
    )
    assert response.status_code == 200, response.content
    assert tasks(hw, "dina")["Return equipment"].done_at is not None


def test_equipment_marked_not_needed_counts(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT, ("hr.onboarding.manage", "organization"))
    EmployeeEquipment.objects.create(
        employee=hw.emp("dina"),
        kind="phone",
        make_model="Phone",
        serial_or_tag="PH-1",
        issued_on=dt.date(2030, 1, 1),
        condition="good",
    )
    hw.client("bob").post(url(hw, "dina"), {**PLAIN}, format="json")
    task = tasks(hw, "dina")["Return equipment"]
    assert task.done_at is None
    response = hw.client("bob").patch(
        f"{V}hr/onboarding/tasks/{task.pk}",
        {"not_needed": True, "reason": "Written off"},
        format="json",
    )
    assert response.status_code == 200, response.content
    task.refresh_from_db()
    assert task.done_at is not None and task.waived_at is not None


def test_the_reason_and_notes_are_private(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT)
    response = hw.client("bob").post(url(hw, "dina"), {**START}, format="json")
    # bob lacks the private right: he cannot record them either
    assert response.status_code == 403
    response = hw.client("bob").post(url(hw, "dina"), dict(PLAIN), format="json")
    assert response.status_code == 201
    assert "reason" not in response.json() and response.json()["can_see_private"] is False
    hw.grant("alice", *EXIT, *PRIVATE)
    patched = hw.client("alice").patch(url(hw, "dina"), {"reason": "Family"}, format="json")
    assert patched.status_code == 200 and patched.json()["reason"] == "Family"
    seen_by_bob = hw.client("bob").get(url(hw, "dina")).json()
    assert "reason" not in seen_by_bob and "interview_notes" not in seen_by_bob
    refused = hw.client("bob").patch(url(hw, "dina"), {"interview_notes": "x"}, format="json")
    assert refused.status_code == 403


def test_the_administrator_and_out_of_scope_people_get_nothing(hw: HrWorld) -> None:
    assert hw.client("dan").post(url(hw, "dina"), {**START}, format="json").status_code == 403
    # a scoped holder reaches only the HR department
    forget(hw.w.users["bob"])
    give(
        hw.w.users["bob"],
        make_role("hr-only", ("hr.exit.manage", "department")),
        ("department", hw.w.departments["HR"], False),
    )
    response = hw.client("bob").post(url(hw, "dina"), {**START}, format="json")
    assert response.status_code == 404


def test_somebody_with_reports_needs_a_replacement_manager(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT)
    data = dict(PLAIN)
    refused = hw.client("bob").post(url(hw, "carol"), data, format="json")
    assert refused.status_code == 400
    assert refused.json()["error"]["details"][0]["field"] == "replacement_manager_id"
    ok = hw.client("bob").post(
        url(hw, "carol"), {**data, "replacement_manager_id": str(hw.emp("alice").pk)}, format="json"
    )
    assert ok.status_code == 201


def test_only_one_exit_and_cancelling_stops_the_checklist(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT)
    data = dict(PLAIN)
    assert hw.client("bob").post(url(hw, "dina"), data, format="json").status_code == 201
    assert hw.client("bob").post(url(hw, "dina"), data, format="json").status_code == 409
    cancelled = hw.client("bob").post(url(hw, "dina", "/cancel"))
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"
    checklist = onboarding.checklists_of(hw.emp("dina").pk).get(purpose="offboarding")
    assert checklist.status == "cancelled"
    # a new exit may start again
    assert hw.client("bob").post(url(hw, "dina"), data, format="json").status_code == 201


def test_the_settlement_task_follows_payroll_through_the_provider(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    hw.grant("bob", *EXIT)
    data = dict(PLAIN)
    hw.client("bob").post(url(hw, "dina"), data, format="json")
    state = {"value": "submitted"}
    monkeypatch.setitem(
        exits._settlement_status, "payroll", ("payroll", lambda _id: state["value"])
    )
    monkeypatch.setattr(exits, "settlement_status", lambda _id: state["value"])
    assert onboarding.sync_automatic_tasks(hw.emp("dina").pk) == 0
    assert tasks(hw, "dina")["Final settlement approved"].done_at is None
    state["value"] = "approved"
    onboarding.sync_automatic_tasks(hw.emp("dina").pk)
    assert tasks(hw, "dina")["Final settlement approved"].done_at is not None


def test_an_exit_type_can_be_added_and_switched_off(hw: HrWorld) -> None:
    hw.grant("bob", *EXIT, ("hr.field.manage", "organization"))
    made = hw.client("bob").post(f"{V}hr/exit-types", {"name": "Abandonment"}, format="json")
    assert made.status_code == 201 and made.json()["key"] == "abandonment"
    off = hw.client("bob").patch(
        f"{V}hr/exit-types/{made.json()['id']}", {"is_active": False}, format="json"
    )
    assert off.status_code == 200
    data = dict(PLAIN)
    refused = hw.client("bob").post(
        url(hw, "dina"), {**data, "exit_type": "abandonment"}, format="json"
    )
    assert refused.status_code == 400
    assert MONDAY  # the clock is fixed
