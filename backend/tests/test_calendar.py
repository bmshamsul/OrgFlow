"""Calendar: repetition across month ends and time zones, rights, visibility, invitations,
reminders (once per occurrence), what Leave and Tasks put on it, the ICS export and its escaping."""

import datetime as dt
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from django.db import connection
from django.test.utils import CaptureQueriesContext

from orgflow.common import clock
from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
    ValidationFailed,
)
from orgflow.modules.approvals import services as approvals
from orgflow.modules.audit.interface import SYSTEM_ACTOR
from orgflow.modules.audit.models import AuditEntry
from orgflow.modules.calendar import jobs, recurrence, services
from orgflow.modules.calendar.models import Event, Invitation, ReminderSent
from orgflow.modules.leave import services as leave
from orgflow.modules.modules import services as module_services
from orgflow.modules.notifications.models import Notification
from orgflow.modules.organization import interface as org
from orgflow.modules.tasks import services as task_services
from tests.comm_world import CommWorld, V

pytestmark = pytest.mark.django_db
CREATE = "calendar.event.create"
ORG = "calendar.organization.manage"
DEPT = "calendar.department.manage"
DHAKA, KOLKATA, UTC = ZoneInfo("Asia/Dhaka"), ZoneInfo("Asia/Kolkata"), ZoneInfo("UTC")


def local(day: str, time: str, zone: ZoneInfo = UTC) -> dt.datetime:
    return dt.datetime.fromisoformat(f"{day}T{time}").replace(tzinfo=zone).astimezone(dt.UTC)


def expand(
    start: dt.datetime,
    end: dt.datetime,
    kind: str,
    window: tuple[str, str],
    *,
    until: str | None = None,
    zone: ZoneInfo = UTC,
    all_day: bool = False,
) -> list[str]:
    found = recurrence.occurrences(
        start,
        end,
        kind=kind,
        until=dt.date.fromisoformat(until) if until else None,
        window_start=local(window[0], "00:00", zone),
        window_end=local(window[1], "00:00", zone),
        zone=zone,
        all_day=all_day,
    )
    return [s.astimezone(zone).strftime("%Y-%m-%d %H:%M") for s, _ in found]


# --- repetition (pure) --------------------------------------------------------------------------


def test_a_single_event_appears_when_it_overlaps_the_window() -> None:
    start, end = local("2031-03-10", "09:00"), local("2031-03-10", "10:00")
    assert expand(start, end, "none", ("2031-03-10", "2031-03-11")) == ["2031-03-10 09:00"]
    assert expand(start, end, "none", ("2031-03-11", "2031-03-12")) == []
    assert expand(start, end, "none", ("2031-03-09", "2031-03-10")) == []
    long_end = local("2031-03-14", "09:00")
    assert expand(start, long_end, "none", ("2031-03-12", "2031-03-13")) == ["2031-03-10 09:00"]


def test_daily_weekly_and_monthly_keep_the_local_time() -> None:
    start, end = local("2031-03-03", "09:30", DHAKA), local("2031-03-03", "10:00", DHAKA)
    assert expand(start, end, "daily", ("2031-03-03", "2031-03-06"), zone=DHAKA) == [
        "2031-03-03 09:30",
        "2031-03-04 09:30",
        "2031-03-05 09:30",
    ]
    assert expand(start, end, "weekly", ("2031-03-01", "2031-04-01"), zone=DHAKA) == [
        "2031-03-03 09:30",
        "2031-03-10 09:30",
        "2031-03-17 09:30",
        "2031-03-24 09:30",
        "2031-03-31 09:30",
    ]
    assert expand(start, end, "monthly", ("2031-03-01", "2031-06-30"), zone=DHAKA) == [
        "2031-03-03 09:30",
        "2031-04-03 09:30",
        "2031-05-03 09:30",
        "2031-06-03 09:30",
    ]


def test_a_monthly_event_on_the_31st_falls_on_the_last_day_of_shorter_months() -> None:
    start, end = local("2031-01-31", "12:00"), local("2031-01-31", "13:00")
    assert expand(start, end, "monthly", ("2031-01-01", "2031-06-01")) == [
        "2031-01-31 12:00",
        "2031-02-28 12:00",
        "2031-03-31 12:00",
        "2031-04-30 12:00",
        "2031-05-31 12:00",
    ]
    leap = expand(
        local("2031-12-31", "12:00"),
        local("2031-12-31", "13:00"),
        "monthly",
        ("2032-01-01", "2032-04-01"),
    )
    assert leap == [
        "2032-01-31 12:00",
        "2032-02-29 12:00",
        "2032-03-31 12:00",
    ]  # 2032 is a leap year
    thirtieth = expand(
        local("2031-01-30", "08:00"),
        local("2031-01-30", "09:00"),
        "monthly",
        ("2031-02-01", "2031-04-01"),
    )
    assert thirtieth == ["2031-02-28 08:00", "2031-03-30 08:00"]  # March is not stuck on the 28th


def test_a_year_end_week_rolls_over() -> None:
    start, end = local("2031-12-29", "08:00"), local("2031-12-29", "09:00")
    assert expand(start, end, "weekly", ("2031-12-20", "2032-01-20")) == [
        "2031-12-29 08:00",
        "2032-01-05 08:00",
        "2032-01-12 08:00",
        "2032-01-19 08:00",
    ]


def test_until_is_the_last_day_an_occurrence_may_start_on() -> None:
    start, end = local("2031-03-03", "09:00"), local("2031-03-03", "10:00")
    found = expand(start, end, "daily", ("2031-03-01", "2031-03-31"), until="2031-03-05")
    assert found == ["2031-03-03 09:00", "2031-03-04 09:00", "2031-03-05 09:00"]
    assert expand(start, end, "daily", ("2031-03-10", "2031-03-31"), until="2031-03-05") == []


def test_time_zones_without_summer_time_keep_their_offset() -> None:
    # 09:00 in Kolkata is 03:30 UTC; the same wall clock on every occurrence.
    start, end = local("2031-03-03", "09:00", KOLKATA), local("2031-03-03", "10:00", KOLKATA)
    found = recurrence.occurrences(
        start,
        end,
        kind="weekly",
        until=None,
        window_start=local("2031-03-01", "00:00"),
        window_end=local("2031-03-20", "00:00"),
        zone=KOLKATA,
    )
    assert [s.strftime("%Y-%m-%d %H:%M") for s, _ in found] == [
        "2031-03-03 03:30",
        "2031-03-10 03:30",
        "2031-03-17 03:30",
    ]
    assert all(e - s == dt.timedelta(hours=1) for s, e in found)


def test_an_event_across_local_midnight_belongs_to_the_local_day_it_starts() -> None:
    start, end = local("2031-03-03", "23:30", DHAKA), local("2031-03-04", "00:30", DHAKA)
    assert start.strftime("%H:%M") == "17:30"  # the UTC time of 23:30 in Dhaka
    assert expand(start, end, "daily", ("2031-03-03", "2031-03-05"), zone=DHAKA) == [
        "2031-03-03 23:30",
        "2031-03-04 23:30",
    ]


def test_all_day_events_span_whole_local_days() -> None:
    start, end = (
        local("2031-03-03", "00:00", DHAKA),
        local("2031-03-05", "00:00", DHAKA),
    )  # 3rd and 4th
    found = recurrence.occurrences(
        start,
        end,
        kind="weekly",
        until=None,
        window_start=local("2031-03-01", "00:00", DHAKA),
        window_end=local("2031-03-12", "00:00", DHAKA),
        zone=DHAKA,
        all_day=True,
    )
    assert [(s.astimezone(DHAKA).day, e.astimezone(DHAKA).day) for s, e in found] == [
        (3, 5),
        (10, 12),
    ]
    # An occurrence still running at the start of the window is included.
    mid = recurrence.occurrences(
        start,
        end,
        kind="none",
        until=None,
        window_start=local("2031-03-04", "00:00", DHAKA),
        window_end=local("2031-03-06", "00:00", DHAKA),
        zone=DHAKA,
        all_day=True,
    )
    assert len(mid) == 1


def test_a_far_window_matches_stepping_from_the_start() -> None:
    start, end = local("2030-01-31", "09:00"), local("2030-01-31", "09:30")
    for kind in ("daily", "weekly", "monthly"):
        far = expand(start, end, kind, ("2031-03-01", "2031-04-01"))
        everything = expand(start, end, kind, ("2030-01-01", "2031-04-01"))
        assert far == [o for o in everything if "2031-03-01" <= o[:10] < "2031-04-01"], kind
    assert (
        len(expand(start, end, "daily", ("2030-01-01", "2040-01-01"))) == recurrence.MAX_OCCURRENCES
    )


# --- rights and input ---------------------------------------------------------------------------


def make(cw: CommWorld, who: str = "alice", **extra: Any) -> Event:
    cw.grant(who, (CREATE, "own"))
    data = {
        "title": "Review",
        "start": "2031-03-10T09:00:00Z",
        "end": "2031-03-10T10:00:00Z",
        **extra,
    }
    return services.create(cw.user(who), data)


def test_each_calendar_has_its_own_right(cw: CommWorld) -> None:
    data = {"title": "X", "start": "2031-03-10T09:00:00Z", "end": "2031-03-10T10:00:00Z"}
    with pytest.raises(PermissionDenied):
        services.create(cw.user("alice"), data)
    assert make(cw).calendar.kind == "personal"
    with pytest.raises(PermissionDenied):  # the personal right is not the organization right
        services.create(cw.user("alice"), {**data, "calendar": "organization"})
    cw.grant("bob", (ORG, "organization"))
    assert (
        services.create(cw.user("bob"), {**data, "calendar": "organization"}).calendar.kind
        == "organization"
    )
    with pytest.raises(PermissionDenied):  # organization right does not give personal events
        services.create(cw.user("bob"), data)
    cw.grant("dina", (DEPT, "organization"))  # every department
    org_wide = services.create(
        cw.user("dina"),
        {**data, "calendar": "department", "department_id": str(cw.dept("Finance").pk)},
    )
    assert services.get(cw.user("dina"), org_wide.pk).pk == org_wide.pk  # and sees what it made
    cw.grant("alice", (DEPT, "department"))  # Engineering and below
    ok = services.create(
        cw.user("alice"),
        {**data, "calendar": "department", "department_id": str(cw.dept("Backend").pk)},
    )
    assert ok.calendar.department_id == cw.dept("Backend").pk
    with pytest.raises(PermissionDenied):
        services.create(
            cw.user("alice"),
            {**data, "calendar": "department", "department_id": str(cw.dept("Finance").pk)},
        )
    with pytest.raises(ValidationFailed):
        services.create(cw.user("alice"), {**data, "calendar": "department"})


@pytest.mark.parametrize(
    "bad",
    [
        {"title": ""},
        {"title": "x" * 201},
        {"end": "2031-03-10T08:00:00Z"},
        {"start": "2031-03-10T09:00:00"},  # no time zone
        {"start": "soon"},
        {"end": "2031-04-20T09:00:00Z"},  # longer than 31 days
        {"all_day": True, "start_date": "2031-03-12", "end_date": "2031-03-10"},
        {"recurrence": {"kind": "yearly"}},
        {"recurrence": {"kind": "weekly", "until": "2031-03-01"}},
        {"recurrence": {"kind": "weekly", "until": "2045-01-01"}},
        {"reminder_minutes": -1},
        {"reminder_minutes": 20000},
        {"reminder_minutes": "soon"},
        {"description": "x" * 4001},
        {"location": "line\nbreak"},
    ],
)
def test_bad_events_are_refused(cw: CommWorld, bad: dict[str, Any]) -> None:
    with pytest.raises(ValidationFailed):
        make(cw, **bad)


def test_an_all_day_event_is_stored_as_whole_local_days(cw: CommWorld) -> None:
    org.update_organization({"timezone": "Asia/Dhaka"})
    event = make(
        cw, all_day=True, start_date="2031-03-10", end_date="2031-03-11", start=None, end=None
    )
    assert event.start == local("2031-03-10", "00:00", DHAKA)
    assert event.end == local("2031-03-12", "00:00", DHAKA)  # the end is the start of the day after
    body = cw.client("alice").get(f"{V}calendar/events/{event.pk}").json()
    assert (body["start_date"], body["end_date"], body["all_day"]) == (
        "2031-03-10",
        "2031-03-11",
        True,
    )
    assert body["time_zone"] == "Asia/Dhaka"


def test_changing_and_deleting_follow_the_right_and_are_audited(cw: CommWorld) -> None:
    event = make(cw)
    changed = services.update(
        cw.user("alice"), event.pk, {"title": "Review 2", "reminder_minutes": 30}
    )
    assert (changed.title, changed.reminder_minutes) == ("Review 2", 30)
    cw.grant("bob", (CREATE, "own"))
    with pytest.raises(NotFound):  # a personal event is not visible to others
        services.update(cw.user("bob"), event.pk, {"title": "Mine"})
    assert AuditEntry.objects.filter(action="event.update", entity_id=str(event.pk)).exists()
    services.delete(cw.user("alice"), event.pk)
    assert not Event.objects.filter(pk=event.pk).exists()
    assert AuditEntry.objects.filter(action="event.delete", entity_id=str(event.pk)).exists()
    org_event = services.create(
        _grant(cw, "bob", (ORG, "organization")),
        {
            "title": "All",
            "calendar": "organization",
            "start": "2031-03-12T09:00:00Z",
            "end": "2031-03-12T10:00:00Z",
        },
    )
    with pytest.raises(PermissionDenied):  # visible to all, changed only by the organization right
        services.update(cw.user("alice"), org_event.pk, {"title": "Hijack"})
    assert (
        services.update(cw.user("bob"), org_event.pk, {"title": "All hands"}).title == "All hands"
    )


def _grant(cw: CommWorld, who: str, *grants: tuple[str, str]) -> Any:
    cw.grant(who, *grants)
    return cw.user(who)


def test_a_repeating_event_can_be_changed_to_stop_repeating(cw: CommWorld) -> None:
    event = make(cw, recurrence={"kind": "daily", "until": "2031-03-20"})
    assert (event.recurrence, event.recurrence_until) == ("daily", dt.date(2031, 3, 20))
    changed = services.update(cw.user("alice"), event.pk, {"recurrence": {"kind": "none"}})
    assert (changed.recurrence, changed.recurrence_until) == ("none", None)
    again = services.update(
        cw.user("alice"), event.pk, {"start": "2031-03-11T09:00:00Z", "end": "2031-03-11T10:00:00Z"}
    )
    assert again.start == local("2031-03-11", "09:00")


# --- who sees which event -----------------------------------------------------------------------


def test_visibility_of_personal_organization_and_department_calendars(cw: CommWorld) -> None:
    personal = make(cw, "alice", title="Dentist")
    shared = services.create(
        _grant(cw, "bob", (ORG, "organization")),
        {
            "title": "Holiday party",
            "calendar": "organization",
            "start": "2031-03-10T09:00:00Z",
            "end": "2031-03-10T10:00:00Z",
        },
    )
    cw.grant("alice", (DEPT, "department"))
    engineering = services.create(
        cw.user("alice"),
        {
            "title": "Eng sync",
            "calendar": "department",
            "department_id": str(cw.dept("Engineering").pk),
            "start": "2031-03-10T11:00:00Z",
            "end": "2031-03-10T12:00:00Z",
        },
    )
    seen = {
        who: {
            r["title"]
            for r in cw.client(who)
            .get(f"{V}calendar/events?from=2031-03-10&to=2031-03-10")
            .json()["events"]
        }
        for who in ("alice", "bob", "carol", "dina", "fin", "dan")
    }
    assert seen["alice"] == {"Dentist", "Holiday party", "Eng sync"}
    assert (
        seen["carol"] == seen["dina"] == {"Holiday party", "Eng sync"}
    )  # sub-departments belong to it
    assert seen["bob"] == seen["fin"] == seen["dan"] == {"Holiday party"}  # not the Administrator's
    assert cw.client("dan").get(f"{V}calendar/events/{personal.pk}").status_code == 404
    assert cw.client("fin").get(f"{V}calendar/events/{engineering.pk}").status_code == 404
    assert cw.client("fin").get(f"{V}calendar/events/{shared.pk}").status_code == 200


def test_an_invited_person_sees_the_event(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    event = make(cw, "alice", title="Private lunch", invitee_ids=[str(cw.user("carol").pk)])
    assert cw.client("carol").get(f"{V}calendar/events/{event.pk}").status_code == 200
    assert cw.client("dina").get(f"{V}calendar/events/{event.pk}").status_code == 404
    body = cw.client("carol").get(f"{V}calendar/events/{event.pk}").json()
    assert body["can_edit"] is False and body["my_response"] == "pending"
    assert [i["name"] for i in body["invitees"]] == ["Carol"]
    assert (
        cw.client("dina").get(f"{V}calendar/events?from=2031-03-10&to=2031-03-10").json()["events"]
        == []
    )


def test_the_range_is_checked(cw: CommWorld) -> None:
    client = cw.client("alice")
    for query in (
        "",
        "from=2031-03-01",
        "from=2031-03-05&to=2031-03-01",
        "from=2031-03-01&to=2031-06-01",
        "from=x&to=2031-03-01",
        "from=2031-03-01&to=2031-03-02&sources=weather",
        "from=2031-03-01&to=2031-03-02&extra=1",
    ):
        assert client.get(f"{V}calendar/events?{query}").status_code == 400, query
    assert (
        client.get(f"{V}calendar/events?from=2031-03-01&to=2031-04-30").status_code == 200
    )  # 61 days


def test_a_repeating_event_is_listed_for_each_occurrence_in_the_range(cw: CommWorld) -> None:
    make(cw, recurrence={"kind": "weekly", "until": "2031-03-31"})
    rows = (
        cw.client("alice").get(f"{V}calendar/events?from=2031-03-01&to=2031-04-15").json()["events"]
    )
    assert [r["start"][:10] for r in rows] == [
        "2031-03-10",
        "2031-03-17",
        "2031-03-24",
        "2031-03-31",
    ]
    assert len({r["id"] for r in rows}) == 1


# --- invitations --------------------------------------------------------------------------------


def test_a_repeating_event_stays_in_the_invitations_while_occurrences_remain(cw: CommWorld) -> None:
    """The first occurrence is long past, the series is not: the invitation is still waiting for an
    answer. A single event, or a series whose last day has passed, drops out."""
    cw.grant("alice", (CREATE, "own"), ("people.employee.view", "organization"))
    carol = cw.user("carol")
    now = clock.now()  # the world's clock is fixed
    today = now.astimezone(services.zone()).date()
    past = now - dt.timedelta(days=30)

    def invite(title: str, repeat: str, until: dt.date | None) -> None:
        event = make(cw, "alice", title=title, invitee_ids=[str(carol.pk)])
        Event.objects.filter(pk=event.pk).update(
            start=past, end=past + dt.timedelta(hours=1), recurrence=repeat, recurrence_until=until
        )

    invite("Single and over", "none", None)
    invite("Weekly with no end", "weekly", None)
    invite("Weekly until next month", "weekly", today + dt.timedelta(days=30))
    invite("Weekly that ended", "weekly", today - dt.timedelta(days=7))
    rows = cw.client("carol").get(f"{V}calendar/invitations").json()["results"]
    assert sorted(r["title"] for r in rows) == ["Weekly until next month", "Weekly with no end"]


def test_invitations_are_answered_and_the_organizer_sees_the_answers(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    event = make(cw, "alice", invitee_ids=[str(cw.user("carol").pk), str(cw.user("dina").pk)])
    assert set(
        Notification.objects.filter(kind="calendar.invited").values_list(
            "recipient__email", flat=True
        )
    ) == {"carol@example.invalid", "dina@example.invalid"}
    carol = cw.client("carol")
    assert carol.get(f"{V}calendar/invitations").json()["count"] == 1
    answered = carol.post(
        f"{V}calendar/events/{event.pk}/respond", {"response": "accepted"}, format="json"
    )
    assert answered.status_code == 200 and answered.json()["my_response"] == "accepted"
    cw.client("dina").post(
        f"{V}calendar/events/{event.pk}/respond", {"response": "tentative"}, format="json"
    )
    seen = cw.client("alice").get(f"{V}calendar/events/{event.pk}").json()["invitees"]
    assert {i["name"]: i["response"] for i in seen} == {"Carol": "accepted", "Dina": "tentative"}
    assert carol.get(f"{V}calendar/invitations?response=pending").json()["count"] == 0
    assert carol.get(f"{V}calendar/invitations?response=accepted").json()["count"] == 1
    assert carol.get(f"{V}calendar/invitations?response=maybe").status_code == 400
    assert (
        carol.post(
            f"{V}calendar/events/{event.pk}/respond", {"response": "later"}, format="json"
        ).status_code
        == 400
    )
    with pytest.raises(StateInvalid):  # the organizer is not an invitee
        services.respond(cw.user("alice"), event.pk, {"response": "accepted"})


def test_only_people_in_the_directory_can_be_invited(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "reports"))  # Carol and Dina

    def ids(*names: str) -> list[str]:
        return [str(cw.user(n).pk) for n in names]

    assert make(cw, "alice", invitee_ids=ids("carol"))
    for bad in (ids("bob"), ids("alice"), ["nope"], ids("dan"), ids("carol", "bob")):
        with pytest.raises(ValidationFailed):
            make(cw, "alice", invitee_ids=bad)
    assert {u["name"] for u in cw.client("alice").get(f"{V}calendar/people").json()["results"]} == {
        "Carol",
        "Dina",
    }


def test_inviting_later_and_withdrawing(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    event = make(cw, "alice")
    client = cw.client("alice")
    added = client.post(
        f"{V}calendar/events/{event.pk}/invitees",
        {"user_ids": [str(cw.user("carol").pk)]},
        format="json",
    )
    assert added.status_code == 200 and [i["name"] for i in added.json()["invitees"]] == ["Carol"]
    client.post(
        f"{V}calendar/events/{event.pk}/invitees",
        {"user_ids": [str(cw.user("carol").pk)]},
        format="json",
    )
    assert Invitation.objects.filter(event=event).count() == 1  # once
    assert (
        cw.client("carol")
        .post(
            f"{V}calendar/events/{event.pk}/invitees",
            {"user_ids": [str(cw.user("dina").pk)]},
            format="json",
        )
        .status_code
        == 403
    )
    assert (
        client.delete(f"{V}calendar/events/{event.pk}/invitees/{cw.user('carol').pk}").status_code
        == 204
    )
    assert (
        client.delete(f"{V}calendar/events/{event.pk}/invitees/{cw.user('carol').pk}").status_code
        == 404
    )
    assert cw.client("carol").get(f"{V}calendar/events/{event.pk}").status_code == 404


def test_changes_and_cancellations_tell_the_invited(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    event = make(cw, "alice", invitee_ids=[str(cw.user("carol").pk)])
    services.update(
        cw.user("alice"), event.pk, {"start": "2031-03-10T10:00:00Z", "end": "2031-03-10T11:00:00Z"}
    )
    assert (
        Notification.objects.filter(kind="calendar.changed", recipient=cw.user("carol")).count()
        == 1
    )
    services.update(cw.user("alice"), event.pk, {"reminder_minutes": 5})  # nothing they care about
    assert Notification.objects.filter(kind="calendar.changed").count() == 1
    services.delete(cw.user("alice"), event.pk)
    assert (
        Notification.objects.filter(kind="calendar.cancelled", recipient=cw.user("carol")).count()
        == 1
    )
    assert Notification.objects.filter(recipient=cw.user("alice")).count() == 0


def test_the_features_gate_the_routes(cw: CommWorld) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    event = make(cw, "alice")
    module_services.set_feature("calendar.invitations", False, actor=SYSTEM_ACTOR)
    with pytest.raises(FeatureDisabled):
        make(cw, "alice", invitee_ids=[str(cw.user("carol").pk)])
    assert cw.client("alice").get(f"{V}calendar/invitations").status_code == 403
    assert cw.client("alice").get(f"{V}calendar/events/{event.pk}").status_code == 200
    module_services.set_module("calendar", False, actor=SYSTEM_ACTOR)
    assert cw.client("alice").get(f"{V}calendar/events/{event.pk}").status_code == 403
    with pytest.raises(ModuleDisabled):
        make(cw, "alice")


# --- reminders ----------------------------------------------------------------------------------


def told(cw: CommWorld, who: str) -> int:
    return Notification.objects.filter(recipient=cw.user(who), kind="calendar.reminder").count()


def test_a_reminder_is_sent_once_when_its_time_comes(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    event = make(cw, start="2031-03-03T10:00:00Z", end="2031-03-03T11:00:00Z", reminder_minutes=30)
    cw.now(monkeypatch, local("2031-03-03", "09:20"))
    assert services.send_due_reminders() == 0 and told(cw, "alice") == 0  # not yet
    cw.now(monkeypatch, local("2031-03-03", "09:35"))
    assert jobs.send_reminders() == 1 and told(cw, "alice") == 1
    assert services.send_due_reminders() == 0 and told(cw, "alice") == 1  # never twice
    cw.now(monkeypatch, local("2031-03-03", "09:50"))
    assert services.send_due_reminders() == 0
    note = Notification.objects.get(kind="calendar.reminder")
    assert note.link == f"/calendar/events/{event.pk}" and note.title == "Reminder: Review"
    cw.now(monkeypatch, local("2031-03-03", "10:05"))  # it has started: too late
    assert ReminderSent.objects.count() == 1


def test_a_repeating_event_is_reminded_for_every_occurrence(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    make(
        cw,
        start="2031-03-03T10:00:00Z",
        end="2031-03-03T11:00:00Z",
        recurrence={"kind": "daily", "until": "2031-03-05"},
        reminder_minutes=15,
    )
    for day, expected in (("03", 1), ("03", 1), ("04", 2), ("05", 3), ("06", 3)):
        cw.now(monkeypatch, local(f"2031-03-{day}", "09:50"))
        services.send_due_reminders()
        assert told(cw, "alice") == expected, day
    assert ReminderSent.objects.count() == 3


def test_invited_people_are_reminded_by_their_own_setting_unless_they_declined(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    cw.grant("alice", ("people.employee.view", "organization"))
    make(
        cw,
        "alice",
        start="2031-03-03T10:00:00Z",
        end="2031-03-03T11:00:00Z",
        reminder_minutes=10,
        invitee_ids=[str(cw.user(n).pk) for n in ("carol", "dina", "bob")],
    )
    event = Event.objects.get()
    services.respond(cw.user("carol"), event.pk, {"reminder_minutes": 60})
    services.respond(cw.user("dina"), event.pk, {"response": "declined"})
    cw.now(monkeypatch, local("2031-03-03", "09:05"))
    services.send_due_reminders()
    assert (told(cw, "carol"), told(cw, "dina"), told(cw, "bob"), told(cw, "alice")) == (1, 0, 0, 0)
    cw.now(monkeypatch, local("2031-03-03", "09:52"))
    services.send_due_reminders()
    assert (told(cw, "carol"), told(cw, "dina"), told(cw, "bob"), told(cw, "alice")) == (1, 0, 1, 1)


def test_no_reminder_without_a_reminder_time(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    make(cw, start="2031-03-03T10:00:00Z", end="2031-03-03T11:00:00Z")
    cw.now(monkeypatch, local("2031-03-03", "09:59"))
    assert services.send_due_reminders() == 0


def test_the_reminder_job_is_skipped_while_the_module_is_off(cw: CommWorld) -> None:
    from orgflow.modules.modules.interface import JobSkipped

    make(cw)
    module_services.set_module("calendar", False, actor=SYSTEM_ACTOR)
    assert isinstance(jobs.send_reminders(), JobSkipped)


# --- what Leave and Tasks put on the calendar ---------------------------------------------------


def test_holidays_and_leave_appear_while_leave_is_on(cw: CommWorld) -> None:
    leave.create_holiday({"date": "2031-03-12", "name": "Independence Day"})
    app = cw.lw.apply("dina", 8, 9)  # Tuesday and Wednesday of the next week
    approvals.decide(app.approval_request_id, cw.user("carol"), "approved")
    cw.grant("alice", ("leave.application.view", "reports"))
    cw.grant("fin", ("leave.application.view", "own"))
    path = f"{V}calendar/events?from=2031-03-10&to=2031-03-14"
    seen = cw.client("alice").get(path).json()
    assert [h["name"] for h in seen["holidays"]] == ["Independence Day"]
    assert [(r["name"], r["label"]) for r in seen["leave"]] == [
        ("Dina", "On leave")
    ]  # not the type
    own = cw.client("dina").get(path).json()
    assert [(r["name"], r["label"], r["mine"]) for r in own["leave"]] == [("Dina", "Annual", True)]
    assert cw.client("fin").get(path).json()["leave"] == []  # outside Fin's view of leave
    assert cw.client("bob").get(path).json()["leave"] == []
    only = cw.client("alice").get(path + "&sources=holidays").json()
    assert only["events"] == [] and only["leave"] == [] and len(only["holidays"]) == 1


def test_nothing_from_leave_while_leave_is_off(cw: CommWorld) -> None:
    leave.create_holiday({"date": "2031-03-12", "name": "Independence Day"})
    cw.grant("alice", ("leave.application.view", "organization"))
    module_services.set_module("leave", False, actor=SYSTEM_ACTOR)
    seen = cw.client("alice").get(f"{V}calendar/events?from=2031-03-10&to=2031-03-14").json()
    assert seen["holidays"] == [] and seen["leave"] == []


def test_task_due_dates_appear_while_tasks_is_on(cw: CommWorld) -> None:
    cw.enable("tasks")
    mine = task_services.create_task(
        {"title": "File the report", "due_on": "2031-03-11"}, user=cw.user("dina")
    )
    task_services.create_task({"title": "Too late", "due_on": "2031-04-30"}, user=cw.user("dina"))
    task_services.create_task({"title": "Carol's", "due_on": "2031-03-11"}, user=cw.user("carol"))
    path = f"{V}calendar/events?from=2031-03-10&to=2031-03-14"
    rows = cw.client("dina").get(path).json()["tasks"]
    assert [(t["title"], t["due_on"], t["link"]) for t in rows] == [
        ("File the report", "2031-03-11", f"/tasks/{mine.pk}")
    ]
    assert cw.client("bob").get(path).json()["tasks"] == []
    module_services.set_module("tasks", False, actor=SYSTEM_ACTOR)
    assert cw.client("dina").get(path).json()["tasks"] == []


def test_a_failing_provider_does_not_break_the_calendar(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    from orgflow.modules.calendar import sources

    def broken(*args: Any) -> list[Any]:
        raise RuntimeError("boom")

    monkeypatch.setitem(sources._holidays, "leave", sources._Registered("leave", None, broken))  # noqa: SLF001
    response = cw.client("alice").get(f"{V}calendar/events?from=2031-03-10&to=2031-03-14")
    assert response.status_code == 200 and response.json()["holidays"] == []


# --- the ICS export -----------------------------------------------------------------------------


def test_the_export_holds_what_the_person_sees_one_occurrence_at_a_time(cw: CommWorld) -> None:
    make(cw, "alice", title="Standup", recurrence={"kind": "daily", "until": "2031-03-12"})
    make(cw, "bob", title="Bob only")
    response = cw.client("alice").get(f"{V}calendar/export.ics?from=2031-03-01&to=2031-03-31")
    assert response.status_code == 200
    assert (
        response["Content-Type"].startswith("text/calendar")
        and "attachment" in response["Content-Disposition"]
    )
    text = response.content.decode()
    assert text.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") and text.endswith(
        "END:VCALENDAR\r\n"
    )
    assert text.split("\r\n").count("BEGIN:VEVENT") == 3 and "Bob only" not in text
    assert "DTSTART:20310310T090000Z" in text and "DTEND:20310310T100000Z" in text
    uids = [line for line in text.split("\r\n") if line.startswith("UID:")]
    assert len(set(uids)) == 3 and all(u.endswith("@orgflow") for u in uids)
    assert "\n" not in text.replace("\r\n", "")


def test_the_export_escapes_text_and_cannot_be_used_to_add_lines(cw: CommWorld) -> None:
    make(
        cw,
        "alice",
        title="Budget; Q1, review\\final",
        description="Line one\nLine two\nEND:VEVENT\nBEGIN:VEVENT",
        location="Room 4, floor 2; east",
    )
    text = services.ics(cw.user("alice"), dt.date(2031, 3, 1), dt.date(2031, 3, 31))
    assert "SUMMARY:Budget\\; Q1\\, review\\\\final\r\n" in text
    assert "DESCRIPTION:Line one\\nLine two\\nEND:VEVENT\\nBEGIN:VEVENT\r\n" in text
    assert "LOCATION:Room 4\\, floor 2\\; east\r\n" in text
    lines = text.split("\r\n")
    assert lines.count("BEGIN:VEVENT") == 1 and lines.count("END:VEVENT") == 1


def test_long_lines_are_folded_without_splitting_a_character(cw: CommWorld) -> None:
    make(cw, "alice", title="é" * 90, description="é" * 400)
    text = services.ics(cw.user("alice"), dt.date(2031, 3, 1), dt.date(2031, 3, 31))
    for line in text.split("\r\n"):
        assert len(line.encode()) <= 75, line
    unfolded = text.replace("\r\n ", "")
    assert "SUMMARY:" + "é" * 90 in unfolded and "DESCRIPTION:" + "é" * 400 in unfolded


def test_an_all_day_event_exports_as_dates(cw: CommWorld) -> None:
    org.update_organization({"timezone": "Asia/Dhaka"})
    make(
        cw,
        "alice",
        all_day=True,
        start_date="2031-03-10",
        end_date="2031-03-11",
        start=None,
        end=None,
    )
    text = services.ics(cw.user("alice"), dt.date(2031, 3, 1), dt.date(2031, 3, 31))
    assert "DTSTART;VALUE=DATE:20310310" in text and "DTEND;VALUE=DATE:20310312" in text


def test_the_export_range_is_bounded(cw: CommWorld) -> None:
    client = cw.client("alice")
    assert client.get(f"{V}calendar/export.ics").status_code == 200
    assert client.get(f"{V}calendar/export.ics?from=2031-01-01&to=2032-06-01").status_code == 400
    assert client.get(f"{V}calendar/export.ics?from=2031-03-05&to=2031-03-01").status_code == 400
    assert cw.client("dan").get(f"{V}calendar/export.ics").status_code == 200


# --- cost ---------------------------------------------------------------------------------------


def test_the_feed_runs_the_same_queries_however_many_events(cw: CommWorld) -> None:
    cw.enable("tasks")
    client = cw.client("alice")
    cw.grant(
        "alice",
        ("people.employee.view", "organization"),
        ("leave.application.view", "organization"),
    )
    path = f"{V}calendar/events?from=2031-03-01&to=2031-03-31"

    def count() -> int:
        client.get(path)
        with CaptureQueriesContext(connection) as queries:
            assert client.get(path).status_code == 200
        return len(queries)

    make(cw, "alice", invitee_ids=[str(cw.user("carol").pk)])
    few = count()
    for i in range(8):
        make(
            cw,
            "alice",
            title=f"Event {i}",
            recurrence={"kind": "weekly", "until": "2031-03-31"},
            invitee_ids=[str(cw.user("carol").pk), str(cw.user("dina").pk)],
        )
    assert count() == few


def test_reminders_still_reach_later_events_after_many_ended_repeating_ones(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(services, "REMINDER_BATCH", 3)
    for i in range(7):  # ended long ago, with reminders
        make(
            cw,
            title=f"Old {i}",
            start="2031-01-01T10:00:00Z",
            end="2031-01-01T11:00:00Z",
            recurrence={"kind": "daily", "until": "2031-01-05"},
            reminder_minutes=30,
        )
    make(
        cw,
        title="Later",
        start="2031-03-03T10:00:00Z",
        end="2031-03-03T11:00:00Z",
        reminder_minutes=30,
    )
    for i in range(5):  # live candidates: more than one batch of three
        make(
            cw,
            title=f"Live {i}",
            start="2031-03-03T10:00:00Z",
            end="2031-03-03T11:00:00Z",
            recurrence={"kind": "daily"},
            reminder_minutes=30,
        )
    cw.now(monkeypatch, local("2031-03-03", "09:45"))
    assert services.send_due_reminders() == 6
    titles = set(
        Notification.objects.filter(kind="calendar.reminder").values_list("title", flat=True)
    )
    assert titles == {"Reminder: Later", *(f"Reminder: Live {i}" for i in range(5))}
    assert services.send_due_reminders() == 0


def test_reminders_are_not_marked_sent_while_the_module_is_off(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    make(cw, start="2031-03-03T10:00:00Z", end="2031-03-03T11:00:00Z", reminder_minutes=30)
    cw.now(monkeypatch, local("2031-03-03", "09:45"))
    module_services.set_module("calendar", False, actor=SYSTEM_ACTOR)
    assert services.send_due_reminders() == 0
    module_services.set_module("calendar", True, actor=SYSTEM_ACTOR)
    assert services.send_due_reminders() == 1


def test_reminders_are_not_marked_sent_while_the_events_feature_is_off(
    cw: CommWorld, monkeypatch: pytest.MonkeyPatch
) -> None:
    make(cw, start="2031-03-03T10:00:00Z", end="2031-03-03T11:00:00Z", reminder_minutes=30)
    cw.now(monkeypatch, local("2031-03-03", "09:45"))
    module_services.set_feature("calendar.invitations", False, actor=SYSTEM_ACTOR)
    module_services.set_feature("calendar.events", False, actor=SYSTEM_ACTOR)
    assert services.send_due_reminders() == 0
    module_services.set_feature("calendar.events", True, actor=SYSTEM_ACTOR)
    module_services.set_feature("calendar.invitations", True, actor=SYSTEM_ACTOR)
    assert services.send_due_reminders() == 1


def test_the_invitation_list_runs_the_same_queries_however_many(cw: CommWorld) -> None:
    cw.grant("alice", (DEPT, "organization"), ("people.employee.view", "organization"))
    client = cw.client("carol")
    path = f"{V}calendar/invitations"

    def count() -> int:
        client.get(path)
        with CaptureQueriesContext(connection) as queries:
            assert client.get(path).status_code == 200
        return len(queries)

    def invite(title: str) -> None:
        services.create(
            cw.user("alice"),
            {
                "title": title,
                "calendar": "department",
                "department_id": str(cw.dept("Finance").pk),
                "start": "2031-03-10T09:00:00Z",
                "end": "2031-03-10T10:00:00Z",
                "invitee_ids": [str(cw.user("carol").pk)],
            },
        )

    invite("First")
    few = count()
    for i in range(6):
        invite(f"More {i}")
    assert count() == few
