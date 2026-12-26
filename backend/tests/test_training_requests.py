"""Training requests on the approval engine, the calendar events of sessions, the daily reminders
and the jobs that send them."""

import datetime as dt
from typing import Any

import pytest
from django.core.cache import cache

from orgflow.common.errors import ValidationFailed
from orgflow.modules.approvals import services as engine
from orgflow.modules.approvals.handlers import registered_subject_types
from orgflow.modules.approvals.models import ApprovalRequest
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.calendar.models import Event
from orgflow.modules.jobs import registry
from orgflow.modules.jobs import services as job_services
from orgflow.modules.jobs.interface import enqueue
from orgflow.modules.jobs.models import Job
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.training import reminders
from orgflow.modules.training.models import Certificate, Enrolment, TrainingRequest
from tests.leave_world import NOW
from tests.train_world import TrainWorld, V

pytestmark = pytest.mark.django_db


def kinds(*recipients: Any) -> list[str]:
    return sorted(
        n.kind for n in Notification.objects.filter(recipient__in=[u.pk for u in recipients])
    )


def ask(tw: TrainWorld, who: str, course: Any, session: Any = None, **extra: Any) -> Any:
    data = {"course_id": str(course.pk), "reason": "I need it for my work.", **extra}
    if session is not None:
        data["session_id"] = str(session.pk)
    return tw.client(who).post(f"{V}training/requests", data, format="json")


# --- requests -----------------------------------------------------------------------------------


def test_a_request_goes_to_the_line_manager_and_an_approval_enrols_the_person(
    tw: TrainWorld,
) -> None:
    session = tw.session()
    made = ask(tw, "dina", session.course, session)
    assert made.status_code == 201, made.content
    row = TrainingRequest.objects.get()
    assert row.status == "submitted" and row.approval_request_id is not None
    # Carol (Dina's line manager) is told by the engine; nobody else is
    assert [n.recipient_id for n in Notification.objects.filter(kind="approval.requested")] == [
        tw.user("carol").pk
    ]
    assert not Notification.objects.exclude(kind="approval.requested").exists()
    Notification.objects.all().delete()
    # the manager reads it as an approver, HR in scope reads it too, a stranger does not
    url = f"{V}training/requests/{row.pk}"
    for who, code in (
        ("dina", 200),
        ("carol", 200),
        ("alice", 200),
        ("bob", 200),
        ("fin", 404),
        ("dan", 404),
    ):
        assert tw.client(who).get(url).status_code == code, who
    engine.decide(str(row.approval_request_id), tw.user("carol"), "approved")
    row.refresh_from_db()
    assert row.status == "approved" and row.enrolment_id is not None
    seat = Enrolment.objects.get()
    assert (seat.employee_id, seat.session_id, seat.status) == (
        tw.emp("dina").pk,
        session.pk,
        "enrolled",
    )
    # Only the requester hears about it: the decision and the seat
    assert {n.recipient_id for n in Notification.objects.all()} == {tw.user("dina").pk}
    assert sorted(n.kind for n in Notification.objects.all()) == [
        "approval.approved",
        "training.enrolled",
    ]
    assert [e.kind for e in seat.events.all()] == ["enrolled_by_request"]
    shown = tw.client("dina").get(url).json()
    assert shown["status"] == "approved" and shown["enrolment_id"] == str(seat.pk)


def test_an_approved_request_without_a_session_tells_hr_to_choose_one(tw: TrainWorld) -> None:
    course = tw.course()
    ask(tw, "dina", course)
    row = TrainingRequest.objects.get()
    Notification.objects.all().delete()
    engine.decide(str(row.approval_request_id), tw.user("carol"), "approved")
    assert not Enrolment.objects.exists()
    told = Notification.objects.filter(kind="training.request_needs_session")
    # HR responsible for Dina: Alice holds the right for her department (the narrowest holder)
    assert [n.recipient_id for n in told] == [tw.user("alice").pk]
    assert [n.recipient_id for n in Notification.objects.filter(kind="approval.approved")] == [
        tw.user("dina").pk
    ]


def test_a_full_session_puts_the_approved_person_on_the_waiting_list(tw: TrainWorld) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "carol")
    ask(tw, "dina", session.course, session)
    row = TrainingRequest.objects.get()
    engine.decide(str(row.approval_request_id), tw.user("carol"), "approved")
    assert tw.row(session, "dina").status == "waitlisted"
    assert (
        "You are on the waiting list"
        in Notification.objects.filter(kind="training.enrolled", recipient=tw.user("dina"))
        .get()
        .title
    )


def test_a_session_that_closed_meanwhile_leaves_the_choice_to_hr(tw: TrainWorld) -> None:
    session = tw.session()
    ask(tw, "dina", session.course, session)
    tw.client("bob").post(f"{V}training/sessions/{session.pk}/cancel", {}, format="json")
    row = TrainingRequest.objects.get()
    engine.decide(str(row.approval_request_id), tw.user("carol"), "approved")
    row.refresh_from_db()
    assert row.status == "approved" and row.enrolment_id is None
    assert not Enrolment.objects.exclude(status="cancelled").exists()


def test_a_rejection_enrols_nobody_and_only_the_requester_hears(tw: TrainWorld) -> None:
    session = tw.session()
    ask(tw, "dina", session.course, session)
    row = TrainingRequest.objects.get()
    Notification.objects.all().delete()
    engine.decide(str(row.approval_request_id), tw.user("carol"), "rejected", "Not this year")
    row.refresh_from_db()
    assert row.status == "rejected" and not Enrolment.objects.exists()
    assert [(n.recipient_id, n.kind) for n in Notification.objects.all()] == [
        (tw.user("dina").pk, "approval.rejected")
    ]


def test_a_request_is_withdrawn_once_and_closes_the_approval(tw: TrainWorld) -> None:
    course = tw.course()
    ask(tw, "dina", course)
    row = TrainingRequest.objects.get()
    url = f"{V}training/requests/{row.pk}/cancel"
    assert tw.client("carol").post(url).status_code == 404  # not hers to withdraw
    assert tw.client("dina").post(url).status_code == 200
    row.refresh_from_db()
    assert row.status == "cancelled"
    assert tw.client("dina").post(url).status_code == 409
    assert row.approval_request_id is not None
    assert not ApprovalRequest.objects.filter(pk=row.approval_request_id, status="pending").exists()
    # a new request for the same course is allowed after the old one closed
    assert ask(tw, "dina", course).status_code == 201


def test_one_open_request_per_course_and_a_person(tw: TrainWorld) -> None:
    course = tw.course()
    assert ask(tw, "dina", course).status_code == 201
    assert ask(tw, "dina", course).status_code == 409
    assert ask(tw, "carol", course).status_code == 201  # somebody else may ask


@pytest.mark.parametrize(
    "case",
    [
        "no reason",
        "no course",
        "inactive course",
        "other course session",
        "cancelled",
        "started",
        "deadline",
        "already in",
    ],
)
def test_a_request_is_validated(tw: TrainWorld, case: str) -> None:
    course = tw.course()
    session = tw.session(course)
    other = tw.session(tw.course("Other course", provider="X"))
    data: dict[str, Any] = {"course_id": str(course.pk), "reason": "Because"}
    if case == "no reason":
        data["reason"] = " "
    elif case == "no course":
        data["course_id"] = "00000000-0000-0000-0000-000000000000"
    elif case == "inactive course":
        tw.client("bob").patch(
            f"{V}training/courses/{course.pk}", {"is_active": False}, format="json"
        )
    elif case == "other course session":
        data["session_id"] = str(other.pk)
    elif case == "cancelled":
        tw.client("bob").post(f"{V}training/sessions/{session.pk}/cancel", {}, format="json")
        data["session_id"] = str(session.pk)
    elif case == "started":
        tw.travel(session.starts_at + dt.timedelta(hours=1))
        data["session_id"] = str(session.pk)
    elif case == "deadline":
        late = tw.session(course, start=20, enrol_deadline=(NOW + dt.timedelta(days=1)).isoformat())
        tw.travel(NOW + dt.timedelta(days=2))
        data["session_id"] = str(late.pk)
    elif case == "already in":
        tw.enrol(session, "dina")
        data["session_id"] = str(session.pk)
    found = tw.client("dina").post(f"{V}training/requests", data, format="json")
    assert found.status_code == 400, (case, found.content)
    assert not TrainingRequest.objects.exists()


def test_a_person_without_an_employee_record_cannot_ask(tw: TrainWorld) -> None:
    course = tw.course()
    assert ask(tw, "dan", course).status_code == 400


def test_requests_are_mine_my_teams_or_hrs(tw: TrainWorld) -> None:
    course = tw.course()
    for who in ("carol", "dina", "fin"):
        ask(tw, who, course)

    def who_sees(who: str, scope: str = "") -> set[str]:
        suffix = f"?scope={scope}" if scope else ""
        found = tw.client(who).get(f"{V}training/requests{suffix}")
        assert found.status_code == 200, (who, scope)
        return {r["employee"]["name"] for r in found.json()["results"]}

    assert who_sees("dina") == {"Dina"}
    assert who_sees("carol", "team") == {"Dina"}
    assert who_sees("alice", "team") == {"Carol", "Dina"}
    assert who_sees("bob", "all") == {"Carol", "Dina", "Fin"}
    assert who_sees("alice", "all") == {"Carol", "Dina"}
    assert tw.client("dina").get(f"{V}training/requests?scope=all").status_code == 403
    assert tw.client("dan").get(f"{V}training/requests?scope=all").status_code == 403
    assert (
        tw.client("bob").get(f"{V}training/requests?status=submitted&scope=all").json()["count"]
        == 3
    )
    assert tw.client("bob").get(f"{V}training/requests?status=x").status_code == 400


def test_a_workflow_manager_can_add_hr_as_a_final_level(tw: TrainWorld) -> None:
    assert "training.request" in registered_subject_types()
    engine.put_workflow(
        "training.request",
        {
            "levels": [
                {"approver_rule": "line_manager"},
                {"approver_rule": "user", "rule_param": str(tw.user("bob").pk)},
            ]
        },
        actor=SYSTEM_ACTOR,
    )
    session = tw.session()
    ask(tw, "dina", session.course, session)
    row = TrainingRequest.objects.get()
    engine.decide(str(row.approval_request_id), tw.user("carol"), "approved")
    row.refresh_from_db()
    assert row.status == "submitted" and not Enrolment.objects.exists()  # HR is still to decide
    engine.decide(str(row.approval_request_id), tw.user("bob"), "approved")
    row.refresh_from_db()
    assert row.status == "approved" and Enrolment.objects.count() == 1
    # somebody without the enrolment right cannot be named as an approver
    with pytest.raises(ValidationFailed):
        engine.put_workflow(
            "training.request",
            {"levels": [{"approver_rule": "user", "rule_param": str(tw.user("fin").pk)}]},
            actor=SYSTEM_ACTOR,
        )


# --- calendar -----------------------------------------------------------------------------------


@pytest.fixture
def calendar_on(tw: TrainWorld) -> None:
    cache.clear()
    module_services.set_module("calendar", True, actor=SYSTEM_ACTOR)


def feed(tw: TrainWorld, who: str) -> list[dict[str, Any]]:
    found = tw.client(who).get(f"{V}calendar/events?from=2031-03-01&to=2031-03-31&sources=events")
    assert found.status_code == 200, found.content
    rows: list[dict[str, Any]] = found.json()["events"]
    return rows


@pytest.mark.usefixtures("calendar_on")
def test_a_session_is_one_read_only_event_for_the_enrolled(tw: TrainWorld) -> None:
    session = tw.session(venue="Room 7")
    assert not Event.objects.exists()  # nobody enrolled, nothing to show
    tw.enrol(session, "carol", "dina")
    event = Event.objects.get()
    assert (event.source_module, event.source_key) == ("training", f"session:{session.pk}")
    assert event.title == "Training: Fire safety" and event.location == "Room 7"
    assert event.source_link == f"/training/sessions/{session.pk}"
    assert event.organizer_id == tw.user("bob").pk
    assert {i.invitee_id for i in event.invitations.all()} == {
        tw.user("carol").pk,
        tw.user("dina").pk,
    }
    for who in ("carol", "dina"):
        rows = feed(tw, who)
        assert [r["title"] for r in rows] == ["Training: Fire safety"], who
        assert rows[0]["source"] == {"module": "training", "link": event.source_link}
    assert feed(tw, "fin") == []
    # the calendar never tells anybody a second time: only the enrolment message exists
    assert not Notification.objects.filter(source_module="calendar").exists()
    # the event follows the session
    tw.client("bob").patch(f"{V}training/sessions/{session.pk}", {"venue": "Room 9"}, format="json")
    assert Event.objects.get().location == "Room 9"


@pytest.mark.usefixtures("calendar_on")
def test_the_event_loses_people_who_cancel_and_goes_with_the_session(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol", "dina")
    tw.client("dina").post(f"{V}training/enrolments/{tw.row(session, 'dina').pk}/cancel")
    assert {i.invitee_id for i in Event.objects.get().invitations.all()} == {tw.user("carol").pk}
    tw.client("carol").post(f"{V}training/enrolments/{tw.row(session, 'carol').pk}/cancel")
    assert not Event.objects.exists()  # nobody left
    tw.enrol(session, "carol")
    assert Event.objects.count() == 1
    tw.client("bob").post(f"{V}training/sessions/{session.pk}/cancel", {}, format="json")
    assert not Event.objects.exists()


@pytest.mark.usefixtures("calendar_on")
def test_the_trainer_who_is_an_employee_sees_the_session_too(tw: TrainWorld) -> None:
    session = tw.session(trainer_employee_id=str(tw.emp("fin").pk))
    tw.enrol(session, "carol")
    assert {i.invitee_id for i in Event.objects.get().invitations.all()} == {
        tw.user("carol").pk,
        tw.user("fin").pk,
    }


def test_nothing_happens_while_calendar_is_off_and_a_removal_still_works(tw: TrainWorld) -> None:
    cache.clear()
    module_services.set_module("calendar", True, actor=SYSTEM_ACTOR)
    first = tw.session()
    tw.enrol(first, "carol")
    assert Event.objects.count() == 1
    module_services.set_module("calendar", False, actor=SYSTEM_ACTOR)
    second = tw.session(start=9)
    tw.enrol(second, "dina")  # still enrols; no event, no error
    assert Event.objects.count() == 1
    tw.client("bob").post(f"{V}training/sessions/{first.pk}/cancel", {}, format="json")
    assert not Event.objects.exists()  # a cancelled session does not wait for Calendar


# --- reminders ----------------------------------------------------------------------------------


def test_the_day_before_reminder_is_sent_once_to_the_enrolled_only(tw: TrainWorld) -> None:
    soon = tw.session(start=1)  # Tuesday 09:00
    later = tw.session(tw.course("Later course", provider="X"), start=3)
    tw.enrol(soon, "carol", "dina")
    tw.enrol(later, "carol")
    waiting = tw.session(tw.course("Full course", provider="Y"), start=1, capacity=1)
    tw.enrol(waiting, "alice", "fin")
    Notification.objects.all().delete()
    assert reminders.send_session_reminders() == 3  # carol, dina, alice
    sent = Notification.objects.filter(kind="training.reminder")
    assert sorted(n.recipient_id for n in sent) == sorted(
        [tw.user("carol").pk, tw.user("dina").pk, tw.user("alice").pk]
    )
    assert "Training tomorrow" in sent[0].title
    assert not sent.filter(recipient=tw.user("fin")).exists()  # on the waiting list
    # a second run, even much later the same day, sends nothing more
    assert reminders.send_session_reminders() == 0
    tw.travel(NOW + dt.timedelta(hours=5))
    assert reminders.send_session_reminders() == 0
    # two days on, the later session is tomorrow
    tw.travel(NOW + dt.timedelta(days=2))
    Notification.objects.all().delete()
    assert reminders.send_session_reminders() == 1
    assert [n.recipient_id for n in Notification.objects.all()] == [tw.user("carol").pk]


def test_no_reminder_for_a_cancelled_enrolment_or_a_cancelled_session(tw: TrainWorld) -> None:
    session = tw.session(start=1)
    tw.enrol(session, "carol", "dina")
    tw.client("dina").post(f"{V}training/enrolments/{tw.row(session, 'dina').pk}/cancel")
    other = tw.session(tw.course("Other course", provider="X"), start=1)
    tw.enrol(other, "fin")
    tw.client("bob").post(f"{V}training/sessions/{other.pk}/cancel", {}, format="json")
    Notification.objects.all().delete()
    assert reminders.send_session_reminders() == 1
    assert [n.recipient_id for n in Notification.objects.all()] == [tw.user("carol").pk]


def test_reminders_do_nothing_and_remember_nothing_while_the_module_is_off(tw: TrainWorld) -> None:
    session = tw.session(start=1)
    tw.enrol(session, "carol")
    Notification.objects.all().delete()
    module_services.set_module("training", False, actor=SYSTEM_ACTOR)
    assert reminders.send_session_reminders() == 0
    assert reminders.check_certificates() == 0
    module_services.set_module("training", True, actor=SYSTEM_ACTOR)
    assert Enrolment.objects.get().reminded_at is None
    assert reminders.send_session_reminders() == 1


def issue(
    tw: TrainWorld, name: str, course: Any, *, issued: dt.date, expires: dt.date | None
) -> Certificate:
    session = tw.session(course, start=40 + Certificate.objects.count())
    tw.enrol(session, name)
    return Certificate.objects.create(
        enrolment=tw.row(session, name),
        employee=tw.emp(name),
        course=course,
        issued_on=issued,
        expires_on=expires,
    )


def test_a_certificate_that_runs_out_within_30_days_is_warned_about_once(tw: TrainWorld) -> None:
    today = NOW.date()
    course = tw.course(validity_months=12)
    near = issue(
        tw,
        "dina",
        course,
        issued=today - dt.timedelta(days=345),
        expires=today + dt.timedelta(days=20),
    )
    issue(
        tw,
        "carol",
        tw.course("Far course", provider="Z"),
        issued=today,
        expires=today + dt.timedelta(days=200),
    )
    issue(tw, "fin", tw.course("Forever", provider="Q"), issued=today, expires=None)
    Notification.objects.all().delete()
    assert reminders.check_certificates() == 1
    told = Notification.objects.filter(kind="training.certificate_expiring")
    # the person and the HR responsible for them (Alice holds the right for Dina's department)
    assert sorted(n.recipient_id for n in told) == sorted([tw.user("dina").pk, tw.user("alice").pk])
    assert "20 days" in told[0].title
    near.refresh_from_db()
    assert near.expiry_reminded_on == today
    assert reminders.check_certificates() == 0
    tw.travel(NOW + dt.timedelta(days=3))
    assert reminders.check_certificates() == 0  # still only the one warning


def test_expired_certificates_are_marked_and_not_warned_about(tw: TrainWorld) -> None:
    today = NOW.date()
    course = tw.course(validity_months=12)
    gone = issue(
        tw,
        "dina",
        course,
        issued=today - dt.timedelta(days=400),
        expires=today - dt.timedelta(days=35),
    )
    Notification.objects.all().delete()
    # before the job runs, reads already say expired
    shown = tw.client("dina").get(f"{V}training/certificates").json()["results"][0]
    assert shown["status"] == "expired" and shown["days_left"] == -35
    assert reminders.check_certificates() == 0
    gone.refresh_from_db()
    assert gone.status == "expired"
    assert not Notification.objects.exists()
    expired = tw.client("dina").get(f"{V}training/certificates?status=expired").json()
    assert expired["count"] == 1
    assert tw.client("dina").get(f"{V}training/certificates?status=valid").json()["count"] == 0


def test_a_newer_certificate_of_the_same_course_silences_the_warning(tw: TrainWorld) -> None:
    today = NOW.date()
    course = tw.course(validity_months=12)
    issue(
        tw,
        "dina",
        course,
        issued=today - dt.timedelta(days=340),
        expires=today + dt.timedelta(days=25),
    )
    issue(
        tw,
        "dina",
        course,
        issued=today - dt.timedelta(days=2),
        expires=today + dt.timedelta(days=363),
    )
    Notification.objects.all().delete()
    assert reminders.check_certificates() == 0
    assert not Notification.objects.exists()


def test_the_expiring_filter_lists_what_runs_out_within_30_days(tw: TrainWorld) -> None:
    today = NOW.date()
    course = tw.course(validity_months=12)
    issue(
        tw,
        "dina",
        course,
        issued=today - dt.timedelta(days=340),
        expires=today + dt.timedelta(days=25),
    )
    issue(
        tw,
        "carol",
        tw.course("Far", provider="Z"),
        issued=today,
        expires=today + dt.timedelta(days=90),
    )
    found = tw.client("bob").get(f"{V}training/certificates?scope=all&expiring=true").json()
    assert [r["employee"]["name"] for r in found["results"]] == ["Dina"]
    assert found["results"][0]["expiring"] is True and found["results"][0]["days_left"] == 25
    assert (
        tw.client("alice").get(f"{V}training/certificates?scope=team&expiring=true").json()["count"]
        == 1
    )
    assert (
        tw.client("carol").get(f"{V}training/certificates?scope=team&expiring=true").json()["count"]
        == 1
    )
    assert tw.client("fin").get(f"{V}training/certificates?scope=team").json()["count"] == 0
    assert tw.client("dan").get(f"{V}training/certificates").json()["count"] == 0


# --- jobs ---------------------------------------------------------------------------------------


def test_the_two_daily_tasks_are_declared_and_gated() -> None:
    for name, feature in (
        ("training.session_reminders", "training.catalogue"),
        ("training.certificate_check", "training.certificates"),
    ):
        spec = registry.get(name)
        assert spec is not None and spec.module == "training" and spec.feature == feature
        assert spec.every == dt.timedelta(days=1)


@pytest.mark.parametrize("task", ["training.session_reminders", "training.certificate_check"])
def test_a_queued_job_is_skipped_while_the_module_is_off(tw: TrainWorld, task: str) -> None:
    Job.objects.all().delete()
    enqueue(task, {}, module="training")
    module_services.set_module("training", False, actor=SYSTEM_ACTOR)
    job_services.run_next()
    job = Job.objects.get(task=task)
    assert job.status == "skipped" and job.last_error == "MODULE_DISABLED"


def test_a_queued_job_is_skipped_while_its_feature_is_off(tw: TrainWorld) -> None:
    Job.objects.all().delete()
    enqueue("training.certificate_check", {}, module="training")
    module_services.set_feature("training.certificates", False, actor=SYSTEM_ACTOR)
    job_services.run_next()
    job = Job.objects.get(task="training.certificate_check")
    assert job.status == "skipped" and job.last_error == "FEATURE_DISABLED"


def test_the_jobs_run_the_reminders_when_on(tw: TrainWorld) -> None:
    session = tw.session(start=1)
    tw.enrol(session, "carol")
    Notification.objects.all().delete()
    Job.objects.all().delete()
    enqueue("training.session_reminders", {}, module="training")
    assert job_services.run_next() is True
    assert Job.objects.get(task="training.session_reminders").status == "succeeded"
    assert Notification.objects.filter(kind="training.reminder").count() == 1
