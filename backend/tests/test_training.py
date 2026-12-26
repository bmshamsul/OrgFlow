"""Training: the catalogue, sessions, enrolment with a waiting list, attendance, completion,
certificates, privacy and the module gate."""

import datetime as dt
from typing import Any

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError, transaction

from orgflow.modules.accounts.baseline import ADMINISTRATOR_BASELINE, ORGANIZATION_ONLY
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.modules import services as module_services
from orgflow.modules.modules.interface import current
from orgflow.modules.notifications.models import Notification
from orgflow.modules.training import interface
from orgflow.modules.training.models import (
    Certificate,
    Course,
    Enrolment,
    EnrolmentEvent,
    Session,
)
from tests.leave_world import NOW
from tests.train_world import TrainWorld, V, at

pytestmark = pytest.mark.django_db
PDF = b"%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n"


def told(kind: str) -> list[Any]:
    return sorted(
        str(n.recipient_id) for n in Notification.objects.filter(kind=kind)
    )  # the accounts that were told


def ids(*users: Any) -> list[str]:
    return sorted(str(u.pk) for u in users)


def started(tw: TrainWorld, session: Session) -> None:
    """Move the clock to one hour after the session started."""
    tw.travel(session.starts_at + dt.timedelta(hours=1))


# --- the catalogue ------------------------------------------------------------------------------


def test_hr_manages_the_catalogue_and_nobody_else_does(tw: TrainWorld) -> None:
    body = {
        "title": "Fire safety",
        "description": "How to use an extinguisher.",
        "provider": "Fire Service",
        "delivery_mode": "in_person",
        "duration_hours": "3",
        "cost": "1500",
        "currency": "bdt",
        "validity_months": 12,
    }
    assert tw.client("carol").post(f"{V}training/courses", body, format="json").status_code == 403
    assert tw.client("dan").post(f"{V}training/courses", body, format="json").status_code == 403
    # an enrolment manager of one department cannot manage the catalogue either
    assert tw.client("alice").post(f"{V}training/courses", body, format="json").status_code == 403
    made = tw.client("bob").post(f"{V}training/courses", body, format="json")
    assert made.status_code == 201, made.content
    course = made.json()
    assert course["currency"] == "BDT" and course["cost"] == "1500.00"
    assert tw.client("bob").post(f"{V}training/courses", body, format="json").status_code == 409
    url = f"{V}training/courses/{course['id']}"
    assert tw.client("carol").patch(url, {"provider": "x"}, format="json").status_code == 403
    changed = tw.client("bob").patch(url, {"provider": "Civil Defence"}, format="json")
    assert changed.status_code == 200 and changed.json()["provider"] == "Civil Defence"
    assert AuditEntry.objects.filter(action="course.create").count() == 1
    assert AuditEntry.objects.filter(action="course.update").count() == 1


def test_the_catalogue_is_browsable_by_everybody_but_shows_costs_and_inactive_courses_to_hr(
    tw: TrainWorld,
) -> None:
    tw.course("Fire safety", cost="900", currency="BDT")
    off = tw.course("Old course", provider="ZOJE")
    tw.client("bob").patch(f"{V}training/courses/{off.pk}", {"is_active": False}, format="json")
    seen = tw.client("dina").get(f"{V}training/courses").json()["results"]
    assert [c["title"] for c in seen] == ["Fire safety"]
    assert seen[0]["cost"] is None and seen[0]["currency"] == ""
    assert tw.client("dina").get(f"{V}training/courses/{off.pk}").status_code == 404
    mine = tw.client("bob").get(f"{V}training/courses").json()["results"]
    assert [c["title"] for c in mine] == ["Fire safety", "Old course"]
    assert mine[0]["cost"] == "900.00"
    assert [
        c["title"]
        for c in tw.client("bob").get(f"{V}training/courses?active=false").json()["results"]
    ] == ["Old course"]
    assert [
        c["title"] for c in tw.client("bob").get(f"{V}training/courses?q=fire").json()["results"]
    ] == ["Fire safety"]
    assert tw.client("bob").get(f"{V}training/courses?nope=1").status_code == 400
    assert tw.client("bob").get(f"{V}training/courses?delivery_mode=x").status_code == 400


@pytest.mark.parametrize(
    "bad",
    [
        {"title": ""},
        {"title": "T", "duration_hours": "0"},
        {"title": "T", "duration_hours": "abc"},
        {"title": "T", "delivery_mode": "boat"},
        {"title": "T", "cost": "10"},  # a cost needs a currency
        {"title": "T", "cost": "-1", "currency": "BDT"},
        {"title": "T", "currency": "TAKA"},
        {"title": "T", "validity_months": 0},
        {"title": "T", "validity_months": 999},
        {"title": "x" * 201},
    ],
)
def test_a_course_is_validated(tw: TrainWorld, bad: dict[str, Any]) -> None:
    body = {"duration_hours": "2", **bad}
    found = tw.client("bob").post(f"{V}training/courses", body, format="json")
    assert found.status_code == 400, found.content


def test_a_session_is_validated_and_needs_an_active_course(tw: TrainWorld) -> None:
    course = tw.course()
    url = f"{V}training/courses/{course.pk}/sessions"
    good = {"starts_at": at(7), "ends_at": at(7, 12)}
    c = tw.client("bob")
    assert c.post(url, {**good, "ends_at": at(7, 8)}, format="json").status_code == 400
    assert c.post(url, {**good, "starts_at": "2031-03-10"}, format="json").status_code == 400
    assert c.post(url, {**good, "link": "http://x.test"}, format="json").status_code == 400
    assert c.post(url, {**good, "capacity": 0}, format="json").status_code == 400
    assert c.post(url, {**good, "enrol_deadline": at(9)}, format="json").status_code == 400
    assert c.post(url, {**good, "hours": "0"}, format="json").status_code == 400
    assert c.post(url, {**good, "trainer_employee_id": "nope"}, format="json").status_code == 400
    assert tw.client("carol").post(url, good, format="json").status_code == 403
    made = c.post(url, {**good, "link": "https://meet.example.test/x"}, format="json")
    assert made.status_code == 201, made.content
    assert made.json()["hours"] == "3.00"  # the course's hours by default
    tw.client("bob").patch(f"{V}training/courses/{course.pk}", {"is_active": False}, format="json")
    assert c.post(url, good, format="json").status_code == 409
    assert c.post(f"{V}training/courses/not-an-id/sessions", good, format="json").status_code == 404


def test_people_see_upcoming_sessions_only_and_the_link_only_when_enrolled(
    tw: TrainWorld,
) -> None:
    course = tw.course(delivery_mode="online")
    upcoming = tw.session(course, link="https://meet.example.test/room")
    old = tw.session(course, start=-10)
    tw.client("bob").post(f"{V}training/sessions/{old.pk}/cancel", {}, format="json")
    tw.enrol(upcoming, "carol")
    rows = tw.client("dina").get(f"{V}training/sessions").json()["results"]
    assert [r["id"] for r in rows] == [str(upcoming.pk)]
    assert rows[0]["link"] == "" and rows[0]["my_enrolment"] is None and rows[0]["can_request"]
    assert tw.client("dina").get(f"{V}training/sessions/{old.pk}").status_code == 404
    mine = tw.client("carol").get(f"{V}training/sessions/{upcoming.pk}").json()
    assert mine["link"] == "https://meet.example.test/room"
    assert mine["my_enrolment"]["status"] == "enrolled" and not mine["can_request"]
    everything = tw.client("bob").get(f"{V}training/sessions").json()["results"]
    assert len(everything) == 2
    assert [
        r["status"]
        for r in tw.client("bob").get(f"{V}training/sessions?status=cancelled").json()["results"]
    ] == ["cancelled"]


# --- enrolment, capacity and the waiting list ---------------------------------------------------


def test_hr_enrols_people_and_only_they_are_told(tw: TrainWorld) -> None:
    session = tw.session()
    result = tw.enrol(session, "carol", "dina")
    assert len(result["enrolled"]) == 2 and not result["waitlisted"] and not result["skipped"]
    assert told("training.enrolled") == ids(tw.user("carol"), tw.user("dina"))
    events = EnrolmentEvent.objects.filter(enrolment__session=session)
    assert sorted(e.kind for e in events) == ["enrolled_by_hr", "enrolled_by_hr"]
    assert AuditEntry.objects.filter(action="enrolment.enrol").count() == 2
    roster = tw.client("bob").get(f"{V}training/sessions/{session.pk}/enrolments").json()
    assert roster["count"] == 2
    assert tw.client("bob").get(f"{V}training/sessions/{session.pk}").json()["enrolled_count"] == 2


def test_people_without_the_right_cannot_enrol_anybody(tw: TrainWorld) -> None:
    session = tw.session()
    url = f"{V}training/sessions/{session.pk}/enrolments"
    body = {"employee_ids": [str(tw.emp("dina").pk)]}
    for who in ("carol", "dina", "fin", "dan"):
        assert tw.client(who).post(url, body, format="json").status_code == 403, who
    assert Enrolment.objects.count() == 0


def test_enrolment_skips_what_it_must_and_says_why(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol")
    # Alice holds the right for Engineering only: Bob and Fin are out of reach, she cannot enrol
    # herself, and Carol is already in.
    result = tw.enrol(session, "alice", "bob", "fin", "carol", "dina", by="alice")
    reasons = {s["employee_id"]: s["reason"] for s in result["skipped"]}
    assert reasons == {
        str(tw.emp("alice").pk): "OWN_ENROLMENT",
        str(tw.emp("bob").pk): "OUT_OF_REACH",
        str(tw.emp("fin").pk): "OUT_OF_REACH",
        str(tw.emp("carol").pk): "ALREADY_ENROLLED",
    }
    assert len(result["enrolled"]) == 1  # Dina
    unknown = "00000000-0000-0000-0000-000000000000"
    again = tw.client("bob").post(
        f"{V}training/sessions/{session.pk}/enrolments",
        {"employee_ids": [unknown]},
        format="json",
    )
    assert again.json()["skipped"] == [{"employee_id": unknown, "reason": "NOT_FOUND"}]
    empty = tw.client("bob").post(
        f"{V}training/sessions/{session.pk}/enrolments", {}, format="json"
    )
    assert empty.status_code == 400


def test_a_department_is_enrolled_with_its_sub_departments(tw: TrainWorld) -> None:
    session = tw.session()
    result = tw.client("bob").post(
        f"{V}training/sessions/{session.pk}/enrolments",
        {"department_id": str(tw.w.departments["Engineering"].pk)},
        format="json",
    )
    assert result.status_code == 200, result.content
    got = {Enrolment.objects.get(pk=i).employee_id for i in result.json()["enrolled"]}
    assert got == {tw.emp(n).pk for n in ("alice", "carol", "dina")}
    # Alice may enrol her own department but not another one
    other = tw.client("alice").post(
        f"{V}training/sessions/{session.pk}/enrolments",
        {"department_id": str(tw.w.departments["Finance"].pk)},
        format="json",
    )
    assert other.json()["enrolled"] == []
    assert {s["reason"] for s in other.json()["skipped"]} == {"OUT_OF_REACH"}


def test_nobody_is_enrolled_in_a_session_that_started_or_was_cancelled(tw: TrainWorld) -> None:
    session = tw.session()
    started(tw, session)
    url = f"{V}training/sessions/{session.pk}/enrolments"
    body = {"employee_ids": [str(tw.emp("dina").pk)]}
    assert tw.client("bob").post(url, body, format="json").status_code == 409
    tw.travel(NOW)
    other = tw.session()
    tw.client("bob").post(f"{V}training/sessions/{other.pk}/cancel", {}, format="json")
    assert (
        tw.client("bob")
        .post(f"{V}training/sessions/{other.pk}/enrolments", body, format="json")
        .status_code
        == 409
    )


def test_the_last_seat_goes_first_and_the_rest_wait_in_order(tw: TrainWorld) -> None:
    session = tw.session(capacity=2)
    first = tw.enrol(session, "alice", by="bob")
    assert len(first["enrolled"]) == 1
    result = tw.enrol(session, "carol", "dina", "fin", by="bob")
    assert len(result["enrolled"]) == 1  # Carol takes the second seat
    assert len(result["waitlisted"]) == 2
    assert tw.row(session, "carol").status == "enrolled"
    assert tw.row(session, "dina").status == "waitlisted"
    assert tw.row(session, "fin").status == "waitlisted"
    body = tw.client("bob").get(f"{V}training/sessions/{session.pk}").json()
    assert (body["enrolled_count"], body["waitlist_count"], body["seats_left"]) == (2, 2, 0)
    assert body["full"] is True
    mine = tw.client("fin").get(f"{V}training/enrolments").json()["results"][0]
    assert mine["status"] == "waitlisted" and mine["waitlist_position"] == 2
    assert (
        tw.client("dina").get(f"{V}training/enrolments").json()["results"][0]["waitlist_position"]
        == 1
    )
    assert (
        "You are on the waiting list"
        in Notification.objects.filter(recipient=tw.user("dina"), kind="training.enrolled")
        .get()
        .title
    )


def test_a_freed_seat_goes_to_the_first_on_the_waiting_list(tw: TrainWorld) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "alice")
    tw.enrol(session, "carol")
    tw.enrol(session, "dina")
    Notification.objects.all().delete()
    seat = tw.row(session, "alice")
    # a third person cannot cancel somebody else's seat; the person can
    assert tw.client("dina").post(f"{V}training/enrolments/{seat.pk}/cancel").status_code == 404
    assert tw.client("alice").post(f"{V}training/enrolments/{seat.pk}/cancel").status_code == 200
    assert tw.row(session, "alice").status == "cancelled"
    assert tw.row(session, "carol").status == "enrolled"  # first come, first served
    assert tw.row(session, "dina").status == "waitlisted"
    assert told("training.enrolled") == ids(tw.user("carol"))
    assert "promoted" in [
        e.kind for e in EnrolmentEvent.objects.filter(enrolment__employee=tw.emp("carol"))
    ]
    # a waitlisted person leaves: nobody moves, nobody is told
    Notification.objects.all().delete()
    tw.client("dina").post(f"{V}training/enrolments/{tw.row(session, 'dina').pk}/cancel")
    assert tw.row(session, "carol").status == "enrolled" and not Notification.objects.exists()
    # the cancelled person can join again; a second live row is refused
    again = tw.enrol(session, "alice")
    assert len(again["waitlisted"]) == 1


def test_raising_the_capacity_promotes_and_lowering_it_below_the_enrolled_is_refused(
    tw: TrainWorld,
) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "alice", "carol", "dina")
    url = f"{V}training/sessions/{session.pk}"
    assert tw.client("bob").patch(url, {"capacity": 3}, format="json").status_code == 200
    assert {r.status for r in Enrolment.objects.filter(session=session)} == {"enrolled"}
    refused = tw.client("bob").patch(url, {"capacity": 2}, format="json")
    assert refused.status_code == 409
    assert tw.client("bob").patch(url, {"capacity": None}, format="json").status_code == 200


def test_who_may_cancel_an_enrolment(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "dina")
    row = tw.row(session, "dina")
    url = f"{V}training/enrolments/{row.pk}/cancel"
    assert tw.client("fin").post(url).status_code == 404  # a stranger does not even see it
    assert tw.client("dan").post(url).status_code == 404
    # Carol is above Dina and sees the enrolment, but is not HR: she cannot cancel it
    assert tw.client("carol").post(url).status_code == 403
    done = tw.client("alice").post(url)  # HR for Engineering
    assert done.status_code == 200 and done.json()["status"] == "cancelled"
    assert tw.client("alice").post(url).status_code == 409
    assert told("training.enrolment_cancelled") == ids(tw.user("dina"))
    # the person cancels before the session starts, not after
    tw.enrol(session, "dina")
    started(tw, session)
    again = tw.row(session, "dina")
    assert tw.client("dina").post(f"{V}training/enrolments/{again.pk}/cancel").status_code == 409


def test_cancelling_a_session_cancels_every_enrolment_and_tells_the_people_once(
    tw: TrainWorld,
) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "carol", "dina")
    Notification.objects.all().delete()
    url = f"{V}training/sessions/{session.pk}/cancel"
    assert tw.client("carol").post(url, {}, format="json").status_code == 403
    done = tw.client("bob").post(url, {"reason": "Trainer is ill"}, format="json")
    assert done.status_code == 200 and done.json()["status"] == "cancelled"
    assert {r.status for r in Enrolment.objects.filter(session=session)} == {"cancelled"}
    assert {r.cancel_reason for r in Enrolment.objects.filter(session=session)} == {
        "session_cancelled"
    }
    assert told("training.session_cancelled") == ids(tw.user("carol"), tw.user("dina"))
    assert tw.client("bob").post(url, {}, format="json").status_code == 409
    assert (
        tw.client("bob")
        .patch(f"{V}training/sessions/{session.pk}", {"venue": "x"}, format="json")
        .status_code
        == 409
    )


def test_changing_the_time_tells_the_enrolled_only(tw: TrainWorld) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "carol", "dina")
    Notification.objects.all().delete()
    tw.client("bob").patch(f"{V}training/sessions/{session.pk}", {"venue": "Room 9"}, format="json")
    assert told("training.session_changed") == ids(tw.user("carol"))  # Dina waits: not told
    Notification.objects.all().delete()
    tw.client("bob").patch(
        f"{V}training/sessions/{session.pk}", {"capacity": 1}, format="json"
    )  # nothing the people care about
    assert not Notification.objects.exists()


# --- attendance and completion ------------------------------------------------------------------


def test_attendance_is_recorded_after_the_start_by_hr_or_the_trainer_only(tw: TrainWorld) -> None:
    session = tw.session(trainer_employee_id=str(tw.emp("fin").pk))
    tw.enrol(session, "carol", "dina")
    row = tw.row(session, "carol")
    url = f"{V}training/enrolments/{row.pk}/attendance"
    assert tw.client("bob").put(url, {"attendance": "present"}, format="json").status_code == 409
    started(tw, session)
    assert tw.client("bob").put(url, {"attendance": "late"}, format="json").status_code == 400
    assert tw.client("bob").put(url, {}, format="json").status_code == 400
    ok = tw.client("bob").put(url, {"attendance": "present"}, format="json")
    assert ok.status_code == 200 and ok.json()["attendance"] == "present"
    # the trainer is an employee with no training right at all
    dina = tw.row(session, "dina")
    by_trainer = tw.client("fin").put(
        f"{V}training/enrolments/{dina.pk}/attendance", {"attendance": "excused"}, format="json"
    )
    assert by_trainer.status_code == 200 and by_trainer.json()["attendance"] == "excused"
    # the person cannot mark themself; the line manager sees the row but is not HR
    assert tw.client("carol").put(url, {"attendance": "present"}, format="json").status_code == 403
    assert (
        tw.client("carol")
        .put(
            f"{V}training/enrolments/{dina.pk}/attendance", {"attendance": "present"}, format="json"
        )
        .status_code
        == 403
    )
    # a stranger cannot tell the row exists
    assert tw.client("dan").put(url, {"attendance": "present"}, format="json").status_code == 404
    kinds = [e.kind for e in EnrolmentEvent.objects.filter(enrolment=row)]
    assert kinds == ["enrolled_by_hr", "attendance"]
    assert AuditEntry.objects.filter(action="enrolment.attendance").count() == 2


def test_hr_with_a_department_scope_records_only_that_department(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol", "fin")
    started(tw, session)
    own = tw.row(session, "carol")
    outside = tw.row(session, "fin")
    ok = tw.client("alice").put(
        f"{V}training/enrolments/{own.pk}/attendance", {"attendance": "present"}, format="json"
    )
    assert ok.status_code == 200
    no = tw.client("alice").put(
        f"{V}training/enrolments/{outside.pk}/attendance", {"attendance": "present"}, format="json"
    )
    assert no.status_code == 404  # outside her reach the row does not exist for her


def test_completion_needs_attendance_and_issues_a_certificate_with_an_expiry(
    tw: TrainWorld,
) -> None:
    course = tw.course(validity_months=12)
    session = tw.session(course)
    tw.enrol(session, "carol", "dina")
    started(tw, session)
    row = tw.row(session, "carol")
    done = f"{V}training/enrolments/{row.pk}/completion"
    att = f"{V}training/enrolments/{row.pk}/attendance"
    c = tw.client("bob")
    assert c.put(done, {"outcome": "completed"}, format="json").status_code == 409  # not present
    c.put(att, {"attendance": "present"}, format="json")
    assert c.put(done, {"outcome": "done"}, format="json").status_code == 400
    assert c.put(done, {"outcome": "completed", "score": "101"}, format="json").status_code == 400
    assert c.put(done, {"outcome": "completed", "score": "x"}, format="json").status_code == 400
    ok = c.put(done, {"outcome": "completed", "score": "88.5", "feedback": "Good"}, format="json")
    assert ok.status_code == 200, ok.content
    body = ok.json()
    assert body["outcome"] == "completed" and body["score"] == "88.50"
    assert body["certificate"]["status"] == "valid"
    cert = Certificate.objects.get()
    assert cert.issued_on == NOW.date() + dt.timedelta(days=7)  # the session day (clock moved)
    assert cert.expires_on == dt.date(
        cert.issued_on.year + 1, cert.issued_on.month, cert.issued_on.day
    )
    assert told("training.completed") == ids(tw.user("carol"))
    # recording it again changes nothing and issues no second certificate
    c.put(done, {"outcome": "completed"}, format="json")
    assert Certificate.objects.count() == 1
    # score and feedback are masked in the audit trail
    entry = AuditEntry.objects.filter(action="enrolment.completion").first()
    assert entry is not None
    assert "88.5" not in str(entry.changes) and "Good" not in str(entry.changes)
    # the person cannot complete themself
    assert tw.client("carol").put(done, {"outcome": "completed"}, format="json").status_code == 403


def test_a_course_without_validity_gives_a_certificate_that_never_expires(
    tw: TrainWorld,
) -> None:
    session = tw.session()
    tw.enrol(session, "carol")
    started(tw, session)
    row = tw.row(session, "carol")
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
    )
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/completion", {"outcome": "completed"}, format="json"
    )
    cert = Certificate.objects.get()
    assert cert.expires_on is None
    shown = tw.client("carol").get(f"{V}training/certificates").json()["results"][0]
    assert shown["status"] == "valid" and shown["days_left"] is None and not shown["expiring"]


def test_taking_the_completion_back_withdraws_the_certificate(tw: TrainWorld) -> None:
    session = tw.session(tw.course(validity_months=6))
    tw.enrol(session, "carol", "dina")
    started(tw, session)
    for name in ("carol", "dina"):
        row = tw.row(session, name)
        tw.client("bob").put(
            f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
        )
        tw.client("bob").put(
            f"{V}training/enrolments/{row.pk}/completion", {"outcome": "completed"}, format="json"
        )
    carol, dina = tw.row(session, "carol"), tw.row(session, "dina")
    tw.client("bob").put(
        f"{V}training/enrolments/{carol.pk}/completion", {"outcome": "not_completed"}, format="json"
    )
    assert Certificate.objects.get(enrolment=carol).status == "void"
    # marking the person absent afterwards withdraws it as well
    tw.client("bob").put(
        f"{V}training/enrolments/{dina.pk}/attendance", {"attendance": "absent"}, format="json"
    )
    assert Certificate.objects.get(enrolment=dina).status == "void"
    assert tw.row(session, "dina").outcome == ""
    # and a new completion restores the carol one
    tw.client("bob").put(
        f"{V}training/enrolments/{carol.pk}/completion", {"outcome": "completed"}, format="json"
    )
    assert Certificate.objects.get(enrolment=carol).status == "valid"
    assert Certificate.objects.count() == 2
    assert tw.client("carol").get(f"{V}training/certificates?status=void").json()["count"] == 0


def test_no_certificate_is_issued_while_the_feature_is_off(tw: TrainWorld) -> None:
    session = tw.session(tw.course(validity_months=6))
    tw.enrol(session, "carol")
    started(tw, session)
    row = tw.row(session, "carol")
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
    )
    module_services.set_feature("training.certificates", False, actor=SYSTEM_ACTOR)
    done = tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/completion", {"outcome": "completed"}, format="json"
    )
    assert done.status_code == 200 and done.json()["certificate"] is None
    assert not Certificate.objects.exists()
    assert tw.client("carol").get(f"{V}training/certificates").status_code == 403


def test_completing_a_session_closes_its_waiting_list(tw: TrainWorld) -> None:
    session = tw.session(capacity=1)
    tw.enrol(session, "carol", "dina")
    url = f"{V}training/sessions/{session.pk}/complete"
    assert tw.client("bob").post(url).status_code == 409  # not started
    started(tw, session)
    assert tw.client("dina").post(url).status_code == 404
    done = tw.client("bob").post(url)
    assert done.status_code == 200 and done.json()["status"] == "completed"
    assert tw.row(session, "dina").status == "cancelled"
    assert tw.row(session, "dina").cancel_reason == "session_completed"
    assert tw.row(session, "carol").status == "enrolled"
    assert tw.client("bob").post(url).status_code == 409
    # attendance can still be recorded for a completed session
    assert (
        tw.client("bob")
        .put(
            f"{V}training/enrolments/{tw.row(session, 'carol').pk}/attendance",
            {"attendance": "present"},
            format="json",
        )
        .status_code
        == 200
    )


def test_the_trainer_may_complete_the_session(tw: TrainWorld) -> None:
    session = tw.session(trainer_employee_id=str(tw.emp("fin").pk))
    started(tw, session)
    assert tw.client("fin").post(f"{V}training/sessions/{session.pk}/complete").status_code == 200


# --- certificate files --------------------------------------------------------------------------


def upload(tw: TrainWorld, who: str) -> Any:
    return tw.client(who).post(
        f"{V}files",
        {
            "file": SimpleUploadedFile("cert.pdf", PDF, "application/pdf"),
            "purpose": "training.certificate",
        },
        format="multipart",
    )


def certificate_of(tw: TrainWorld, name: str = "carol") -> Certificate:
    session = tw.session(tw.course(validity_months=12))
    tw.enrol(session, name)
    started(tw, session)
    row = tw.row(session, name)
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
    )
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/completion", {"outcome": "completed"}, format="json"
    )
    return Certificate.objects.get(employee=tw.emp(name))


def test_a_certificate_scan_is_attached_by_hr_and_read_by_the_person_and_managers_only(
    tw: TrainWorld,
) -> None:
    cert = certificate_of(tw)
    # the purpose belongs to HR: an employee cannot upload one, the Administrator neither
    assert upload(tw, "carol").status_code == 403
    assert upload(tw, "dan").status_code == 403
    sent = upload(tw, "bob")
    assert sent.status_code == 201, sent.content
    file_id = sent.json()["id"]
    url = f"{V}training/certificates/{cert.pk}/file"
    assert tw.client("carol").post(url, {"file_id": file_id}, format="json").status_code == 403
    assert tw.client("dan").post(url, {"file_id": file_id}, format="json").status_code == 404
    assert tw.client("bob").post(url, {"file_id": "x"}, format="json").status_code == 400
    ok = tw.client("bob").post(url, {"file_id": file_id}, format="json")
    assert ok.status_code == 200, ok.content
    assert [f["id"] for f in ok.json()["files"]] == [file_id]
    # who can open the file: the person, the manager above and HR; nobody else
    for who, code in (
        ("carol", 200),
        ("alice", 200),
        ("bob", 200),
        ("dina", 404),
        ("fin", 404),
        ("dan", 404),
    ):
        assert tw.client(who).get(f"{V}files/{file_id}").status_code == code, who
    listed = tw.client("carol").get(f"{V}training/certificates").json()["results"][0]
    assert [f["id"] for f in listed["files"]] == [file_id]
    # a second scan replaces the first
    second = upload(tw, "bob").json()["id"]
    tw.client("bob").post(url, {"file_id": second}, format="json")
    assert tw.client("carol").get(f"{V}files/{file_id}").status_code == 404
    # one cannot attach to a withdrawn certificate
    Certificate.objects.filter(pk=cert.pk).update(status="void")
    third = upload(tw, "bob").json()["id"]
    assert tw.client("bob").post(url, {"file_id": third}, format="json").status_code == 409


# --- who sees what ------------------------------------------------------------------------------


def test_enrolments_are_mine_my_teams_or_hrs(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol", "dina", "fin", "bob")

    def who_sees(who: str, scope: str = "") -> set[str]:
        suffix = f"?scope={scope}" if scope else ""
        found = tw.client(who).get(f"{V}training/enrolments{suffix}")
        assert found.status_code == 200, (who, scope, found.content)
        return {r["employee"]["name"] for r in found.json()["results"]}

    assert who_sees("dina") == {"Dina"}
    assert who_sees("fin") == {"Fin"}
    assert who_sees("alice") == set()  # Alice was not enrolled herself
    # the team is everybody below, through others as well
    assert who_sees("carol", "team") == {"Dina"}
    assert who_sees("alice", "team") == {"Carol", "Dina"}
    assert who_sees("dina", "team") == set()
    # HR sees the people in scope, never oneself in that capacity
    assert who_sees("bob", "all") == {"Carol", "Dina", "Fin"}
    assert who_sees("alice", "all") == {"Carol", "Dina"}
    # others have no "all"
    for who in ("carol", "dina", "fin", "dan"):
        assert tw.client(who).get(f"{V}training/enrolments?scope=all").status_code == 403, who
    assert tw.client("bob").get(f"{V}training/enrolments?scope=everyone").status_code == 400


def test_enrolment_filters_and_the_upcoming_and_history_split(tw: TrainWorld) -> None:
    course = tw.course()
    old, new = tw.session(course, start=-10), tw.session(course, start=14)
    tw.travel(old.starts_at - dt.timedelta(days=1))
    tw.enrol(old, "dina")
    tw.enrol(new, "dina")
    tw.travel(NOW)
    c = tw.client("dina")
    upcoming = c.get(f"{V}training/enrolments?when=upcoming").json()["results"]
    assert [r["session"]["id"] for r in upcoming] == [str(new.pk)]
    history = c.get(f"{V}training/enrolments?when=history").json()["results"]
    assert [r["session"]["id"] for r in history] == [str(old.pk)]
    assert c.get(f"{V}training/enrolments?session_id={new.pk}").json()["count"] == 1
    assert c.get(f"{V}training/enrolments?course_id={course.pk}").json()["count"] == 2
    assert c.get(f"{V}training/enrolments?status=waitlisted").json()["count"] == 0
    assert c.get(f"{V}training/enrolments?status=bogus").status_code == 400
    assert c.get(f"{V}training/enrolments?outcome=bogus").status_code == 400
    assert c.get(f"{V}training/enrolments?when=sometime").status_code == 400


def test_one_enrolment_is_visible_to_the_person_their_managers_and_hr_only(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "dina")
    row = tw.row(session, "dina")
    url = f"{V}training/enrolments/{row.pk}"
    for who in ("dina", "carol", "alice", "bob"):
        assert tw.client(who).get(url).status_code == 200, who
    for who in ("fin", "dan"):
        assert tw.client(who).get(url).status_code == 404, who
    events = tw.client("dina").get(url).json()["events"]
    assert [e["kind"] for e in events] == ["enrolled_by_hr"] and events[0]["by"]
    assert tw.client("dina").get(f"{V}training/enrolments/not-an-id").status_code == 404


def test_the_roster_is_for_hr_in_scope_and_the_trainer_only(tw: TrainWorld) -> None:
    session = tw.session(trainer_employee_id=str(tw.emp("fin").pk))
    tw.enrol(session, "carol", "dina", "fin")
    url = f"{V}training/sessions/{session.pk}/enrolments"

    def names(who: str) -> set[str]:
        return {r["employee"]["name"] for r in tw.client(who).get(url).json()["results"]}

    assert names("bob") == {"Carol", "Dina", "Fin"}
    assert names("alice") == {"Carol", "Dina"}  # only her department
    assert names("fin") == {"Carol", "Dina", "Fin"}  # the trainer needs the roster
    for who in ("carol", "dina", "dan"):
        assert tw.client(who).get(url).status_code == 404, who


def test_the_history_of_a_person_is_for_the_person_managers_and_hr(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "dina")
    url = f"{V}training/employees/{tw.emp('dina').pk}/history"
    for who in ("dina", "carol", "alice", "bob"):
        found = tw.client(who).get(url)
        assert found.status_code == 200, who
        assert len(found.json()["enrolments"]) == 1
    for who in ("fin", "dan"):
        assert tw.client(who).get(url).status_code == 404, who
    assert tw.client("dina").get(f"{V}training/employees/nope/history").status_code == 404


def test_the_administrator_sees_no_training_record(tw: TrainWorld) -> None:
    assert not [c for c in ADMINISTRATOR_BASELINE if c.startswith("training.")]
    session = tw.session()
    tw.enrol(session, "carol")
    c = tw.client("dan")
    assert c.get(f"{V}training/enrolments").json()["results"] == []
    for path in ("enrolments?scope=all", "certificates?scope=all", "requests?scope=all"):
        assert c.get(f"{V}training/{path}").status_code == 403, path
    assert c.get(f"{V}training/reports/summary").status_code == 403
    assert c.get(f"{V}training/reports/summary/export").status_code == 403


# --- the module gate ----------------------------------------------------------------------------


def test_everything_is_closed_while_the_module_is_off(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol")
    module_services.set_module("training", False, actor=SYSTEM_ACTOR)
    c = tw.client("bob")
    for path in ("courses", "sessions", "enrolments", "requests", "certificates"):
        assert c.get(f"{V}training/{path}").status_code == 403, path
    assert c.get(f"{V}training/reports/summary").status_code == 403
    assert tw.client("carol").get(f"{V}training/enrolments").status_code == 403
    from orgflow.common.errors import ModuleDisabled
    from orgflow.modules.training import catalogue, enrolments

    with pytest.raises(ModuleDisabled):
        catalogue.create_course({"title": "X", "duration_hours": "1"}, user=tw.user("bob"))
    with pytest.raises(ModuleDisabled):
        enrolments.enrol(session.pk, {"employee_ids": []}, user=tw.user("bob"))
    assert interface.history_of(tw.emp("carol").pk) == []
    assert interface.certificates_of(tw.emp("carol").pk) == []


def test_the_requests_feature_closes_only_requests(tw: TrainWorld) -> None:
    module_services.set_feature("training.requests", False, actor=SYSTEM_ACTOR)
    assert tw.client("dina").get(f"{V}training/requests").status_code == 403
    assert tw.client("dina").get(f"{V}training/courses").status_code == 200


# --- the enrolment history is append-only -------------------------------------------------------


def test_the_history_of_an_enrolment_cannot_be_edited_by_the_runtime_role(tw: TrainWorld) -> None:
    from django.conf import settings
    from django.db import connection

    session = tw.session()
    tw.enrol(session, "carol")
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT privilege_type FROM information_schema.role_table_grants "
            "WHERE table_name = 'training_enrolmentevent' AND grantee = %s",
            [settings.ORGFLOW_DB_APP_ROLE],
        )
        granted = {r[0] for r in cursor.fetchall()}
    assert {"SELECT", "INSERT"} <= granted
    assert not granted & {"UPDATE", "DELETE", "TRUNCATE"}


def test_a_person_has_one_live_enrolment_per_session_in_the_database(tw: TrainWorld) -> None:
    session = tw.session()
    tw.enrol(session, "carol")
    with pytest.raises(IntegrityError), transaction.atomic():
        Enrolment.objects.create(
            session=session, employee=tw.emp("carol"), status="enrolled", queued_at=NOW
        )


# --- declarations -------------------------------------------------------------------------------


def test_the_permissions_are_declared_with_the_right_shape() -> None:
    registry = current().registry
    codes = ("training.catalogue.manage", "training.enrolment.manage", "training.report.view")
    found = {code: registry.permission(code)[1] for code in codes}
    assert all(p.label and p.description for p in found.values())
    assert not any(p.sensitive for p in found.values())
    assert "training.catalogue.manage" in ORGANIZATION_ONLY
    assert "training.enrolment.manage" not in ORGANIZATION_ONLY
    assert "training.report.view" not in ORGANIZATION_ONLY
    module = registry.get("training")
    assert [f.key for f in module.features] == ["catalogue", "requests", "certificates"]
    assert module.requires == ("people",) and "calendar" in module.optional
    assert module.consumes["approvals"] == ("training.request",)
    assert module.consumes["files"] == ("training.certificate",)


def test_the_interface_gives_a_persons_history_as_plain_data(tw: TrainWorld) -> None:
    session = tw.session(tw.course(validity_months=12))
    tw.enrol(session, "carol")
    started(tw, session)
    row = tw.row(session, "carol")
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/attendance", {"attendance": "present"}, format="json"
    )
    tw.client("bob").put(
        f"{V}training/enrolments/{row.pk}/completion", {"outcome": "completed"}, format="json"
    )
    history = interface.history_of(tw.emp("carol").pk)
    assert [(h["course"], h["outcome"], str(h["hours"])) for h in history] == [
        ("Fire safety", "completed", "3.00")
    ]
    certs = interface.certificates_of(tw.emp("carol").pk)
    assert [(c["course"], c["status"]) for c in certs] == [("Fire safety", "valid")]
    assert interface.history_of(tw.emp("dina").pk) == []
    Certificate.objects.update(status="void")
    assert interface.certificates_of(tw.emp("carol").pk) == []
    assert Course.objects.count() == 1
