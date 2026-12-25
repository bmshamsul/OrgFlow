"""JSON shapes of the Calendar API."""

import datetime as dt
from collections.abc import Sequence
from typing import Any
from zoneinfo import ZoneInfo

from orgflow.common.shapes import person
from orgflow.modules.calendar import policies, services
from orgflow.modules.calendar.models import Event, Invitation


def _calendar(event: Event) -> dict[str, Any]:
    c = event.calendar
    return {
        "kind": c.kind,
        "department_id": c.department_id,
        "department": c.department.name if c.department_id and c.department else None,
    }


def source(event: Event) -> dict[str, Any] | None:
    """Where an event kept by another module comes from, with the in-app link back to it."""
    if not event.source_module:
        return None
    return {"module": event.source_module, "link": event.source_link}


def occurrence(
    event: Event,
    start: dt.datetime,
    end: dt.datetime,
    mine: dict[Any, Invitation],
    tz: ZoneInfo,
) -> dict[str, Any]:
    invitation = mine.get(event.pk)
    body: dict[str, Any] = {
        "id": event.pk,
        "title": event.title,
        "location": event.location,
        "all_day": event.all_day,
        "start": start,
        "end": end,
        "calendar": _calendar(event),
        "recurrence": event.recurrence,
        "organizer": person(event.organizer),
        "my_response": invitation.response if invitation else None,
        "source": source(event),
    }
    if event.all_day:
        body["start_date"] = start.astimezone(tz).date()
        body["end_date"] = end.astimezone(tz).date() - dt.timedelta(days=1)
    return body


def detail(user: Any, event: Event) -> dict[str, Any]:
    tz = services.zone()
    invitations = services.invitations_of(event)
    mine = next((i for i in invitations if i.invitee_id == user.pk), None)
    can_change = policies.may_change(user, event)
    body = occurrence(event, event.start, event.end, {event.pk: mine} if mine else {}, tz)
    body.update(
        {
            "description": event.description,
            "recurrence_until": event.recurrence_until,
            "reminder_minutes": event.reminder_minutes,
            "time_zone": str(tz),
            "my_reminder_minutes": mine.reminder_minutes if mine else None,
            "can_edit": can_change,
            "can_invite": can_change,
            # Who is invited is shown to the people who run the event and to those invited.
            "invitees": [invitee(i) for i in invitations] if (can_change or mine) else [],
            "created_at": event.created_at,
        }
    )
    return body


def invitee(i: Invitation) -> dict[str, Any]:
    body = person(i.invitee) or {}
    body.update({"response": i.response, "responded_at": i.responded_at})
    return body


def invitation_row(i: Invitation, tz: ZoneInfo) -> dict[str, Any]:
    body = occurrence(i.event, i.event.start, i.event.end, {i.event_id: i}, tz)
    body["response"] = i.response
    return body


def feed(
    user: Any,
    rows: Sequence[tuple[Event, dt.datetime, dt.datetime]],
    extras: dict[str, list[Any]],
    start_day: dt.date,
    end_day: dt.date,
) -> dict[str, Any]:
    mine = services.my_responses(user, list({e.pk for e, _, _ in rows}))
    tz = services.zone()
    return {
        "time_zone": str(tz),
        "from": start_day,
        "to": end_day,
        "events": [occurrence(e, s, f, mine, tz) for e, s, f in rows],
        "holidays": extras["holidays"],
        "leave": extras["leave"],
        "tasks": extras["tasks"],
    }
