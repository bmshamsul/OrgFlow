"""Keeps one calendar event per scheduled session, for the people who are enrolled in it.

The event is made, moved and removed with the session and its roster. Calendar owns the event and
shows it read-only with a link back (``/training/sessions/<id>``); it never tells anybody: the
session's own notification is the one message, so nobody hears twice. While Calendar is off nothing
happens here (and nothing breaks); an event removed here goes even then.
"""

from typing import Any

from orgflow.modules.accounts.interface import active_user_for_employee, active_users_for_employees
from orgflow.modules.calendar.interface import remove_module_event, upsert_module_event
from orgflow.modules.training.config import MODULE
from orgflow.modules.training.models import Enrolment, Session

SOURCE_MODULE = MODULE
KEY_PREFIX = "session:"


def key_of(session_id: Any) -> str:
    return f"{KEY_PREFIX}{session_id}"


def link_of(session_id: Any) -> str:
    return f"/training/sessions/{session_id}"


def sync(session: Session) -> None:
    """Make the event match the session: one event while it is scheduled and somebody is enrolled,
    none otherwise."""
    if session.status != Session.Status.SCHEDULED:
        remove_module_event(SOURCE_MODULE, key_of(session.pk))
        return
    ids = list(
        Enrolment.objects.filter(session=session, status=Enrolment.Status.ENROLLED).values_list(
            "employee_id", flat=True
        )
    )
    users = active_users_for_employees(ids)
    if session.trainer_id is not None:
        trainer = active_user_for_employee(session.trainer_id)
        if trainer is not None and trainer.pk not in {u.pk for u in users}:
            users.append(trainer)
    if not users:
        remove_module_event(SOURCE_MODULE, key_of(session.pk))
        return
    organizer = session.created_by if session.created_by and session.created_by.is_active else None
    organizer = organizer or users[0]
    course = session.course
    place = session.venue or session.link
    lines = [f"Course: {course.title}"]
    if session.trainer_name:
        lines.append(f"Trainer: {session.trainer_name}")
    if place:
        lines.append(f"Where: {place}")
    lines.append(f"Open in OrgFlow: {link_of(session.pk)}")
    upsert_module_event(
        SOURCE_MODULE,
        key_of(session.pk),
        organizer=organizer,
        title=f"Training: {course.title}",
        start=session.starts_at,
        end=session.ends_at,
        location=place,
        description="\n".join(lines),
        link=link_of(session.pk),
        attendee_user_ids=[u.pk for u in users],
    )


def remove(session_id: Any) -> None:
    remove_module_event(SOURCE_MODULE, key_of(session_id))
