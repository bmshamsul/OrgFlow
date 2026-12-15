"""Reminders (P2-E): notification-only periodic jobs, consumer-gated and never repeated."""

import datetime as dt
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile

from orgflow.common import clock
from orgflow.modules.approvals import reminders as approval_reminders
from orgflow.modules.approvals.models import ApprovalStep
from orgflow.modules.attendance import reminders as attendance_reminders
from orgflow.modules.attendance.models import CheckoutReminder
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.hr import config as hr_config
from orgflow.modules.hr import documents, onboarding
from orgflow.modules.hr import reminders as hr_reminders
from orgflow.modules.hr.models import OnboardingTask
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from tests.attendance_world import AttWorld, V
from tests.hr_world import HrWorld
from tests.leave_world import LeaveWorld
from tests.test_approvals import request_of
from tests.test_attendance_records import OWN, check_in
from tests.test_files import PDF

pytestmark = pytest.mark.django_db
MONDAY = dt.datetime(2031, 3, 3, 8, 0, tzinfo=dt.UTC)


def move(mp: pytest.MonkeyPatch, moment: dt.datetime) -> None:
    mp.setattr(clock, "now", lambda: moment)


def sent(kind: str, user: Any = None) -> int:
    rows = Notification.objects.filter(kind=kind)
    if user is not None:
        rows = rows.filter(recipient_id=user.pk)
    return rows.count()


# --- approvals waiting --------------------------------------------------------------------------


def test_an_approver_is_reminded_after_two_working_days_once_a_day_up_to_three_times(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    request = request_of(lw.apply("dina", 7))  # submitted Monday 08:00; Carol decides
    carol = lw.user("carol")
    move(monkeypatch, MONDAY + dt.timedelta(days=2))  # Wednesday: two working days
    assert approval_reminders.remind_waiting() == 0
    move(monkeypatch, MONDAY + dt.timedelta(days=3))  # Thursday: three
    assert approval_reminders.remind_waiting() == 1
    assert approval_reminders.remind_waiting() == 0  # once a day
    assert sent("approval.reminder", carol) == 1
    note = Notification.objects.get(kind="approval.reminder")
    assert note.link == f"/approvals/{request.pk}" and "3 working days" in note.body
    move(monkeypatch, MONDAY + dt.timedelta(days=4))
    assert approval_reminders.remind_waiting() == 1
    move(monkeypatch, MONDAY + dt.timedelta(days=5))
    assert approval_reminders.remind_waiting() == 1
    move(monkeypatch, MONDAY + dt.timedelta(days=6))
    assert approval_reminders.remind_waiting() == 0  # three is the maximum
    assert sent("approval.reminder") == 3
    assert ApprovalStep.objects.get(request=request, decision__isnull=True).reminders_sent == 3


def test_weekends_do_not_count_as_waiting(lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch) -> None:
    move(monkeypatch, MONDAY + dt.timedelta(days=4, hours=2))  # Friday: asked on Friday
    request_of(lw.apply("dina", 11))
    move(monkeypatch, MONDAY + dt.timedelta(days=7))  # next Monday: only one working day
    assert approval_reminders.remind_waiting() == 0
    move(monkeypatch, MONDAY + dt.timedelta(days=9))  # Wednesday: three working days
    assert approval_reminders.remind_waiting() == 1


def test_a_decided_request_is_never_reminded(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.approvals import services as engine

    request = request_of(lw.apply("dina", 7))
    engine.decide(request.pk, lw.user("carol"), "approved", level=1)
    move(monkeypatch, MONDAY + dt.timedelta(days=10))
    assert approval_reminders.remind_waiting() == 0


def test_no_reminder_while_the_owning_module_is_off(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    request_of(lw.apply("dina", 7))
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    move(monkeypatch, MONDAY + dt.timedelta(days=5))
    assert approval_reminders.remind_waiting() == 0
    assert sent("approval.reminder") == 0


def test_no_reminder_while_the_consuming_feature_is_off(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    """BR-12, BR-98: the module is on but leave.applications is off: nobody is nagged."""
    request_of(lw.apply("dina", 7))
    module_services.set_feature("leave.applications", False, actor=SYSTEM_ACTOR)
    move(monkeypatch, MONDAY + dt.timedelta(days=5))
    assert approval_reminders.remind_waiting() == 0
    assert sent("approval.reminder") == 0
    module_services.set_feature("leave.applications", True, actor=SYSTEM_ACTOR)
    assert approval_reminders.remind_waiting() == 1


def test_approval_reminders_work_through_every_batch(
    lw: LeaveWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    request_of(lw.apply("dina", 7))
    request_of(lw.apply("dina", 8))
    request_of(lw.apply("dina", 9))
    monkeypatch.setattr(approval_reminders, "BATCH", 1)
    move(monkeypatch, MONDAY + dt.timedelta(days=3))
    assert approval_reminders.remind_waiting() == 3
    assert approval_reminders.remind_waiting() == 0


# --- onboarding tasks ---------------------------------------------------------------------------


def start(hw: HrWorld, **task: Any) -> Any:
    template = onboarding.create_template(
        {
            "name": "Standard",
            "tasks": [
                {"title": "Introduce the team", "assignee_rule": "line_manager", **task},
                {"title": "Prepare laptop", "assignee_rule": "hr", **task},
            ],
        }
    )
    hw.grant("bob", ("hr.onboarding.manage", "organization"))
    return onboarding.start_checklist(hw.emp("dina").pk, template.pk, actor=SYSTEM_ACTOR)


def test_tasks_due_tomorrow_and_overdue_are_reminded(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    start(hw, due_offset_days=1)  # due Tuesday (started Monday)
    Notification.objects.all().delete()
    assert hr_reminders.remind_onboarding() == 2  # Monday: due tomorrow
    assert sent("hr.onboarding_reminder", hw.user("carol")) == 1  # the line manager's task
    assert sent("hr.onboarding_reminder", hw.user("bob")) == 1  # the HR task goes to HR
    assert Notification.objects.filter(title="An onboarding task is due tomorrow").count() == 2
    assert hr_reminders.remind_onboarding() == 0  # once
    move(monkeypatch, MONDAY + dt.timedelta(days=1))  # Tuesday: due today (not reminded twice)
    assert hr_reminders.remind_onboarding() == 0
    for offset in (2, 3, 4, 5):  # overdue: once a day, three times at most
        move(monkeypatch, MONDAY + dt.timedelta(days=offset))
        hr_reminders.remind_onboarding()
        assert hr_reminders.remind_onboarding() == 0
    assert Notification.objects.filter(title="An onboarding task is overdue").count() == 6
    task = OnboardingTask.objects.get(title="Prepare laptop")
    assert task.overdue_reminders == 3


def test_onboarding_reminders_skip_unreachable_tasks_in_sql_and_use_every_batch(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    start(hw, due_offset_days=1)
    Notification.objects.all().delete()
    # A task for the employee themself has no one to remind; it must not take a batch place.
    OnboardingTask.objects.filter(title="Introduce the team").update(
        assignee_rule="employee", assignee_user=None
    )
    monkeypatch.setattr(hr_reminders, "BATCH", 1)
    assert hr_reminders.remind_onboarding() == 1
    assert sent("hr.onboarding_reminder", hw.user("bob")) == 1
    # Already reminded today: out of the query, not just skipped.
    OnboardingTask.objects.filter(title="Introduce the team").update(
        assignee_rule="line_manager", assignee_user=hw.user("carol")
    )
    assert hr_reminders.remind_onboarding() == 1  # only the other one: Bob's is done for today
    assert hr_reminders.remind_onboarding() == 0


def test_done_tasks_and_left_employees_are_not_reminded(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    start(hw, due_offset_days=0)
    OnboardingTask.objects.filter(title="Introduce the team").update(done_at=MONDAY)
    Notification.objects.all().delete()
    move(monkeypatch, MONDAY + dt.timedelta(days=1))
    assert hr_reminders.remind_onboarding() == 1  # only the open task
    from orgflow.modules.people.models import Employee

    Employee.objects.filter(pk=hw.emp("dina").pk).update(status="inactive")
    move(monkeypatch, MONDAY + dt.timedelta(days=2))
    assert hr_reminders.remind_onboarding() == 0


# --- documents expiring -------------------------------------------------------------------------


def add_document(hw: HrWorld, expires: dt.date, title: str = "Work permit") -> Any:
    kind = hr_config.create_document_type({"name": f"Permit {title}"})
    hw.grant("bob", ("hr.document.manage", "organization"))
    user = hw.user("bob")
    uploaded = hw.client("bob").post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("scan.pdf", PDF, content_type="application/pdf"),
            "purpose": "hr.document",
        },
        format="multipart",
    )
    assert uploaded.status_code == 201, uploaded.content
    stored = uploaded.json()
    return documents.add_document(
        hw.emp("dina").pk,
        {
            "document_type_id": str(kind.pk),
            "title": title,
            "file_id": stored["id"],
            "expires_on": expires.isoformat(),
        },
        user=user,
        may_use_private=True,
    )


def test_documents_are_reminded_at_30_and_7_days_once_each(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    hw.grant("alice", ("hr.document.view", "organization"))
    expires = MONDAY.date() + dt.timedelta(days=40)
    add_document(hw, expires)
    assert hr_reminders.remind_document_expiry() == 0  # 40 days away
    move(monkeypatch, MONDAY + dt.timedelta(days=10))  # 30 days left
    assert hr_reminders.remind_document_expiry() == 1
    assert hr_reminders.remind_document_expiry() == 0
    assert sent("hr.document_expiry", hw.user("dina")) == 1  # the employee
    assert sent("hr.document_expiry", hw.user("alice")) == 1  # an HR viewer
    assert sent("hr.document_expiry", hw.user("carol")) == 0  # not a viewer
    move(monkeypatch, MONDAY + dt.timedelta(days=25))  # 15 days left: still the 30-day reminder
    assert hr_reminders.remind_document_expiry() == 0
    move(monkeypatch, MONDAY + dt.timedelta(days=33))  # 7 days left
    assert hr_reminders.remind_document_expiry() == 1
    assert hr_reminders.remind_document_expiry() == 0
    assert sent("hr.document_expiry", hw.user("dina")) == 2


def test_an_expired_document_and_a_renewed_one(
    hw: HrWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    add_document(hw, MONDAY.date() - dt.timedelta(days=1))
    assert hr_reminders.remind_document_expiry() == 0  # already expired: not a reminder
    document = add_document(hw, MONDAY.date() + dt.timedelta(days=20), "Visa")
    assert hr_reminders.remind_document_expiry() == 1
    documents.update_document(
        document.pk, {"expires_on": (MONDAY.date() + dt.timedelta(days=25)).isoformat()}
    )
    assert hr_reminders.remind_document_expiry() == 1  # a new expiry date is reminded again


def test_private_document_types_are_not_announced_to_people_without_the_private_right(
    hw: HrWorld,
) -> None:
    hw.grant("alice", ("hr.document.view", "organization"))
    hw.grant(
        "bob", ("hr.document.view", "organization"), ("hr.document_private.view", "organization")
    )
    kind = hr_config.create_document_type({"name": "Contract", "private": True})
    from orgflow.modules.hr.models import EmployeeDocument

    EmployeeDocument.objects.create(
        employee_id=hw.emp("dina").pk,
        document_type=kind,
        title="Contract",
        file_id="00000000-0000-0000-0000-000000000001",
        expires_on=MONDAY.date() + dt.timedelta(days=5),
    )
    assert hr_reminders.remind_document_expiry() == 1
    assert sent("hr.document_expiry", hw.user("bob")) == 1
    assert sent("hr.document_expiry", hw.user("alice")) == 0


# --- not checked out ----------------------------------------------------------------------------


def test_someone_still_checked_in_two_hours_after_the_shift_is_reminded_once(
    aw: AttWorld,
) -> None:
    aw.grant("dina", *OWN)
    aw.at(aw.day(), "09:00")
    check_in(aw.client("dina"))
    aw.at(aw.day(), "19:59")  # shift ends 18:00
    assert attendance_reminders.remind_checkout() == 0
    aw.at(aw.day(), "20:01")
    assert attendance_reminders.remind_checkout() == 1
    assert attendance_reminders.remind_checkout() == 0
    note = Notification.objects.get(kind="attendance.checkout_reminder")
    assert note.recipient_id == aw.user("dina").pk and "18:00" in note.body
    assert CheckoutReminder.objects.count() == 1


def test_a_person_who_checked_out_or_has_no_shift_is_not_reminded(aw: AttWorld) -> None:
    from orgflow.modules.attendance import config

    aw.grant("dina", *OWN)
    aw.grant("carol", *OWN)
    aw.at(aw.day(), "09:00")
    check_in(aw.client("dina"))
    aw.client("dina").post(f"{V}attendance/me/check-out", {}, format="json")
    config.update_settings({"default_shift_id": None})  # nobody has a shift now
    check_in(aw.client("carol"))
    aw.at(aw.day(), "23:00")
    assert attendance_reminders.remind_checkout() == 0


def test_no_checkout_reminder_while_attendance_is_off(aw: AttWorld) -> None:
    from orgflow.modules.attendance.jobs import checkout_reminders
    from orgflow.modules.modules.interface import JobSkipped

    aw.grant("dina", *OWN)
    aw.at(aw.day(), "09:00")
    check_in(aw.client("dina"))
    module_services.set_module("attendance", False, actor=SYSTEM_ACTOR)
    aw.at(aw.day(), "21:00")
    assert isinstance(checkout_reminders(), JobSkipped)
    assert sent("attendance.checkout_reminder") == 0
