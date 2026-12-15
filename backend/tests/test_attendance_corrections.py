"""Corrections go through the approval engine; originals are never edited (BR-41)."""

import datetime as dt
from typing import Any

import pytest

from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.handlers import handler_for
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.attendance.models import AttendanceCorrection, AttendanceRecord
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from tests.attendance_world import AttWorld, V, utc
from tests.test_attendance_days import rec

pytestmark = pytest.mark.django_db
OWN = [("attendance.record.checkin", "own"), ("attendance.correction.request", "own")]


def error_codes(response: Any) -> list[str]:
    return [d["code"] for d in response.json()["error"]["details"]]


def payload(aw: AttWorld, **extra: Any) -> dict[str, Any]:
    return {
        "work_date": str(aw.day()),
        "check_in_at": utc(aw.day(), "09:00"),
        "check_out_at": utc(aw.day(), "18:00"),
        "reason": "Phone was off",
        **extra,
    }


def request_of(correction_id: str) -> ApprovalRequest:
    found = AttendanceCorrection.objects.get(pk=correction_id)
    assert found.approval_request_id is not None
    return ApprovalRequest.objects.get(pk=found.approval_request_id)


def day_of(aw: AttWorld, name: str, day: dt.date) -> dict[str, Any]:
    body = aw.client(name).get(f"{V}attendance/me/history?month=2031-03").json()
    return next(d for d in body["days"] if d["date"] == str(day))


def forgot_to_check_out(aw: AttWorld) -> None:
    aw.at(aw.day(1), "10:00")
    rec(aw, "dina", aw.day(), "10:30", None, late=True)


def test_an_approved_correction_adds_a_record_and_keeps_the_original(aw: AttWorld) -> None:
    aw.grant("dina", *OWN, ("attendance.record.view", "own"))
    forgot_to_check_out(aw)
    original = AttendanceRecord.objects.get()
    created = aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json")
    assert created.status_code == 201, created.content
    correction = created.json()
    assert correction["status"] == "pending" and correction["can_cancel"]
    assert correction["approval_request_id"] is not None
    assert AuditEntry.objects.filter(action="attendance_correction.create").count() == 1
    before = day_of(aw, "dina", aw.day())
    # Open for more than 16 hours: incomplete, and late is still shown on the day.
    assert before["status"] == "incomplete" and before["adjusted"] is False

    request = request_of(correction["id"])
    assert [s.approver.email for s in request.steps.all() if s.approver] == [
        "carol@example.invalid"
    ]
    engine.decide(request.pk, aw.user("carol"), "approved", "Fine")

    stored = AttendanceCorrection.objects.get(pk=correction["id"])
    assert stored.status == "approved"
    assert AttendanceRecord.objects.count() == 2
    again = AttendanceRecord.objects.get(pk=original.pk)
    assert again.check_in_at == original.check_in_at and again.late is True  # untouched
    assert again.check_out_at is None and again.auto_closed_at is not None  # only closed
    added = AttendanceRecord.objects.get(source="correction")
    assert added.correction_id == stored.pk and added.late is False
    assert str(added.work_date) == str(aw.day())
    after = day_of(aw, "dina", aw.day())
    assert after["status"] == "present" and after["adjusted"] is True
    assert after["worked_minutes"] == 480 and after["late"] is False
    assert after["check_in_at"].startswith(f"{aw.day()}T09:00:00")
    flags = {r["id"]: r["superseded"] for r in after["records"]}
    assert flags == {str(original.pk): True, str(added.pk): False}
    assert AuditEntry.objects.filter(action="attendance_correction.approve").count() == 1
    assert Notification.objects.filter(
        recipient_id=aw.user("dina").pk, title="Request approved"
    ).exists()


def test_a_rejected_correction_changes_nothing(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    created = (
        aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    )
    engine.decide(request_of(created["id"]).pk, aw.user("carol"), "rejected", "Not credible")
    assert AttendanceCorrection.objects.get(pk=created["id"]).status == "rejected"
    assert AttendanceRecord.objects.count() == 1
    assert AttendanceRecord.objects.get().auto_closed_at is None  # still as recorded
    again = aw.client("dina").post(
        f"{V}attendance/me/corrections", payload(aw, reason="Second try"), format="json"
    )
    assert again.status_code == 201  # a rejected request does not block a new one


def test_the_latest_approved_correction_of_a_day_wins(aw: AttWorld) -> None:
    aw.grant("dina", *OWN, ("attendance.record.view", "own"))
    forgot_to_check_out(aw)
    client = aw.client("dina")
    first = client.post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    engine.decide(request_of(first["id"]).pk, aw.user("carol"), "approved")
    aw.at(aw.day(1), "11:00")
    second = client.post(
        f"{V}attendance/me/corrections",
        payload(aw, check_out_at=utc(aw.day(), "17:00"), reason="Left earlier"),
        format="json",
    ).json()
    engine.decide(request_of(second["id"]).pk, aw.user("carol"), "approved")
    day = day_of(aw, "dina", aw.day())
    assert day["worked_minutes"] == 420  # 09:00 to 17:00 less the 60 minute break
    assert sum(1 for r in day["records"] if r["superseded"]) == 2


def test_the_employee_withdraws_a_pending_correction(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    client = aw.client("dina")
    created = client.post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    withdrawn = client.post(f"{V}attendance/me/corrections/{created['id']}/cancel")
    assert withdrawn.status_code == 200 and withdrawn.json()["status"] == "cancelled"
    assert request_of(created["id"]).status == "cancelled"
    again = client.post(f"{V}attendance/me/corrections/{created['id']}/cancel")
    assert again.status_code == 409
    assert AttendanceRecord.objects.count() == 1


def test_one_pending_correction_per_day(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    client = aw.client("dina")
    assert (
        client.post(f"{V}attendance/me/corrections", payload(aw), format="json").status_code == 201
    )
    second = client.post(f"{V}attendance/me/corrections", payload(aw), format="json")
    assert second.status_code == 409


def test_the_request_is_validated(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    aw.at(aw.day(1), "10:00")
    client = aw.client("dina")
    path = f"{V}attendance/me/corrections"

    def attempt(**changes: Any) -> Any:
        data = {**payload(aw), **changes}
        data = {k: v for k, v in data.items() if v is not None}
        return client.post(path, data, format="json")

    assert error_codes(attempt(work_date=str(aw.day(3)))) == ["IN_FUTURE"]
    assert error_codes(attempt(work_date=str(aw.day(-90)))) == ["TOO_OLD"]
    assert attempt(check_out_at=utc(aw.day(), "08:00")).status_code == 400
    assert attempt(check_out_at=utc(aw.day(1), "12:00")).status_code == 400  # over 24 hours
    assert attempt(check_out_at=None).status_code == 400
    assert attempt(reason=None).status_code == 400
    assert attempt(reason="x" * 501).status_code == 400
    assert attempt(check_in_at=utc(aw.day(-3), "09:00")).status_code == 400  # not on the day
    assert attempt(colour="red").status_code == 400
    assert attempt(check_out_at="not a time").status_code == 400
    assert AttendanceCorrection.objects.count() == 0


def test_a_correction_for_another_person_needs_manage_in_scope(aw: AttWorld) -> None:
    aw.at(aw.day(1), "10:00")
    aw.grant("carol", ("attendance.record.manage", "reports"))
    client = aw.client("carol")
    body = payload(aw, employee_id=str(aw.emp("dina")))
    created = client.post(f"{V}attendance/corrections", body, format="json")
    assert created.status_code == 201, created.content
    assert AuditEntry.objects.get(action="attendance_correction.create").context == {
        "on_behalf": True
    }
    assert Notification.objects.filter(
        recipient_id=aw.user("dina").pk, kind="attendance.correction_for_you"
    ).exists()
    outside = client.post(
        f"{V}attendance/corrections", {**body, "employee_id": str(aw.emp("bob"))}, format="json"
    )
    assert outside.status_code == 404
    cancelled = client.post(f"{V}attendance/corrections/{created.json()['id']}/cancel")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"


def test_corrections_are_listed_and_read_within_scope(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    aw.grant("carol", ("attendance.record.view", "reports"))
    forgot_to_check_out(aw)
    mine = (
        aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    )
    carol = aw.client("carol")
    listing = carol.get(f"{V}attendance/corrections?status=pending").json()
    assert [c["id"] for c in listing["results"]] == [mine["id"]]
    detail = carol.get(f"{V}attendance/corrections/{mine['id']}").json()
    assert [r["source"] for r in detail["records"]] == ["mobile"]
    assert carol.get(f"{V}attendance/corrections?status=nope").status_code == 400
    aw.grant("alice", ("attendance.record.view", "own"))
    assert aw.client("alice").get(f"{V}attendance/corrections/{mine['id']}").status_code == 404
    mine_list = aw.client("dina").get(f"{V}attendance/me/corrections").json()
    assert mine_list["count"] == 1
    other = aw.client("dina").get(f"{V}attendance/me/corrections/{mine['id']}")
    assert other.status_code == 200
    aw.grant("bob", *OWN)
    assert aw.client("bob").get(f"{V}attendance/me/corrections/{mine['id']}").status_code == 404


def test_the_approver_sees_what_was_recorded_and_what_is_asked(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    mine = (
        aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    )
    handler = handler_for("attendance.correction")
    assert handler is not None
    fields = {
        f["key"]: f["value"] for f in handler.describe(mine["id"], aw.user("carol"))["fields"]
    }
    assert fields["employee"] == "Dina" and fields["work_date"] == str(aw.day())
    assert "10:30 to no check-out" in fields["recorded"]
    assert fields["reason"] == "Phone was off"
    summary = handler.summary(mine["id"])
    assert "Dina" in summary.title and "09:00 to 18:00" in summary.summary
    assert handler.can_view(aw.user("dina"), mine["id"])
    assert not handler.can_view(aw.user("bob"), mine["id"])


def test_a_pending_correction_is_withdrawn_through_the_engine(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    mine = (
        aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json").json()
    )
    engine.cancel_request(request_of(mine["id"]).pk, aw.user("dina"))
    assert AttendanceCorrection.objects.get(pk=mine["id"]).status == "cancelled"


def test_correction_gates(aw: AttWorld) -> None:
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    client = aw.client("dina")
    module_services.set_feature("attendance.corrections", False, actor=SYSTEM_ACTOR)
    blocked = client.post(f"{V}attendance/me/corrections", payload(aw), format="json")
    assert blocked.status_code == 403 and blocked.json()["error"]["code"] == "FEATURE_DISABLED"
    module_services.set_feature("attendance.corrections", True, actor=SYSTEM_ACTOR)
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    off = client.get(f"{V}attendance/me/corrections")
    assert off.status_code == 403 and off.json()["error"]["code"] == "MODULE_DISABLED"


def test_corrections_work_with_leave_off(aw: AttWorld) -> None:
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    aw.grant("dina", *OWN)
    forgot_to_check_out(aw)
    created = aw.client("dina").post(f"{V}attendance/me/corrections", payload(aw), format="json")
    assert created.status_code == 201
