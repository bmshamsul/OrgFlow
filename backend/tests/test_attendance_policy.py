"""The attendance rules: classification of a day, explanations, pay counts and the policy API.

The default shift is 09:00 to 18:00 with the company rules: grace 10, late band to 30, very late
after 60, early leave more than 30 minutes before the end; an explanation may be sent until the end
of the next month. Monday 2031-03-03 is the day under test, so its deadline is 2031-04-30.
"""

import datetime as dt
from typing import Any

import pytest

from orgflow.common.errors import ValidationFailed
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.attendance import (
    config,
    daystatus,
    explanations,
    outcomes,
    payroll_source,
)
from orgflow.modules.attendance.jobs import explanations_housekeeping, refresh_outcomes
from orgflow.modules.attendance.models import (
    AttendanceDayOutcome,
    AttendanceExplanation,
    AttendanceSettings,
    ExplanationPrompt,
    Shift,
)
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.notifications.models import Notification
from orgflow.modules.people.interface import employee as find_employee
from tests.attendance_world import AttWorld, V
from tests.test_attendance_days import approved_leave, rec

pytestmark = pytest.mark.django_db
OWN = [
    ("attendance.record.checkin", "own"),
    ("attendance.correction.request", "own"),
]
SETTINGS = ("attendance.settings.manage", "organization")
DEADLINE = dt.date(2031, 4, 30)


def day_of(aw: AttWorld, name: str, day: dt.date) -> daystatus.Day:
    person = find_employee(aw.emp(name))
    assert person is not None
    return daystatus.compute([person], day, day)[(person.pk, day)]


def worked(
    aw: AttWorld, start: str, end: str | None, *, name: str = "dina", on: int = 0
) -> daystatus.Day:
    """A person worked from ``start`` to ``end`` on a weekday; looked at on that evening."""
    day = aw.day(on)
    aw.at(day, "19:00")
    rec(aw, name, day, start, end)
    return day_of(aw, name, day)


# --- classification at every edge -------------------------------------------------------


@pytest.mark.parametrize(
    ("start", "end", "classification", "late", "outcome"),
    [
        ("09:00", "18:00", "on_time", False, "normal"),
        ("09:10", "18:00", "on_time", False, "normal"),  # the grace edge is still on time
        ("09:11", "18:00", "late", True, "late"),
        ("10:00", "18:00", "late", True, "late"),  # the very-late edge is still late
        ("10:01", "18:00", "very_late", True, "pending"),  # waits for an explanation
        ("09:00", "17:30", "on_time", False, "normal"),  # exactly 30 minutes early is fine
        ("09:00", "17:29", "early_leave", False, "pending"),
        ("10:30", "17:00", "both", True, "pending"),
    ],
)
def test_classification_at_every_boundary(
    aw: AttWorld, start: str, end: str, classification: str, late: bool, outcome: str
) -> None:
    day = worked(aw, start, end)
    assert day.classification == classification
    assert day.late is late
    assert day.outcome == outcome


def test_minutes_are_reported(aw: AttWorld) -> None:
    day = worked(aw, "10:30", "17:00")
    assert (day.late_minutes, day.early_minutes) == (90, 60)
    assert day.explain_by == DEADLINE
    assert set(day.needs) == {"very_late", "early_leave"}


def test_open_today_has_no_early_leave(aw: AttWorld) -> None:
    aw.at(aw.day(), "12:00")
    rec(aw, "dina", aw.day(), "09:05", None)
    day = day_of(aw, "dina", aw.day())
    assert day.classification == "on_time" and day.outcome == "normal"


def test_weekly_off_holiday_leave_and_absent(aw: AttWorld) -> None:
    from orgflow.modules.leave import services as leave

    aw.at(aw.day(7), "12:00")
    saturday = aw.day(5)
    assert day_of(aw, "dina", saturday).classification == "weekly_off"
    rec(aw, "carol", saturday, "11:30", "12:30")  # work on a day off is not graded
    worked_off = day_of(aw, "carol", saturday)
    assert worked_off.off_day_work and worked_off.classification == "" and worked_off.outcome == ""
    leave.create_holiday({"date": str(aw.day(1)), "name": "Founders day"})
    assert day_of(aw, "dina", aw.day(1)).classification == "holiday"
    approved_leave(aw, "dina", 2)
    assert day_of(aw, "dina", aw.day(2)).classification == "on_leave"
    missing = day_of(aw, "dina", aw.day(3))
    assert missing.classification == "absent_unapproved" and missing.outcome == "absent"
    assert missing.status == "absent"


def test_a_person_without_a_shift_is_not_graded(aw: AttWorld) -> None:
    config.update_settings({"default_shift_id": None})
    day = worked(aw, "12:00", "13:00")
    assert day.classification == "on_time" and day.outcome == "normal"


def test_a_shift_can_override_the_company_rules(aw: AttWorld) -> None:
    config.set_shift_policy(
        aw.shift.pk, {"grace_minutes": 0, "late_limit_minutes": 10, "very_late_minutes": 20}
    )
    assert worked(aw, "09:00", "18:00").classification == "on_time"
    assert worked(aw, "09:01", "18:00", name="carol").classification == "late"
    assert worked(aw, "09:21", "18:00", name="alice").classification == "very_late"
    config.set_shift_policy(aw.shift.pk, None)
    assert worked(aw, "09:21", "18:00", name="bob").classification == "late"


# --- explanation rules and outcomes -----------------------------------------------------


def explain(
    aw: AttWorld, name: str, day: dt.date, kind: str, reason: str = "Bus broke down"
) -> Any:
    return aw.client(name).post(
        f"{V}attendance/me/explanations",
        {"work_date": str(day), "kind": kind, "reason": reason},
        format="json",
    )


def request_of(explanation_id: str) -> ApprovalRequest:
    found = AttendanceExplanation.objects.get(pk=explanation_id)
    assert found.approval_request_id is not None
    return ApprovalRequest.objects.get(pk=found.approval_request_id)


def very_late_day(aw: AttWorld) -> dt.date:
    aw.grant("dina", *OWN)
    return worked(aw, "10:30", "18:00").date


def test_without_an_explanation_the_day_is_half_a_day_after_the_deadline(aw: AttWorld) -> None:
    day = very_late_day(aw)
    assert day_of(aw, "dina", day).outcome == "pending"
    aw.at(DEADLINE, "12:00")
    assert day_of(aw, "dina", day).outcome == "pending"  # the last day still counts
    aw.at(DEADLINE + dt.timedelta(days=1), "00:30")
    assert day_of(aw, "dina", day).outcome == "half_day"


def test_an_accepted_explanation_makes_it_a_late_day(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late")
    assert created.status_code == 201, created.content
    assert created.json()["status"] == "pending" and created.json()["deadline"] == str(DEADLINE)
    request = request_of(created.json()["id"])
    assert [s.approver.email for s in request.steps.all() if s.approver] == [
        "carol@example.invalid"
    ]
    assert request.title.startswith("Explanation of late arrival from")
    assert day_of(aw, "dina", day).outcome == "pending"
    engine.decide(request.pk, aw.user("carol"), "approved", "Fine")
    stored = AttendanceExplanation.objects.get()
    assert stored.status == "accepted" and stored.decided_by_id == aw.user("carol").pk
    after = day_of(aw, "dina", day)
    assert after.classification == "very_late" and after.outcome == "late"
    aw.at(DEADLINE + dt.timedelta(days=5), "12:00")
    assert day_of(aw, "dina", day).outcome == "late"  # the deadline does not undo it
    assert AuditEntry.objects.filter(action="attendance_explanation.accepted").count() == 1


def test_a_rejected_explanation_costs_half_a_day_at_once(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late")
    engine.decide(request_of(created.json()["id"]).pk, aw.user("carol"), "rejected", "Not true")
    assert AttendanceExplanation.objects.get().status == "rejected"
    assert day_of(aw, "dina", day).outcome == "half_day"
    assert AttendanceExplanation.objects.get().note == "Not true"


def test_one_explanation_per_day_and_kind(aw: AttWorld) -> None:
    day = very_late_day(aw)
    assert explain(aw, "dina", day, "very_late").status_code == 201
    again = explain(aw, "dina", day, "very_late")
    assert again.status_code == 409
    nothing = explain(aw, "dina", day, "early_leave")
    assert nothing.status_code == 400
    assert nothing.json()["error"]["details"][0]["code"] == "NOT_NEEDED"
    assert AttendanceExplanation.objects.count() == 1


def test_an_explanation_needs_a_reason_and_a_known_kind_and_day(aw: AttWorld) -> None:
    day = very_late_day(aw)
    for bad in (
        {"work_date": str(day), "kind": "very_late", "reason": " "},
        {"work_date": str(day), "kind": "very_late"},
        {"work_date": str(day), "kind": "sleepy", "reason": "x"},
        {"work_date": "nope", "kind": "very_late", "reason": "x"},
        {"work_date": str(day), "kind": "very_late", "reason": "x", "colour": 1},
        {"work_date": str(aw.day(1)), "kind": "very_late", "reason": "x"},  # nothing happened
    ):
        response = aw.client("dina").post(f"{V}attendance/me/explanations", bad, format="json")
        assert response.status_code == 400, bad
    assert AttendanceExplanation.objects.count() == 0


def test_it_cannot_be_sent_after_the_deadline(aw: AttWorld) -> None:
    day = very_late_day(aw)
    aw.at(DEADLINE + dt.timedelta(days=1), "10:00")
    late = explain(aw, "dina", day, "very_late")
    assert late.status_code == 400
    assert late.json()["error"]["details"][0]["code"] == "DEADLINE_PASSED"


def test_nobody_explains_for_someone_else(aw: AttWorld) -> None:
    day = very_late_day(aw)
    aw.grant("carol", *OWN)
    mine = explain(aw, "carol", day, "very_late")  # carol has no such day of her own
    assert mine.status_code == 400
    assert AttendanceExplanation.objects.count() == 0


def test_both_need_explaining_and_each_counts_alone(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    day = worked(aw, "10:30", "17:00").date
    late = explain(aw, "dina", day, "very_late").json()["id"]
    early = explain(aw, "dina", day, "early_leave").json()["id"]
    # Neither is decided before the deadline: both expire and the day is lost.
    aw.at(DEADLINE + dt.timedelta(days=1), "10:00")
    assert day_of(aw, "dina", day).outcome == "absent"
    aw.at(day, "19:30")
    engine.decide(request_of(early).pk, aw.user("carol"), "approved", "")
    after_one = day_of(aw, "dina", day)
    assert after_one.outcome == "pending"  # the other one still waits
    aw.at(DEADLINE + dt.timedelta(days=1), "10:00")
    assert day_of(aw, "dina", day).outcome == "half_day"
    aw.at(day, "19:45")
    engine.decide(request_of(late).pk, aw.user("carol"), "approved", "")
    assert day_of(aw, "dina", day).outcome == "late"
    aw.at(DEADLINE + dt.timedelta(days=1), "10:00")
    assert day_of(aw, "dina", day).outcome == "late"


def test_early_leave_accepted_is_a_normal_day_and_rejected_is_half_a_day(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    day = worked(aw, "09:00", "16:00").date
    created = explain(aw, "dina", day, "early_leave").json()["id"]
    engine.decide(request_of(created).pk, aw.user("carol"), "approved", "")
    assert day_of(aw, "dina", day).outcome == "normal"
    other = worked(aw, "09:00", "16:00", on=1).date
    created = explain(aw, "dina", other, "early_leave").json()["id"]
    engine.decide(request_of(created).pk, aw.user("carol"), "rejected", "No")
    assert day_of(aw, "dina", other).outcome == "half_day"


def test_when_an_explanation_is_not_required_the_day_is_only_late(aw: AttWorld) -> None:
    config.update_settings({"explain_very_late": False, "explain_early_leave": False})
    day = worked(aw, "11:00", "15:00")
    assert day.classification == "both" and day.outcome == "late" and day.needs == []
    config.set_shift_policy(aw.shift.pk, {"explain_early_leave": True})
    again = worked(aw, "11:00", "15:00", name="carol")
    assert again.outcome == "pending" and again.needs == ["early_leave"]


def test_the_deadline_can_be_a_number_of_days(aw: AttWorld) -> None:
    config.update_settings({"explanation_deadline_mode": "days", "explanation_deadline_days": 5})
    day = worked(aw, "10:30", "18:00")
    assert day.explain_by == aw.day() + dt.timedelta(days=5)
    aw.at(aw.day(6), "10:00")
    assert day_of(aw, "dina", aw.day()).outcome == "half_day"


def test_the_default_deadline_is_the_end_of_next_month(aw: AttWorld) -> None:
    from orgflow.modules.attendance import policy

    rules = policy.Policy()
    assert rules.deadline(dt.date(2031, 3, 3)) == dt.date(2031, 4, 30)
    assert rules.deadline(dt.date(2031, 12, 31)) == dt.date(2032, 1, 31)
    assert rules.deadline(dt.date(2031, 1, 31)) == dt.date(2031, 2, 28)
    days = policy.Policy(explanation_deadline_mode="days", explanation_deadline_days=10)
    assert days.deadline(dt.date(2031, 3, 3)) == dt.date(2031, 3, 13)


def test_withdrawing_lets_the_person_send_it_again(aw: AttWorld) -> None:
    day = very_late_day(aw)
    first = explain(aw, "dina", day, "very_late").json()["id"]
    engine.cancel_request(request_of(first).pk, aw.user("dina"))
    assert AttendanceExplanation.objects.count() == 0
    assert explain(aw, "dina", day, "very_late").status_code == 201


def test_a_manager_without_an_account_passes_it_up_the_line(aw: AttWorld) -> None:
    from orgflow.modules.accounts.models import User

    day = very_late_day(aw)
    User.objects.filter(pk=aw.user("carol").pk).update(is_active=False)
    created = explain(aw, "dina", day, "very_late")
    assert created.status_code == 201, created.content
    request = request_of(created.json()["id"])
    approvers = [s.approver.email for s in request.steps.all() if s.approver]
    assert approvers == ["alice@example.invalid"]  # the chain of command is the engine's


# --- jobs and notifications -------------------------------------------------------------


def test_the_job_expires_overdue_explanations(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late").json()["id"]
    assert explanations.expire_overdue() == 0
    aw.at(DEADLINE + dt.timedelta(days=1), "06:00")
    assert explanations_housekeeping() >= 1
    stored = AttendanceExplanation.objects.get(pk=created)
    assert stored.status == "expired"
    assert request_of(created).status == "cancelled"
    assert day_of(aw, "dina", day).outcome == "half_day"
    assert Notification.objects.filter(
        recipient_id=aw.user("dina").pk, kind="attendance.explanation_expired"
    ).exists()
    assert explanations.expire_overdue() == 0  # once


def test_the_employee_is_asked_once_to_explain(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    day = worked(aw, "10:30", "18:00").date
    assert explanations.send_prompts() == 1
    asked = Notification.objects.get(kind="attendance.explanation_needed")
    assert asked.recipient_id == aw.user("dina").pk
    assert asked.title == "Please explain your late arrival on 03 Mar 2031"
    assert explanations.send_prompts() == 0
    assert ExplanationPrompt.objects.count() == 1
    aw.at(day, "19:30")
    created = explain(aw, "dina", day, "very_late")
    assert created.status_code == 201
    assert day_of(aw, "dina", day).needs == []


def test_an_early_leave_prompt_names_it(aw: AttWorld) -> None:
    worked(aw, "09:00", "16:00")
    explanations.send_prompts()
    assert (
        Notification.objects.get(kind="attendance.explanation_needed").title
        == "Please explain your early leave on 03 Mar 2031"
    )


def test_a_decision_tells_only_the_requester(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late").json()["id"]
    before = set(Notification.objects.values_list("pk", flat=True))
    engine.decide(request_of(created).pk, aw.user("carol"), "approved", "ok")
    fresh = Notification.objects.exclude(pk__in=before)
    assert {n.recipient_id for n in fresh} == {aw.user("dina").pk}


# --- pay counts -------------------------------------------------------------------------


def test_outcomes_are_kept_and_follow_the_explanations(aw: AttWorld) -> None:
    day = very_late_day(aw)
    assert refresh_outcomes() >= 1
    row = AttendanceDayOutcome.objects.get(employee_id=aw.emp("dina"), work_date=day)
    assert (row.classification, row.outcome) == ("very_late", "pending")
    created = explain(aw, "dina", day, "very_late").json()["id"]
    engine.decide(request_of(created).pk, aw.user("carol"), "approved", "")
    row.refresh_from_db()
    assert row.outcome == "late"


def test_today_is_not_counted_absent_before_it_is_over(aw: AttWorld) -> None:
    aw.at(aw.day(0), "12:00")  # the shift started three hours ago and nobody checked in
    outcomes.refresh([find_employee(aw.emp("dina"))], aw.day(0), aw.day(0))
    assert AttendanceDayOutcome.objects.count() == 0
    aw.at(aw.day(1), "08:00")
    outcomes.refresh([find_employee(aw.emp("dina"))], aw.day(0), aw.day(0))
    row = AttendanceDayOutcome.objects.get()
    assert (row.classification, row.outcome) == ("absent_unapproved", "absent")


def test_counts_for_payroll(aw: AttWorld) -> None:
    aw.at(aw.day(10), "12:00")  # the next Wednesday; the first week is over
    rec(aw, "dina", aw.day(0), "09:30", "18:00")  # late
    rec(aw, "dina", aw.day(1), "10:30", "18:00")  # very late, accepted below
    rec(aw, "dina", aw.day(2), "09:00", "16:00")  # early leave, not explained
    rec(aw, "dina", aw.day(3), "11:00", "15:00")  # both, not explained
    # Friday: no record, no leave -> absent. Everyone else is absent too, which we ignore.
    aw.at(aw.day(1), "20:00")
    aw.grant("dina", *OWN)
    created = explain(aw, "dina", aw.day(1), "very_late").json()["id"]
    engine.decide(request_of(created).pk, aw.user("carol"), "approved", "")
    aw.at(DEADLINE + dt.timedelta(days=1), "10:00")
    start, end = aw.day(0), aw.day(4)
    found = payroll_source.month_values([aw.emp("dina")], start, end)
    values = found[aw.emp("dina")]
    assert values["late_count"] == 2  # late, and very late with an accepted explanation
    assert values["half_days"] == 1
    assert values["policy_absent_days"] == 1
    assert values["absent_unapproved_days"] == 1
    assert values["present_days"] == 4  # the provider keeps its other numbers
    assert "absent_days" in values


def test_payroll_takes_the_counts_as_inputs_and_ignores_the_policy_absent_days(
    aw: AttWorld,
) -> None:
    from orgflow.modules.payroll.inputs import FIELDS

    # Delivery 2: the counts are payroll inputs (the pay rules are off until payroll turns them on).
    assert {"late_count", "half_days", "absent_unapproved_days"} <= set(FIELDS)
    assert "policy_absent_days" not in FIELDS


# --- who sees what ----------------------------------------------------------------------


def test_the_team_list_follows_the_scope_and_status(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late").json()["id"]
    aw.grant("carol", ("attendance.record.view", "reports"))
    listed = aw.client("carol").get(f"{V}attendance/explanations?status=pending").json()
    assert [row["id"] for row in listed["results"]] == [created]
    assert listed["results"][0]["employee"]["full_name"]
    aw.grant("bob", ("attendance.record.view", "own"))
    assert aw.client("bob").get(f"{V}attendance/explanations").json()["count"] == 0
    assert aw.client("alice").get(f"{V}attendance/explanations").status_code == 403
    assert aw.client("carol").get(f"{V}attendance/explanations?status=nope").status_code == 400


def test_my_list_is_only_my_own(aw: AttWorld) -> None:
    day = very_late_day(aw)
    explain(aw, "dina", day, "very_late")
    mine = aw.client("dina").get(f"{V}attendance/me/explanations").json()
    assert mine["count"] == 1
    assert aw.client("carol").get(f"{V}attendance/me/explanations").json()["count"] == 0


def test_the_history_shows_the_rules_and_the_explanation(aw: AttWorld) -> None:
    day = very_late_day(aw)
    created = explain(aw, "dina", day, "very_late").json()["id"]
    history = aw.client("dina").get(f"{V}attendance/me/history?month=2031-03").json()
    body = next(d for d in history["days"] if d["date"] == str(day))
    assert body["classification"] == "very_late" and body["outcome"] == "pending"
    assert body["late_minutes"] == 90 and body["explain_by"] == str(DEADLINE)
    assert body["needs_explanation"] == []
    assert [e["id"] for e in body["explanations"]] == [created]
    assert body["explanations"][0]["status"] == "pending"


def test_the_board_shows_the_classification(aw: AttWorld) -> None:
    aw.grant("alice", ("attendance.record.view", "organization"))
    rec(aw, "dina", aw.day(), "10:30", "18:00")
    aw.at(aw.day(), "19:00")
    rows = aw.client("alice").get(f"{V}attendance/board?date={aw.day()}").json()["results"]
    dina = next(r for r in rows if r["employee"]["id"] == str(aw.emp("dina")))
    assert dina["classification"] == "very_late" and dina["outcome"] == "pending"


def test_the_feature_gates_explanations(aw: AttWorld) -> None:
    from orgflow.modules.audit.interface import SYSTEM_ACTOR
    from orgflow.modules.modules import services as module_services

    day = very_late_day(aw)
    module_services.set_feature("attendance.explanations", False, actor=SYSTEM_ACTOR)
    blocked = explain(aw, "dina", day, "very_late")
    assert blocked.status_code == 403
    assert aw.client("dina").get(f"{V}attendance/me/explanations").status_code == 403


# --- the policy API and its validation ------------------------------------------------------------


def test_the_policy_over_http(aw: AttWorld) -> None:
    aw.grant("bob", SETTINGS)
    client = aw.client("bob")
    found = client.get(f"{V}attendance/policy").json()
    assert found["company"]["grace_minutes"] == 10
    assert (
        found["shifts"][0]["overrides"] == {}
        and found["shifts"][0]["rules"]["very_late_minutes"] == 60
    )
    changed = client.put(
        f"{V}attendance/policy",
        {"grace_minutes": 5, "late_limit_minutes": 20, "very_late_minutes": 45},
        format="json",
    )
    assert changed.status_code == 200, changed.content
    assert changed.json()["company"]["very_late_minutes"] == 45
    shift = client.put(
        f"{V}attendance/shifts/{aw.shift.pk}/policy",
        {"grace_minutes": 0, "early_leave_minutes": 60},
        format="json",
    )
    assert shift.status_code == 200, shift.content
    assert shift.json()["overrides"] == {"grace_minutes": 0, "early_leave_minutes": 60}
    assert shift.json()["rules"]["very_late_minutes"] == 45  # the rest follows the company
    assert (
        client.get(f"{V}attendance/shifts/{aw.shift.pk}/policy").json()["rules"]["grace_minutes"]
        == 0
    )
    cleared = client.put(f"{V}attendance/shifts/{aw.shift.pk}/policy", {}, format="json")
    assert cleared.json()["overrides"] == {}
    assert Shift.objects.get().policy is None
    assert AuditEntry.objects.filter(action="attendance_shift.policy").count() == 2


@pytest.mark.parametrize(
    "bad",
    [
        {"grace_minutes": 40},  # above the late band (30)
        {"late_limit_minutes": 5},  # below the grace (10)
        {"very_late_minutes": 241},
        {"very_late_minutes": 20},  # below the late band
        {"grace_minutes": -1},
        {"early_leave_minutes": 241},
        {"explanation_deadline_mode": "never"},
        {"explanation_deadline_days": 0},
        {"explain_very_late": "yes"},
        {"colour": 1},
    ],
)
def test_the_rules_are_validated(aw: AttWorld, bad: dict[str, Any]) -> None:
    aw.grant("bob", SETTINGS)
    client = aw.client("bob")
    assert client.put(f"{V}attendance/policy", bad, format="json").status_code == 400, bad
    assert (
        client.put(f"{V}attendance/shifts/{aw.shift.pk}/policy", bad, format="json").status_code
        == 400
    ), bad
    row = AttendanceSettings.objects.get()
    assert (row.grace_minutes, row.late_limit_minutes, row.very_late_minutes) == (10, 30, 60)


def test_a_company_change_cannot_break_a_shift_override(aw: AttWorld) -> None:
    config.set_shift_policy(aw.shift.pk, {"very_late_minutes": 40})
    with pytest.raises(ValidationFailed):
        config.update_settings({"grace_minutes": 30, "late_limit_minutes": 50})


def test_the_old_name_of_the_grace_still_works(aw: AttWorld) -> None:
    aw.grant("bob", SETTINGS)
    client = aw.client("bob")
    changed = client.patch(f"{V}attendance/settings", {"late_after_minutes": 20}, format="json")
    assert changed.status_code == 200
    assert changed.json()["grace_minutes"] == 20 and changed.json()["late_after_minutes"] == 20
    assert changed.json()["late_limit_minutes"] == 30


def test_policy_routes_need_the_settings_permission(aw: AttWorld) -> None:
    aw.grant("carol", ("attendance.shift.manage", "organization"))
    client = aw.client("carol")
    assert client.get(f"{V}attendance/policy").status_code == 403
    assert client.put(f"{V}attendance/policy", {}, format="json").status_code == 403
    assert (
        client.put(f"{V}attendance/shifts/{aw.shift.pk}/policy", {}, format="json").status_code
        == 403
    )


# --- the migration ----------------------------------------------------------------------


@pytest.mark.django_db(transaction=True)
def test_the_migration_maps_late_after_to_the_grace() -> None:
    from django.db import connection
    from django.db.migrations.executor import MigrationExecutor

    before = [("attendance", "0003_checkoutreminder")]
    latest = [("attendance", "0004_attendance_policy")]
    executor = MigrationExecutor(connection)
    executor.migrate(before)
    old = MigrationExecutor(connection).loader.project_state(before).apps
    Settings = old.get_model("attendance", "AttendanceSettings")
    Settings.objects.all().delete()
    Settings.objects.create(late_after_minutes=90, early_leave_minutes=20)
    try:
        MigrationExecutor(connection).migrate(latest)
        new = MigrationExecutor(connection).loader.project_state(latest).apps
        row = new.get_model("attendance", "AttendanceSettings").objects.get()
        assert row.grace_minutes == 90  # the old "late after" is the grace
        assert row.late_limit_minutes == 90 and row.very_late_minutes == 90  # kept in order
        assert row.early_leave_minutes == 20  # an existing value is kept
        assert row.explanation_deadline_mode == "next_month_end" and row.explain_very_late
    finally:
        MigrationExecutor(connection).migrate(latest)
        outcomes_state = MigrationExecutor(connection).loader.project_state(latest).apps
        outcomes_state.get_model("attendance", "AttendanceSettings").objects.all().delete()
