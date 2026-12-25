"""An interview is kept on its interviewers' calendars: one read-only event per interview that is
made, moved and removed with it, and never tells anybody a second time."""

import datetime as dt
from typing import Any

import pytest
from django.core.cache import cache

from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.calendar import interface as calendar_interface
from orgflow.modules.calendar.models import Event, Invitation
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.recruitment import candidates
from tests.recr_world import RecruitWorld, V
from tests.test_recruitment import add_candidate, schedule

pytestmark = pytest.mark.django_db
RANGE = "from=2031-03-01&to=2031-03-31"


@pytest.fixture(autouse=True)
def _calendar_on() -> None:
    cache.clear()
    module_services.set_module("calendar", True, actor=SYSTEM_ACTOR)


def feed(rw: RecruitWorld, who: str) -> list[dict[str, Any]]:
    found = rw.client(who).get(f"{V}calendar/events?{RANGE}&sources=events")
    assert found.status_code == 200, found.content
    rows: list[dict[str, Any]] = found.json()["events"]
    return rows


def scheduled(rw: RecruitWorld, *who: str) -> dict[str, Any]:
    candidate = add_candidate(rw, rw.opening())
    return schedule(rw, candidate, *who)


def test_scheduling_puts_one_event_on_the_interviewers_calendars(rw: RecruitWorld) -> None:
    interview = scheduled(rw, "carol", "dina")
    event = Event.objects.get()
    assert (event.source_module, event.source_key) == (
        "recruitment",
        f"interview:{interview['id']}",
    )
    assert event.title == "Interview: Karim Uddin for Backend Engineer"
    assert event.location == "Room 2"
    assert event.source_link == f"/recruitment/interviews/{interview['id']}"
    assert event.source_link in event.description and "Karim Uddin" in event.description
    assert (event.end - event.start).total_seconds() == 45 * 60
    assert event.organizer_id == rw.user("bob").pk
    assert {i.invitee_id for i in event.invitations.all()} == {
        rw.user("carol").pk,
        rw.user("dina").pk,
    }
    for who in ("carol", "dina", "bob"):
        rows = feed(rw, who)
        assert [r["title"] for r in rows] == ["Interview: Karim Uddin for Backend Engineer"], who
        assert rows[0]["source"] == {"module": "recruitment", "link": event.source_link}
    assert feed(rw, "alice") == []  # somebody who is not on it never sees it


def test_the_event_is_read_only_in_the_calendar(rw: RecruitWorld) -> None:
    scheduled(rw, "carol")
    event = Event.objects.get()
    carol, bob = rw.client("carol"), rw.client("bob")
    detail = carol.get(f"{V}calendar/events/{event.pk}").json()
    assert detail["can_edit"] is False and detail["can_invite"] is False
    assert detail["source"]["module"] == "recruitment"
    for client in (carol, bob):
        url = f"{V}calendar/events/{event.pk}"
        assert client.patch(url, {"title": "Mine"}, format="json").status_code == 403
        assert client.delete(url).status_code == 403
        invite = client.post(
            f"{url}/invitees", {"user_ids": [str(rw.user("alice").pk)]}, format="json"
        )
        assert invite.status_code in (403, 404)
    event.refresh_from_db()
    assert event.title.startswith("Interview:")
    # The invited person may still answer.
    answer = carol.post(
        f"{V}calendar/events/{event.pk}/respond", {"response": "accepted"}, format="json"
    )
    assert answer.status_code == 200, answer.content


def test_nobody_is_told_twice(rw: RecruitWorld) -> None:
    scheduled(rw, "carol", "dina")
    kinds = sorted(Notification.objects.values_list("kind", flat=True))
    assert kinds == ["recruitment.interview", "recruitment.interview"]
    interview = Notification.objects.filter(kind="recruitment.interview").first()
    assert interview is not None and interview.link.startswith("/recruitment/interviews/")


def test_changing_the_interview_changes_the_same_event(rw: RecruitWorld) -> None:
    interview = scheduled(rw, "carol", "dina")
    url = f"{V}recruitment/interviews/{interview['id']}"
    changed = rw.client("bob").patch(
        url,
        {
            "scheduled_at": "2031-03-12T14:30:00+06:00",
            "duration_minutes": 60,
            "place": "Room 9",
            "interviewer_ids": [str(rw.user("carol").pk)],
        },
        format="json",
    )
    assert changed.status_code == 200, changed.content
    event = Event.objects.get()
    assert event.location == "Room 9" and "Room 9" in event.description
    assert event.start.isoformat() == "2031-03-12T08:30:00+00:00"
    assert (event.end - event.start).total_seconds() == 3600
    assert [i.invitee_id for i in event.invitations.all()] == [rw.user("carol").pk]
    assert feed(rw, "dina") == []
    # An interviewer added later gets it too.
    rw.client("bob").patch(
        url,
        {"interviewer_ids": [str(rw.user("carol").pk), str(rw.user("dina").pk)]},
        format="json",
    )
    assert Event.objects.count() == 1 and Invitation.objects.count() == 2
    assert len(feed(rw, "dina")) == 1


def test_cancelling_removes_the_event(rw: RecruitWorld) -> None:
    interview = scheduled(rw, "carol")
    assert (
        rw.client("bob").delete(f"{V}recruitment/interviews/{interview['id']}").status_code == 200
    )
    assert Event.objects.count() == 0 and Invitation.objects.count() == 0
    assert feed(rw, "carol") == []


def test_the_event_is_in_the_calendar_export(rw: RecruitWorld) -> None:
    scheduled(rw, "carol")
    found = rw.client("carol").get(f"{V}calendar/export.ics?{RANGE}")
    text = found.content.decode()
    assert "SUMMARY:Interview: Karim Uddin for Backend Engineer" in text
    assert "LOCATION:Room 2" in text and "/recruitment/interviews/" in text


def test_nothing_happens_while_calendar_is_off_and_a_removal_still_works(rw: RecruitWorld) -> None:
    first = scheduled(rw, "carol")
    module_services.set_module("calendar", False, actor=SYSTEM_ACTOR)
    other = add_candidate(rw, rw.opening(title="Other"), name="Other", email="o@example.invalid")
    made = schedule(rw, other, "dina")  # still schedules; no event, no error
    assert Event.objects.count() == 1
    assert rw.client("bob").delete(f"{V}recruitment/interviews/{first['id']}").status_code == 200
    assert Event.objects.count() == 0  # the cancelled one does not wait for Calendar to return
    assert made["id"]


def test_the_retention_job_removes_the_event_with_the_candidate_name(rw: RecruitWorld) -> None:
    interview = scheduled(rw, "carol")
    candidate = candidates.get_candidate(interview["candidate"]["id"])
    assert candidate is not None
    candidate.closed_at = dt.datetime(2029, 1, 1, tzinfo=dt.UTC)
    candidate.save()
    assert candidates.remove_expired() == 1
    assert Event.objects.count() == 0


def test_the_calendar_interface_is_idempotent_and_checks_its_input(rw: RecruitWorld) -> None:
    bob = rw.user("bob")
    when = dt.datetime(2031, 3, 10, 9, tzinfo=dt.UTC)
    for _ in range(2):
        assert calendar_interface.upsert_module_event(
            "recruitment",
            "x:1",
            organizer=bob,
            title="T",
            start=when,
            end=when,
            link="//evil.example",
            attendee_user_ids=[rw.user("carol").pk],
        )
    event = Event.objects.get(source_key="x:1")
    assert event.source_link == ""  # only an in-app path is kept
    assert Event.objects.count() == 1 and event.invitations.count() == 1
    with pytest.raises(ValueError):
        calendar_interface.upsert_module_event(
            "nothing", "x", organizer=bob, title="T", start=when, end=when
        )
    assert calendar_interface.remove_module_event("recruitment", "x:1") is True
    assert calendar_interface.remove_module_event("recruitment", "x:1") is False
