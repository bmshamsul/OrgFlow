"""Events another module keeps on the calendar (for example an interview).

The owning module calls ``upsert_module_event`` whenever its record is made or changed and
``remove_module_event`` when the record goes away. The event is the same ``Event`` row people see
in their calendar and in the iCalendar export, with three differences:

- it is read-only in the calendar (``policies.may_change`` is false): nobody edits or deletes it
  there, the owning module does, and the calendar shows a link back to the source;
- its attendees are invited silently: the owning module sends its own notification, so a person
  is never told twice;
- it is skipped while Calendar (or its Events feature) is off. Removing one still works then, so
  a cancelled record never reappears when Calendar is switched on again.
"""

import datetime as dt
from collections.abc import Iterable
from typing import Any

from django.db import IntegrityError, transaction

from orgflow.modules.accounts.interface import User
from orgflow.modules.calendar import policies
from orgflow.modules.calendar.models import Calendar, Event, Invitation
from orgflow.modules.modules.interface import current

MODULE = policies.MODULE
MAX_ATTENDEES = 200


def _on() -> bool:
    state = current().state
    return state.is_module_enabled(MODULE) and state.is_feature_enabled(policies.EVENTS)


def _invitations_on() -> bool:
    return current().state.is_feature_enabled(policies.INVITATIONS)


def _clean_link(link: str) -> str:
    link = (link or "").strip()
    if not link.startswith("/") or link.startswith("//") or "\\" in link:
        return ""
    return link[:300]


def _personal(user: Any) -> Calendar:
    found, _ = Calendar.objects.get_or_create(kind=Calendar.Kind.PERSONAL, owner=user)
    return found


def _sync_attendees(event: Event, user_ids: Iterable[Any]) -> None:
    wanted = {
        u.pk
        for u in User.objects.filter(pk__in=list(user_ids), is_active=True)
        if u.pk != event.organizer_id
    }
    if len(wanted) > MAX_ATTENDEES:
        wanted = set(sorted(wanted, key=str)[:MAX_ATTENDEES])
    have = {i.invitee_id: i for i in event.invitations.all()}
    stale = [pk for pk in have if pk not in wanted]
    if stale:
        Invitation.objects.filter(event=event, invitee_id__in=stale).delete()
    fresh = [pk for pk in wanted if pk not in have]
    if fresh:
        Invitation.objects.bulk_create([Invitation(event=event, invitee_id=pk) for pk in fresh])


@transaction.atomic
def upsert_module_event(
    source_module: str,
    source_key: str,
    *,
    organizer: Any,
    title: str,
    start: dt.datetime,
    end: dt.datetime,
    location: str = "",
    description: str = "",
    link: str = "",
    attendee_user_ids: Iterable[Any] = (),
) -> bool:
    """Make or change the one event of ``(source_module, source_key)``. Returns False (and does
    nothing) while Calendar is off."""
    if not _on():
        return False
    if source_module not in current().registry or not source_key:
        raise ValueError("an event needs a registered source module and a key")
    if end < start:
        end = start
    values = {
        "title": title.strip()[:200] or "Event",
        "description": description[:4000],
        "location": location.strip()[:200],
        "start": start,
        "end": end,
        "all_day": False,
        "source_link": _clean_link(link),
    }
    event = (
        Event.objects.select_for_update()
        .filter(source_module=source_module, source_key=source_key)
        .first()
    )
    if event is None:
        try:
            with transaction.atomic():
                event = Event.objects.create(
                    calendar=_personal(organizer),
                    organizer=organizer,
                    source_module=source_module,
                    source_key=source_key,
                    **values,
                )
        except IntegrityError:  # made at the same moment by another request
            event = Event.objects.select_for_update().get(
                source_module=source_module, source_key=source_key
            )
            for name, value in values.items():
                setattr(event, name, value)
            event.save()
    else:
        for name, value in values.items():
            setattr(event, name, value)
        event.save()
    if _invitations_on():
        _sync_attendees(event, attendee_user_ids)
    return True


@transaction.atomic
def remove_module_event(source_module: str, source_key: str) -> bool:
    """Delete the event of ``(source_module, source_key)`` with its invitations and reminders.
    True when there was one."""
    gone, _ = Event.objects.filter(source_module=source_module, source_key=source_key).delete()
    return bool(gone)
