"""The training catalogue: courses and their sessions.

A course is changed freely and is deactivated, never deleted (people have taken it). A session is
changed while it is scheduled; cancelling it cancels every enrolment and tells the people. A
session that has started can be marked completed, which closes its waiting list."""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction
from django.db.models import Count, Q, QuerySet

from orgflow.common import clock, inputs
from orgflow.common.errors import Conflict, NotFound, StateInvalid
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.people.interface import employee as get_employee
from orgflow.modules.training import calendar_sync, config, notices
from orgflow.modules.training.config import CATALOGUE, MODULE, actor_of, error
from orgflow.modules.training.models import Course, Enrolment, Session

COURSE = "training.course"
SESSION = "training.session"


# --- courses -----------------------------------------------------------------------------------


def get_course(course_id: Any, *, lock: bool = False) -> Course | None:
    queryset = Course.objects.all()
    if lock:
        queryset = queryset.select_for_update()
    try:
        return queryset.filter(pk=course_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def course_snapshot(c: Course) -> dict[str, Any]:
    return {
        "title": c.title,
        "provider": c.provider,
        "delivery_mode": c.delivery_mode,
        "duration_hours": str(c.duration_hours),
        "cost": str(c.cost) if c.cost is not None else None,
        "currency": c.currency,
        "validity_months": c.validity_months,
        "is_active": c.is_active,
    }


def _apply_course(found: Course, data: Mapping[str, Any], *, creating: bool) -> None:
    if creating or "title" in data:
        found.title = inputs.line(data, "title", limit=200, required=True, label="A title")
    if "description" in data:
        found.description = inputs.block(data, "description", limit=4000)
    if "provider" in data:
        found.provider = inputs.line(data, "provider", limit=150)
    if "delivery_mode" in data or creating:
        found.delivery_mode = inputs.choice(
            data, "delivery_mode", Course.Mode.values, found.delivery_mode or "in_person"
        )
    if "duration_hours" in data or creating:
        found.duration_hours = (
            config.decimal(
                data.get("duration_hours", found.duration_hours or 1),
                "duration_hours",
                minimum="0.25",
                maximum="1000",
                required=True,
            )
            or found.duration_hours
        )
    if "cost" in data:
        found.cost = config.decimal(data.get("cost"), "cost")
    if "currency" in data:
        found.currency = config.currency_of(data.get("currency"))
    if found.cost is not None and not found.currency:
        raise error("currency", "REQUIRED", "Name the currency of the cost.")
    if "prerequisites" in data:
        found.prerequisites = inputs.block(data, "prerequisites", limit=1000)
    if "is_active" in data:
        found.is_active = inputs.flag(data, "is_active", True)
    if "validity_months" in data:
        found.validity_months = inputs.integer(
            data.get("validity_months"), "validity_months", minimum=1, maximum=240
        )


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def create_course(data: Mapping[str, Any], *, user: Any) -> Course:
    found = Course(created_by=user)
    _apply_course(found, data, creating=True)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A course with this title exists already.") from None
    record(
        module=MODULE,
        action="course.create",
        entity_type=COURSE,
        entity_id=found.pk,
        actor=actor_of(user),
        after=course_snapshot(found),
    )
    return found


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def update_course(course_id: Any, data: Mapping[str, Any], *, user: Any) -> Course:
    found = get_course(course_id, lock=True)
    if found is None:
        raise NotFound("Course not found.")
    before = course_snapshot(found)
    _apply_course(found, data, creating=False)
    try:
        with transaction.atomic():
            found.save()
    except IntegrityError:
        raise Conflict("A course with this title exists already.") from None
    record(
        module=MODULE,
        action="course.update",
        entity_type=COURSE,
        entity_id=found.pk,
        actor=actor_of(user),
        before=before,
        after=course_snapshot(found),
    )
    return found


# --- sessions ----------------------------------------------------------------------------------


def sessions_qs() -> QuerySet[Session]:
    """Sessions with their seat counts in the same query."""
    return (
        Session.objects.select_related("course", "trainer")
        .annotate(
            enrolled_count=Count("enrolments", filter=Q(enrolments__status="enrolled")),
            waitlist_count=Count("enrolments", filter=Q(enrolments__status="waitlisted")),
        )
        .order_by("starts_at", "id")
    )


def get_session(session_id: Any, *, lock: bool = False) -> Session | None:
    try:
        if lock:
            # Lock the row alone; the related rows are read after.
            if not Session.objects.select_for_update().filter(pk=session_id).exists():
                return None
        return sessions_qs().filter(pk=session_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def session_snapshot(s: Session) -> dict[str, Any]:
    return {
        "course": str(s.course_id),
        "starts_at": s.starts_at.isoformat(),
        "ends_at": s.ends_at.isoformat(),
        "venue": s.venue,
        "capacity": s.capacity,
        "status": s.status,
    }


def _trainer(data: Mapping[str, Any], found: Session) -> None:
    if "trainer_employee_id" in data:
        raw = data.get("trainer_employee_id")
        if raw in (None, ""):
            found.trainer = None
        else:
            person = get_employee(inputs.uuid_of(raw, "trainer_employee_id"))
            if person is None:
                raise error("trainer_employee_id", "INVALID", "Choose an active employee.")
            found.trainer = person
            if not data.get("trainer_name"):
                found.trainer_name = person.full_name[:150]
    if "trainer_name" in data:
        found.trainer_name = inputs.line(data, "trainer_name", limit=150)


def _apply_session(found: Session, data: Mapping[str, Any], *, creating: bool) -> None:
    if creating or "starts_at" in data:
        found.starts_at = inputs.moment(data.get("starts_at"), "starts_at", required=True)  # type: ignore[assignment]
    if creating or "ends_at" in data:
        found.ends_at = inputs.moment(data.get("ends_at"), "ends_at", required=True)  # type: ignore[assignment]
    if found.ends_at < found.starts_at:
        raise error("ends_at", "INVALID", "The session cannot end before it starts.")
    if "venue" in data:
        found.venue = inputs.line(data, "venue", limit=200)
    if "link" in data:
        link = inputs.line(data, "link", limit=500)
        if link and not config.is_https_link(link):
            raise error("link", "INVALID", "Use a link that starts with https://.")
        found.link = link
    _trainer(data, found)
    if "capacity" in data:
        found.capacity = inputs.integer(data.get("capacity"), "capacity", minimum=1, maximum=100000)
    if "enrol_deadline" in data:
        found.enrol_deadline = inputs.moment(data.get("enrol_deadline"), "enrol_deadline")
    if found.enrol_deadline is not None and found.enrol_deadline > found.starts_at:
        raise error("enrol_deadline", "INVALID", "The deadline must be before the session starts.")
    if "hours" in data:
        found.hours = (
            config.decimal(
                data.get("hours"), "hours", minimum="0.25", maximum="1000", required=True
            )
            or found.course.duration_hours
        )
    elif creating:
        found.hours = found.course.duration_hours


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def create_session(course_id: Any, data: Mapping[str, Any], *, user: Any) -> Session:
    course = get_course(course_id, lock=True)
    if course is None:
        raise NotFound("Course not found.")
    if not course.is_active:
        raise StateInvalid("This course is not active. Switch it on before adding a session.")
    found = Session(course=course, created_by=user)
    _apply_session(found, data, creating=True)
    found.save()
    record(
        module=MODULE,
        action="session.create",
        entity_type=SESSION,
        entity_id=found.pk,
        actor=actor_of(user),
        after=session_snapshot(found),
    )
    return found


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def update_session(session_id: Any, data: Mapping[str, Any], *, user: Any) -> Session:
    from orgflow.modules.training import enrolments

    found = get_session(session_id, lock=True)
    if found is None:
        raise NotFound("Session not found.")
    if found.status != Session.Status.SCHEDULED:
        raise StateInvalid("Only a scheduled session can be changed.")
    before = session_snapshot(found)
    old_capacity = found.capacity
    _apply_session(found, data, creating=False)
    if found.capacity is not None and found.enrolled_count > found.capacity:  # type: ignore[attr-defined]
        raise StateInvalid(
            f"{found.enrolled_count} people are enrolled already;"  # type: ignore[attr-defined]
            " cancel some of them before lowering the capacity."
        )
    found.save()
    after = session_snapshot(found)
    record(
        module=MODULE,
        action="session.update",
        entity_type=SESSION,
        entity_id=found.pk,
        actor=actor_of(user),
        before=before,
        after=after,
    )
    if found.capacity != old_capacity:
        enrolments.promote(found.pk, actor=user)
    moved = any(before[k] != after[k] for k in ("starts_at", "ends_at", "venue"))
    fresh = get_session(found.pk) or found
    if moved:
        notices.tell(
            _people_of(fresh, enrolled_only=True),
            kind="training.session_changed",
            title=f"A training session changed: {fresh.course.title}",
            body=f"It now starts {fresh.starts_at.isoformat()}.",
            link=notices.session_link(fresh.pk),
            subject_type=SESSION,
            subject_id=fresh.pk,
        )
    calendar_sync.sync(fresh)
    return fresh


def _people_of(session: Session, *, enrolled_only: bool = False) -> list[Any]:
    wanted = ["enrolled"] if enrolled_only else ["enrolled", "waitlisted"]
    ids = Enrolment.objects.filter(session=session, status__in=wanted).values_list(
        "employee_id", flat=True
    )
    from orgflow.modules.accounts.interface import active_users_for_employees

    return [u.pk for u in active_users_for_employees(ids)]


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def cancel_session(session_id: Any, data: Mapping[str, Any], *, user: Any) -> Session:
    from orgflow.modules.training import enrolments

    found = get_session(session_id, lock=True)
    if found is None:
        raise NotFound("Session not found.")
    if found.status != Session.Status.SCHEDULED:
        raise StateInvalid("Only a scheduled session can be cancelled.")
    reason = inputs.line(data, "reason", limit=300)
    people = _people_of(found)
    enrolments.close_all(found, reason="session_cancelled", actor=user)
    found.status = Session.Status.CANCELLED
    found.status_note = reason
    found.cancelled_at = clock.now()
    found.save(update_fields=["status", "status_note", "cancelled_at", "updated_at"])
    record(
        module=MODULE,
        action="session.cancel",
        entity_type=SESSION,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": "scheduled"},
        after={"status": "cancelled", "people": len(people)},
    )
    notices.tell(
        people,
        kind="training.session_cancelled",
        title=f"A training session was cancelled: {found.course.title}",
        body=reason,
        link=notices.session_link(found.pk),
        subject_type=SESSION,
        subject_id=found.pk,
    )
    calendar_sync.remove(found.pk)
    return get_session(found.pk) or found


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def complete_session(session_id: Any, *, user: Any) -> Session:
    from orgflow.modules.training import enrolments

    found = get_session(session_id, lock=True)
    if found is None:
        raise NotFound("Session not found.")
    if found.status != Session.Status.SCHEDULED:
        raise StateInvalid("Only a scheduled session can be completed.")
    if found.starts_at > clock.now():
        raise StateInvalid("The session has not started yet.")
    enrolments.close_waitlist(found, reason="session_completed", actor=user)
    found.status = Session.Status.COMPLETED
    found.completed_at = clock.now()
    found.save(update_fields=["status", "completed_at", "updated_at"])
    record(
        module=MODULE,
        action="session.complete",
        entity_type=SESSION,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": "scheduled"},
        after={"status": "completed"},
    )
    return get_session(found.pk) or found
