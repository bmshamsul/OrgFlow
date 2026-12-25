"""Keeps one calendar event per interview, for the people who interview.

The event is made, moved and removed with the interview. Calendar owns the event and shows it
read-only with a link back (``/recruitment/interviews/<id>``); it never tells anybody: the
interview's own notification is the one message, so nobody hears twice. While Calendar is off
nothing happens here (and nothing breaks); an event removed here goes even then.
"""

import datetime as dt
from typing import Any

from orgflow.modules.calendar.interface import remove_module_event, upsert_module_event
from orgflow.modules.recruitment.config import MODULE
from orgflow.modules.recruitment.models import Interview

SOURCE_MODULE = MODULE
KEY_PREFIX = "interview:"


def key_of(interview_id: Any) -> str:
    return f"{KEY_PREFIX}{interview_id}"


def link_of(interview_id: Any) -> str:
    return f"/recruitment/interviews/{interview_id}"


def sync(interview: Interview) -> None:
    """Make the event match the interview: one event while it is scheduled, none once cancelled."""
    if interview.status != Interview.Status.SCHEDULED or interview.created_by_id is None:
        remove_module_event(SOURCE_MODULE, key_of(interview.pk))
        return
    candidate = interview.candidate
    opening = candidate.opening
    lines = [
        f"Candidate: {candidate.name}",
        f"Position: {opening.title}",
        f"Open in OrgFlow: {link_of(interview.pk)}",
    ]
    if interview.place:
        lines.insert(2, f"Place: {interview.place}")
    upsert_module_event(
        SOURCE_MODULE,
        key_of(interview.pk),
        organizer=interview.created_by,
        title=f"Interview: {candidate.name} for {opening.title}",
        start=interview.scheduled_at,
        end=interview.scheduled_at + dt.timedelta(minutes=interview.duration_minutes),
        location=interview.place,
        description="\n".join(lines),
        link=link_of(interview.pk),
        attendee_user_ids=list(interview.scorecards.values_list("interviewer_id", flat=True)),
    )


def remove(interview_id: Any) -> None:
    remove_module_event(SOURCE_MODULE, key_of(interview_id))
