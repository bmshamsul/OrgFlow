"""Two people cannot take the last seat, and the services work as the application's database role,
which can only add rows to the history of an enrolment (migration training.0001)."""

import datetime as dt
import threading
from typing import Any

import pytest
from django.db import connection, connections

from orgflow.modules.training import catalogue, enrolments, reminders
from orgflow.modules.training.models import Certificate, Enrolment, EnrolmentEvent
from tests.train_world import TrainWorld

pytestmark = pytest.mark.django_db(transaction=True)


def in_thread(work: Any, *, role: str | None = None) -> Any:
    out: list[Any] = []

    def go() -> None:
        try:
            if role is not None:
                wrapper = connections["default"]
                wrapper.settings_dict = {**wrapper.settings_dict, "USER": role}
            out.append(work())
        except Exception as exc:  # noqa: BLE001
            out.append(exc)
        finally:
            connection.close()

    thread = threading.Thread(target=go)
    thread.start()
    thread.join()
    if isinstance(out[0], Exception):
        raise out[0]
    return out[0]


def test_two_people_enrolling_at_once_never_share_the_last_seat(tw: TrainWorld) -> None:
    session = tw.session(capacity=1)
    bob = tw.user("bob")
    barrier = threading.Barrier(2)
    results: list[Any] = []

    def enrol(name: str) -> None:
        try:
            barrier.wait(timeout=10)
            enrolments.enrol(session.pk, {"employee_ids": [str(tw.emp(name).pk)]}, user=bob)
            results.append(name)
        finally:
            connection.close()

    threads = [threading.Thread(target=enrol, args=(n,)) for n in ("carol", "dina")]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert len(results) == 2
    states = sorted(Enrolment.objects.filter(session=session).values_list("status", flat=True))
    assert states == ["enrolled", "waitlisted"]


def test_the_services_work_as_the_runtime_role(tw: TrainWorld, settings: Any) -> None:
    role = settings.ORGFLOW_DB_APP_ROLE
    course = tw.course(validity_months=12)
    session = tw.session(course, start=1, capacity=1)
    bob, carol = tw.user("bob"), tw.user("carol")

    def enrol_and_cancel() -> None:
        enrolments.enrol(
            session.pk,
            {"employee_ids": [str(tw.emp(n).pk) for n in ("carol", "dina")]},
            user=bob,
        )
        row = tw.row(session, "carol")
        enrolments.cancel(row.pk, user=carol)  # frees the seat: Dina is promoted
        assert tw.row(session, "dina").status == "enrolled"
        assert reminders.send_session_reminders() == 1

    in_thread(enrol_and_cancel, role=role)
    assert [e.kind for e in EnrolmentEvent.objects.filter(enrolment__employee=tw.emp("dina"))] == [
        "waitlisted",
        "promoted",
    ]

    started = session.starts_at + dt.timedelta(hours=1)
    tw.travel(started)

    def attend_and_complete() -> None:
        row = tw.row(session, "dina")
        enrolments.record_attendance(row.pk, {"attendance": "present"}, user=bob)
        enrolments.record_completion(row.pk, {"outcome": "completed", "score": "90"}, user=bob)
        enrolments.record_completion(row.pk, {"outcome": "not_completed"}, user=bob)
        enrolments.record_completion(row.pk, {"outcome": "completed"}, user=bob)
        catalogue.complete_session(session.pk, user=bob)
        assert reminders.check_certificates() == 0

    in_thread(attend_and_complete, role=role)
    assert Certificate.objects.get().status == "valid"
    kinds = [e.kind for e in EnrolmentEvent.objects.filter(enrolment__employee=tw.emp("dina"))]
    assert kinds == ["waitlisted", "promoted", "attendance", "outcome", "outcome", "outcome"]
