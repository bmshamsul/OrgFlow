"""Calendar services: events and their repetition, invitations, reminders and the ICS export."""

import datetime as dt
from collections.abc import Mapping
from typing import Any
from zoneinfo import ZoneInfo

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Q, QuerySet

from orgflow.common import clock
from orgflow.common.errors import (
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    PermissionDenied,
    StateInvalid,
)
from orgflow.common.inputs import block, choice, day, fail, flag, integer, line, moment, uuid_of
from orgflow.modules.accounts.interface import User, resolve
from orgflow.modules.audit.interface import Actor, record
from orgflow.modules.calendar import policies, recurrence, sources
from orgflow.modules.calendar.models import Calendar, Event, Invitation, ReminderSent
from orgflow.modules.modules.interface import ensure_enabled, requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.organization.interface import Department, get_organization

MODULE = policies.MODULE
EVENTS = policies.EVENTS
INVITATIONS = policies.INVITATIONS
MAX_RANGE_DAYS = 62
MAX_INVITEES = 200
MAX_REMINDER = 10080  # a week, in minutes
REMINDER_BATCH = 500
MAX_YEARS = 5


def zone() -> ZoneInfo:
    try:
        return ZoneInfo(get_organization().timezone)
    except Exception:
        return ZoneInfo("UTC")


def _actor(user: Any) -> Actor:
    return Actor(user_id=user.pk)


def _tell(recipients: Any, **kwargs: Any) -> int:
    try:
        return notify(recipients, source_module=MODULE, **kwargs)
    except (ModuleDisabled, FeatureDisabled):
        return 0


# --- calendars ----------------------------------------------------------------------------------


def calendar_of(kind: str, *, owner: Any = None, department_id: Any = None) -> Calendar:
    """The calendar, made on first use."""
    if kind == Calendar.Kind.PERSONAL:
        found, _ = Calendar.objects.get_or_create(kind=kind, owner=owner)
    elif kind == Calendar.Kind.DEPARTMENT:
        found, _ = Calendar.objects.get_or_create(kind=kind, department_id=department_id)
    else:
        found, _ = Calendar.objects.get_or_create(kind=kind)
    return found


# --- reading ------------------------------------------------------------------------------------


def get(user: Any, event_id: Any) -> Event:
    try:
        found = (
            Event.objects.select_related(
                "calendar", "calendar__department", "organizer", "organizer__employee"
            )
            .filter(pk=event_id)
            .filter(policies.visible_q(user))
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        found = None
    if found is None:
        raise NotFound()
    return found


def window(start_day: dt.date, end_day: dt.date) -> tuple[dt.datetime, dt.datetime]:
    """UTC bounds of the days ``start_day`` to ``end_day`` (inclusive), organization time zone."""
    tz = zone()
    begin = dt.datetime.combine(start_day, dt.time(0), tzinfo=tz).astimezone(dt.UTC)
    finish = dt.datetime.combine(end_day + dt.timedelta(days=1), dt.time(0), tzinfo=tz).astimezone(
        dt.UTC
    )
    return begin, finish


def candidates(user: Any, begin: dt.datetime, finish: dt.datetime) -> QuerySet[Event]:
    """Visible events that may have an occurrence in the window (repeating ones are expanded by
    the caller)."""
    plain = Q(recurrence=Event.Recurrence.NONE, start__lt=finish, end__gte=begin)
    last_day = begin.astimezone(zone()).date()
    repeating = (
        ~Q(recurrence=Event.Recurrence.NONE)
        & Q(start__lt=finish)
        & (Q(recurrence_until__isnull=True) | Q(recurrence_until__gte=last_day))
    )
    return (
        Event.objects.filter(policies.visible_q(user))
        .filter(plain | repeating)
        .select_related("calendar", "calendar__department", "organizer", "organizer__employee")
        .order_by("start", "id")
        .distinct()
    )


def occurrences_in(
    events: Any, begin: dt.datetime, finish: dt.datetime
) -> list[tuple[Event, dt.datetime, dt.datetime]]:
    tz = zone()
    found: list[tuple[Event, dt.datetime, dt.datetime]] = []
    for event in events:
        until = event.recurrence_until
        for occ_start, occ_end in recurrence.occurrences(
            event.start,
            event.end,
            kind=event.recurrence,
            until=until,
            window_start=begin,
            window_end=finish,
            zone=tz,
            all_day=event.all_day,
        ):
            found.append((event, occ_start, occ_end))
    found.sort(key=lambda row: (row[1], str(row[0].pk)))
    return found


def my_responses(user: Any, event_ids: list[Any]) -> dict[Any, Invitation]:
    return {
        i.event_id: i for i in Invitation.objects.filter(invitee_id=user.pk, event_id__in=event_ids)
    }


def check_range(
    start_day: dt.date | None, end_day: dt.date | None, *, limit: int = MAX_RANGE_DAYS
) -> tuple[dt.date, dt.date]:
    if start_day is None or end_day is None:
        raise fail("from", "REQUIRED", "Give the first and the last day.")
    if end_day < start_day:
        raise fail("to", "INVALID", "The last day is before the first.")
    if (end_day - start_day).days + 1 > limit:
        raise fail("to", "TOO_LONG", f"Ask for at most {limit} days at a time.")
    return start_day, end_day


def extras(
    user: Any, start_day: dt.date, end_day: dt.date, wanted: set[str]
) -> dict[str, list[Any]]:
    """Holidays, leave and task due dates from the modules that provide them (asked only while
    those modules are on)."""
    found: dict[str, list[Any]] = {"holidays": [], "leave": [], "tasks": []}
    if "holidays" in wanted:
        found["holidays"] = [
            {"date": d, "name": n} for d, n in sources.holidays(start_day, end_day)
        ]
    if "leave" in wanted:
        found["leave"] = sources.leave(user, start_day, end_day)
    if "tasks" in wanted:
        found["tasks"] = sources.tasks(user, start_day, end_day)
    return found


# --- writing events -----------------------------------------------------------------------------


def _times(data: Mapping[str, Any], current: Event | None) -> tuple[dt.datetime, dt.datetime, bool]:
    tz = zone()
    all_day = flag(data, "all_day", current.all_day if current else False)
    if all_day:
        first = day(data.get("start_date"), "start_date") or (
            current.start.astimezone(tz).date() if current else None
        )
        if first is None:
            raise fail("start_date", "REQUIRED", "Give the first day.")
        last = day(data.get("end_date"), "end_date") or (
            (current.end.astimezone(tz).date() - dt.timedelta(days=1))
            if current and current.all_day
            else first
        )
        if last < first:
            raise fail("end_date", "INVALID", "The last day is before the first.")
        begin = dt.datetime.combine(first, dt.time(0), tzinfo=tz).astimezone(dt.UTC)
        finish = dt.datetime.combine(last + dt.timedelta(days=1), dt.time(0), tzinfo=tz).astimezone(
            dt.UTC
        )
        return begin, finish, True
    start = moment(data.get("start"), "start", required=current is None or "start" in data)
    end = moment(data.get("end"), "end", required=current is None or "end" in data)
    start = start or (current.start if current else None)
    end = end or (current.end if current else None)
    if start is None or end is None:
        raise fail("start", "REQUIRED", "Give the start and the end.")
    if current is not None and current.all_day and "start" not in data and "end" not in data:
        raise fail("start", "REQUIRED", "Give the start and the end.")
    if end < start:
        raise fail("end", "INVALID", "The end is before the start.")
    if end - start > dt.timedelta(days=31):
        raise fail("end", "TOO_LONG", "An event lasts at most 31 days.")
    return start, end, False


def _recurrence(
    data: Mapping[str, Any], start: dt.datetime, current: Event | None
) -> tuple[str, dt.date | None]:
    raw = data.get("recurrence", None)
    if raw is None and current is not None and "recurrence" not in data:
        kind, until = current.recurrence, current.recurrence_until
    else:
        raw = raw or {}
        if not isinstance(raw, Mapping):
            raise fail("recurrence", "INVALID", "Give the kind and the last day.")
        kind = choice(raw, "kind", recurrence.KINDS, "none")
        until = day(raw.get("until"), "recurrence.until")
    if kind == "none":
        return kind, None
    first = start.astimezone(zone()).date()
    if until is not None:
        if until < first:
            raise fail("recurrence", "INVALID", "The last day is before the first occurrence.")
        if until > first.replace(year=first.year + MAX_YEARS, day=min(first.day, 28)):
            raise fail("recurrence", "TOO_LONG", f"Repeat for at most {MAX_YEARS} years.")
    return kind, until


def _reminder(data: Mapping[str, Any], current: int | None, present: bool) -> int | None:
    if not present:
        return current
    return integer(
        data.get("reminder_minutes"), "reminder_minutes", minimum=0, maximum=MAX_REMINDER
    )


def _target_calendar(user: Any, data: Mapping[str, Any]) -> Calendar:
    kind = choice(data, "calendar", Calendar.Kind.values, Calendar.Kind.PERSONAL)
    if kind == Calendar.Kind.PERSONAL:
        if not policies.holds(user, policies.CREATE):
            raise PermissionDenied()
        return calendar_of(kind, owner=user)
    if kind == Calendar.Kind.ORGANIZATION:
        if not policies.holds(user, policies.ORG_MANAGE):
            raise PermissionDenied()
        return calendar_of(kind)
    department_id = uuid_of(data.get("department_id"), "department_id")
    if not Department.objects.filter(pk=department_id, is_active=True).exists():
        raise fail("department_id", "NOT_FOUND", "This department does not exist or is inactive.")
    if not resolve(user, policies.DEPT_MANAGE).contains_department(department_id):
        raise PermissionDenied()
    return calendar_of(kind, department_id=department_id)


def _describe(event: Event) -> dict[str, Any]:
    return {
        "title": event.title,
        "calendar": event.calendar.kind,
        "start": event.start,
        "end": event.end,
        "all_day": event.all_day,
        "recurrence": event.recurrence,
        "until": event.recurrence_until,
        "reminder_minutes": event.reminder_minutes,
    }


@requires_module(MODULE, EVENTS)
@transaction.atomic
def create(user: Any, data: Mapping[str, Any]) -> Event:
    calendar = _target_calendar(user, data)
    start, end, all_day = _times(data, None)
    kind, until = _recurrence(data, start, None)
    event = Event.objects.create(
        calendar=calendar,
        title=line(data, "title", limit=200, required=True, label="A title"),
        description=block(data, "description", limit=4000),
        location=line(data, "location", limit=200),
        start=start,
        end=end,
        all_day=all_day,
        organizer=user,
        recurrence=kind,
        recurrence_until=until,
        reminder_minutes=_reminder(data, None, "reminder_minutes" in data),
    )
    invitees = data.get("invitee_ids", [])
    if invitees:
        _invite(user, event, invitees)
    record(
        module=MODULE,
        action="event.create",
        entity_type="event",
        entity_id=event.pk,
        actor=_actor(user),
        after=_describe(event),
    )
    return event


@requires_module(MODULE, EVENTS)
@transaction.atomic
def update(user: Any, event_id: Any, data: Mapping[str, Any]) -> Event:
    found = get(user, event_id)
    if not policies.may_change(user, found):
        raise PermissionDenied() if policies.may_see(user, found) else NotFound()
    event = Event.objects.select_for_update().select_related("calendar").get(pk=found.pk)
    before = _describe(event)
    timing = any(
        k in data for k in ("start", "end", "start_date", "end_date", "all_day", "recurrence")
    )
    if "title" in data:
        event.title = line(data, "title", limit=200, required=True, label="A title")
    if "description" in data:
        event.description = block(data, "description", limit=4000)
    if "location" in data:
        event.location = line(data, "location", limit=200)
    if timing:
        start, end, all_day = _times(data, event)
        event.start, event.end, event.all_day = start, end, all_day
        event.recurrence, event.recurrence_until = _recurrence(data, start, event)
    if "reminder_minutes" in data:
        event.reminder_minutes = _reminder(data, event.reminder_minutes, True)
    event.save()
    record(
        module=MODULE,
        action="event.update",
        entity_type="event",
        entity_id=event.pk,
        actor=_actor(user),
        before=before,
        after=_describe(event),
    )
    if timing or "title" in data or "location" in data:
        ids = list(
            event.invitations.exclude(invitee_id=user.pk).values_list("invitee_id", flat=True)
        )
        if ids:
            _tell(
                ids,
                kind="calendar.changed",
                title="An event you are invited to changed",
                body=event.title[:300],
                link=f"/calendar/events/{event.pk}",
                subject_type="event",
                subject_id=event.pk,
            )
    return event


@requires_module(MODULE, EVENTS)
@transaction.atomic
def delete(user: Any, event_id: Any) -> None:
    found = get(user, event_id)
    if not policies.may_change(user, found):
        raise PermissionDenied() if policies.may_see(user, found) else NotFound()
    event = Event.objects.select_for_update().get(pk=found.pk)
    ids = list(event.invitations.exclude(invitee_id=user.pk).values_list("invitee_id", flat=True))
    before = _describe(event)
    title = event.title
    pk = event.pk
    event.delete()
    record(
        module=MODULE,
        action="event.delete",
        entity_type="event",
        entity_id=pk,
        actor=_actor(user),
        before=before,
    )
    if ids:
        _tell(
            ids,
            kind="calendar.cancelled",
            title="An event you were invited to was cancelled",
            body=title[:300],
            subject_type="event",
            subject_id=pk,
        )


# --- invitations --------------------------------------------------------------------------------


def _invitees(user: Any, raw: Any) -> list[Any]:
    if not isinstance(raw, list):
        raise fail("invitee_ids", "INVALID", "Invitees must be a list.")
    if len(raw) > MAX_INVITEES:
        raise fail("invitee_ids", "TOO_MANY", f"Invite at most {MAX_INVITEES} people.")
    wanted = list(dict.fromkeys(uuid_of(i, "invitee_ids") for i in raw))
    found = {
        u.pk: u
        for u in User.objects.select_related("employee").filter(pk__in=wanted, is_active=True)
    }
    scope = resolve(user, policies.VIEW_DIRECTORY)
    people = []
    for pk in wanted:
        target = found.get(pk)
        employee = getattr(target, "employee", None)
        if (
            target is None
            or target.pk == user.pk
            or employee is None
            or not scope.contains_employee(employee)
        ):
            raise fail("invitee_ids", "NOT_AVAILABLE", "One of the people cannot be invited.")
        people.append(target)
    return people


def _invite(user: Any, event: Event, raw: Any) -> list[Invitation]:
    ensure_enabled(MODULE, INVITATIONS)
    people = _invitees(user, raw)
    have = set(event.invitations.values_list("invitee_id", flat=True))
    fresh = [p for p in people if p.pk not in have]
    if len(have) + len(fresh) > MAX_INVITEES:
        raise fail("invitee_ids", "TOO_MANY", f"Invite at most {MAX_INVITEES} people.")
    made = Invitation.objects.bulk_create([Invitation(event=event, invitee=p) for p in fresh])
    if fresh:
        _tell(
            fresh,
            kind="calendar.invited",
            title="You are invited to an event",
            body=event.title[:300],
            link=f"/calendar/events/{event.pk}",
            subject_type="event",
            subject_id=event.pk,
        )
    return made


@requires_module(MODULE, INVITATIONS)
@transaction.atomic
def invite(user: Any, event_id: Any, data: Mapping[str, Any]) -> Event:
    found = get(user, event_id)
    if not policies.may_invite(user, found):
        raise PermissionDenied() if policies.may_see(user, found) else NotFound()
    event = Event.objects.select_for_update().select_related("calendar").get(pk=found.pk)
    _invite(user, event, data.get("user_ids", []))
    record(
        module=MODULE,
        action="event.invite",
        entity_type="event",
        entity_id=event.pk,
        actor=_actor(user),
        context={"invited": len(data.get("user_ids", []))},
    )
    return event


@requires_module(MODULE, INVITATIONS)
@transaction.atomic
def uninvite(user: Any, event_id: Any, user_id: Any) -> None:
    found = get(user, event_id)
    if not policies.may_invite(user, found):
        raise PermissionDenied() if policies.may_see(user, found) else NotFound()
    gone, _ = Invitation.objects.filter(
        event=found, invitee_id=uuid_of(user_id, "user_id")
    ).delete()
    if not gone:
        raise NotFound()
    record(
        module=MODULE,
        action="event.uninvite",
        entity_type="event",
        entity_id=found.pk,
        actor=_actor(user),
        context={"user_id": str(user_id)},
    )


@requires_module(MODULE, INVITATIONS)
@transaction.atomic
def respond(user: Any, event_id: Any, data: Mapping[str, Any]) -> Invitation:
    """Answer an invitation (accepted, declined or maybe) and, if wanted, set my own reminder."""
    found = get(user, event_id)
    invitation = Invitation.objects.filter(event=found, invitee_id=user.pk).first()
    if invitation is None:
        raise StateInvalid("You are not invited to this event.")
    if "response" in data:
        invitation.response = choice(data, "response", Invitation.Response.values)
        invitation.responded_at = clock.now()
    if "reminder_minutes" in data:
        invitation.reminder_minutes = _reminder(data, None, True)
    invitation.save()
    return invitation


def invitations_of(event: Event) -> list[Invitation]:
    return list(event.invitations.select_related("invitee", "invitee__employee"))


def my_invitations(user: Any, response: str = "") -> QuerySet[Invitation]:
    """Invitations to events that have not ended. A repeating event has not ended while it still
    has occurrences to come (no last day, or the last day is today or later)."""
    today = clock.now().astimezone(zone()).date()
    still_to_come = ~Q(event__recurrence="none") & (
        Q(event__recurrence_until__isnull=True) | Q(event__recurrence_until__gte=today)
    )
    found = Invitation.objects.filter(
        Q(event__end__gte=clock.now()) | still_to_come, invitee_id=user.pk
    ).select_related(
        "event",
        "event__calendar",
        "event__calendar__department",
        "event__organizer",
        "event__organizer__employee",
    )
    if response:
        found = found.filter(response=response)
    return found.order_by("event__start", "id")


def people(user: Any, q: str = "") -> QuerySet[Any]:
    """People the caller may invite: active accounts visible in the directory."""
    scope = resolve(user, policies.VIEW_DIRECTORY)
    if scope.empty:
        return User.objects.none()
    found = (
        User.objects.filter(is_active=True, employee__isnull=False, employee__status="active")
        .filter(scope.employee_q("employee__"))
        .exclude(pk=user.pk)
        .select_related("employee", "employee__department")
    )
    for word in q.split()[:5]:
        found = found.filter(
            Q(employee__first_name__icontains=word)
            | Q(employee__last_name__icontains=word)
            | Q(email__icontains=word)
        )
    return found.order_by("employee__first_name", "employee__last_name", "email")


# --- reminders ----------------------------------------------------------------------------------


def send_due_reminders(now: dt.datetime | None = None) -> int:
    """Remind people of occurrences that start within their reminder time, once per occurrence.

    The organizer is reminded by the event's reminder, an invited person (unless they declined) by
    their own or else the event's. A reminder is sent while the occurrence has not started yet.
    Repeating the run sends nothing twice: each (event, person, occurrence) is remembered."""
    try:
        ensure_enabled(MODULE, EVENTS)
    except (ModuleDisabled, FeatureDisabled):
        return 0  # nothing is remembered as sent while the module is off
    moment_now = now or clock.now()
    horizon = moment_now + dt.timedelta(minutes=MAX_REMINDER)
    tz = zone()
    today = moment_now.astimezone(tz).date()
    wanted = (
        Event.objects.filter(
            Q(reminder_minutes__isnull=False) | Q(invitations__reminder_minutes__isnull=False),
            start__lt=horizon,
        )
        .filter(
            Q(recurrence=Event.Recurrence.NONE, start__gte=moment_now)
            | (
                ~Q(recurrence=Event.Recurrence.NONE)
                & (Q(recurrence_until__isnull=True) | Q(recurrence_until__gte=today))
            )
        )
        .select_related("calendar")
        .prefetch_related("invitations")
        .distinct()
        .order_by("pk")
    )
    sent = 0
    last_pk = None
    while True:
        batch_query = wanted if last_pk is None else wanted.filter(pk__gt=last_pk)
        events = list(batch_query[:REMINDER_BATCH])
        if not events:
            break
        last_pk = events[-1].pk
        sent += _remind_batch(events, moment_now, horizon, tz)
        if len(events) < REMINDER_BATCH:
            break
    return sent


def _remind_batch(
    events: list[Event], moment_now: dt.datetime, horizon: dt.datetime, tz: ZoneInfo
) -> int:
    sent = 0
    for event, occ_start, _ in occurrences_in(events, moment_now, horizon):
        recipients: dict[Any, int] = {}
        if event.reminder_minutes is not None:
            recipients[event.organizer_id] = event.reminder_minutes
        for invitation in event.invitations.all():
            if invitation.response == Invitation.Response.DECLINED:
                recipients.pop(invitation.invitee_id, None)
                continue
            minutes = (
                invitation.reminder_minutes
                if invitation.reminder_minutes is not None
                else event.reminder_minutes
            )
            if minutes is not None:
                recipients[invitation.invitee_id] = minutes
        due = [
            uid
            for uid, minutes in recipients.items()
            if occ_start - dt.timedelta(minutes=minutes) <= moment_now < occ_start
        ]
        fresh = []
        for uid in due:
            try:
                with transaction.atomic():
                    ReminderSent.objects.create(
                        event=event, user_id=uid, occurrence_start=occ_start
                    )
                fresh.append(uid)
            except IntegrityError:
                continue
        if fresh:
            local = occ_start.astimezone(tz)
            when = (
                local.strftime("%d %b %Y") if event.all_day else local.strftime("%d %b %Y, %H:%M")
            )
            sent += _tell(
                fresh,
                kind="calendar.reminder",
                title=f"Reminder: {event.title}"[:200],
                body=f"Starts {when}"[:300],
                link=f"/calendar/events/{event.pk}",
                subject_type="event",
                subject_id=event.pk,
            )
    return sent


def forget_old_reminders(days: int = 30) -> int:
    gone, _ = ReminderSent.objects.filter(
        occurrence_start__lt=clock.now() - dt.timedelta(days=days)
    ).delete()
    return gone


# --- ICS ----------------------------------------------------------------------------------------


def _ics_text(value: str) -> str:
    """Escape text for an iCalendar value (RFC 5545 3.3.11) and drop control characters."""
    cleaned = "".join(c for c in value if c in "\n\t" or ord(c) >= 32 and ord(c) != 127)
    return (
        cleaned.replace("\\", "\\\\")
        .replace(";", "\\;")
        .replace(",", "\\,")
        .replace("\r\n", "\\n")
        .replace("\n", "\\n")
        .replace("\t", " ")
    )


def _fold(text: str) -> str:
    """Lines of at most 75 octets; a longer line continues on the next one after a space (never in
    the middle of a character)."""
    out: list[str] = []
    for raw in text.split("\r\n"):
        if len(raw.encode()) <= 75:
            out.append(raw)
            continue
        piece, size = "", 0
        for char in raw:
            width = len(char.encode())
            if size + width > 75:
                out.append(piece)
                piece, size = " ", 1
            piece += char
            size += width
        out.append(piece)
    return "\r\n".join(out)


def ics(user: Any, start_day: dt.date, end_day: dt.date) -> str:
    """The events the person sees from ``start_day`` to ``end_day``, each occurrence on its own
    (no subscription, no repeat rules: what is in the file is what happens)."""
    begin, finish = window(start_day, end_day)
    rows = occurrences_in(candidates(user, begin, finish), begin, finish)
    stamp = clock.now().strftime("%Y%m%dT%H%M%SZ")
    tz = zone()
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//OrgFlow//Calendar//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
    ]
    for event, occ_start, occ_end in rows:
        uid = f"{event.pk}-{occ_start.strftime('%Y%m%dT%H%M%SZ')}@orgflow"
        lines += ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{stamp}"]
        if event.all_day:
            lines.append(f"DTSTART;VALUE=DATE:{occ_start.astimezone(tz):%Y%m%d}")
            lines.append(f"DTEND;VALUE=DATE:{occ_end.astimezone(tz):%Y%m%d}")
        else:
            lines.append(f"DTSTART:{occ_start:%Y%m%dT%H%M%SZ}")
            lines.append(f"DTEND:{occ_end:%Y%m%dT%H%M%SZ}")
        lines.append("SUMMARY:" + _ics_text(event.title))
        if event.description:
            lines.append("DESCRIPTION:" + _ics_text(event.description))
        if event.location:
            lines.append("LOCATION:" + _ics_text(event.location))
        lines.append("END:VEVENT")
    lines.append("END:VCALENDAR")
    return _fold("\r\n".join(lines)) + "\r\n"
