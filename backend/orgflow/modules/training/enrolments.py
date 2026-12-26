"""Enrolment, waiting list, attendance and completion.

Every function that changes the seats of a session first locks the session row, so two people can
never take the last seat. The waiting list runs in the order people joined it and is emptied
first when a seat frees. A person's attendance and outcome are recorded by HR in scope or by the
session's trainer, never by the person themself."""

from collections.abc import Iterable, Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import clock, inputs
from orgflow.common.errors import NotFound, PermissionDenied, StateInvalid
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.organization.interface import subtree_ids
from orgflow.modules.people.interface import Employee, employees
from orgflow.modules.training import access, calendar_sync, catalogue, certificates, notices
from orgflow.modules.training.config import (
    CATALOGUE,
    MAX_ENROL_AT_ONCE,
    MODULE,
    actor_of,
    error,
)
from orgflow.modules.training.models import Enrolment, EnrolmentEvent, Session

ENTITY = "training.enrolment"


def get_enrolment(enrolment_id: Any) -> Enrolment | None:
    try:
        return (
            Enrolment.objects.select_related(
                "session", "session__course", "session__trainer", "employee", "employee__department"
            )
            .filter(pk=enrolment_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def log(enrolment: Enrolment, kind: str, user: Any, detail: str = "") -> None:
    name = ""
    if user is not None:
        employee = getattr(user, "employee", None)
        name = employee.full_name if employee is not None else (user.display_name or user.email)
    EnrolmentEvent.objects.create(
        enrolment=enrolment,
        kind=kind,
        actor=user,
        actor_name=name[:150],
        detail=detail[:300],
    )


def _audit(action: str, enrolment: Enrolment, user: Any, **after: Any) -> None:
    record(
        module=MODULE,
        action=action,
        entity_type=ENTITY,
        entity_id=enrolment.pk,
        actor=actor_of(user),
        after={
            "session": str(enrolment.session_id),
            "employee": str(enrolment.employee_id),
            **after,
        },
        sensitive_fields=("score", "feedback"),
    )


def seats_taken(session: Session) -> int:
    return Enrolment.objects.filter(session=session, status=Enrolment.Status.ENROLLED).count()


def place(
    session: Session, employee: Employee, *, user: Any, how: str = "enrolled_by_hr"
) -> Enrolment:
    """Give the person a seat, or a place on the waiting list when the session is full. The caller
    holds the session lock and has checked every rule. Returns the (new) enrolment."""
    full = session.capacity is not None and seats_taken(session) >= session.capacity
    row = Enrolment.objects.create(
        session=session,
        employee=employee,
        status=Enrolment.Status.WAITLISTED if full else Enrolment.Status.ENROLLED,
        queued_at=clock.now(),
        enrolled_by=user,
    )
    log(row, "waitlisted" if full else how, user)
    _audit("enrolment.waitlist" if full else "enrolment.enrol", row, user, status=row.status)
    return row


def promote(session_id: Any, *, actor: Any = None) -> list[Enrolment]:
    """Move people from the waiting list into free seats, first come first served."""
    session = Session.objects.select_for_update().get(pk=session_id)
    if session.status != Session.Status.SCHEDULED:
        return []
    moved: list[Enrolment] = []
    waiting = list(
        Enrolment.objects.select_related("employee")
        .filter(session=session, status=Enrolment.Status.WAITLISTED)
        .order_by("queued_at", "id")
    )
    free = (
        len(waiting)
        if session.capacity is None
        else max(0, session.capacity - seats_taken(session))
    )
    for row in waiting[:free]:
        row.status = Enrolment.Status.ENROLLED
        row.save(update_fields=["status", "updated_at"])
        log(row, "promoted", actor, "A seat became free.")
        _audit("enrolment.promote", row, actor, status=row.status)
        moved.append(row)
    if moved:
        fresh = catalogue.get_session(session.pk) or session
        notices.tell(
            [notices.account_of(r.employee_id) for r in moved],
            kind="training.enrolled",
            title=f"You have a seat: {fresh.course.title}",
            body="A place became free and you moved off the waiting list.",
            link=notices.session_link(session.pk),
            subject_type=catalogue.SESSION,
            subject_id=session.pk,
        )
        calendar_sync.sync(fresh)
    return moved


def _department_people(department_id: Any) -> list[Employee]:
    ids = subtree_ids(department_id)
    return list(employees().filter(department_id__in=ids))


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def enrol(session_id: Any, data: Mapping[str, Any], *, user: Any) -> dict[str, Any]:
    """HR enrols people (``employee_ids``) or a whole department (``department_id``). People
    outside the caller's reach, oneself, the already enrolled and inactive people are skipped and
    reported, not failed."""
    session = catalogue.get_session(session_id, lock=True)
    if session is None:
        raise NotFound("Session not found.")
    raw_ids = data.get("employee_ids") or []
    if not isinstance(raw_ids, list) or any(not isinstance(i, str) for i in raw_ids):
        raise error("employee_ids", "INVALID", "Send a list of employee ids.")
    wanted: dict[Any, Employee] = {}
    skipped: list[dict[str, str]] = []
    for raw in raw_ids:
        parsed = inputs.uuid_of(raw, "employee_ids")
        person = employees().filter(pk=parsed).first()
        if person is None:
            skipped.append({"employee_id": str(parsed), "reason": "NOT_FOUND"})
        else:
            wanted[person.pk] = person
    if data.get("department_id"):
        from orgflow.modules.organization.interface import department

        found_department = department(inputs.uuid_of(data["department_id"], "department_id"))
        if found_department is None:
            raise error("department_id", "INVALID", "Choose an active department.")
        for person in _department_people(found_department.pk):
            wanted.setdefault(person.pk, person)
    if not wanted and not skipped:
        raise error("employee_ids", "REQUIRED", "Choose at least one person or a department.")
    if len(wanted) > MAX_ENROL_AT_ONCE:
        raise error(
            "employee_ids", "TOO_MANY", f"Enrol at most {MAX_ENROL_AT_ONCE} people at a time."
        )
    if session.status != Session.Status.SCHEDULED:
        raise StateInvalid("Only a scheduled session takes enrolments.")
    if session.starts_at <= clock.now():
        raise StateInvalid("The session has started; nobody can be enrolled any more.")
    held = set(
        Enrolment.objects.filter(session=session, employee_id__in=list(wanted))
        .exclude(status=Enrolment.Status.CANCELLED)
        .values_list("employee_id", flat=True)
    )
    placed: list[Enrolment] = []
    for person in sorted(wanted.values(), key=lambda p: (p.full_name, str(p.pk))):
        # Reach first: somebody outside the caller's scope is never described (enrolled or not,
        # themselves or not), so the answer cannot be used to probe people out of reach (F13).
        if not access.in_reach(user, person):
            skipped.append({"employee_id": str(person.pk), "reason": "OUT_OF_REACH"})
        elif access.employee_id_of(user) == person.pk:
            skipped.append({"employee_id": str(person.pk), "reason": "OWN_ENROLMENT"})
        elif person.pk in held:
            skipped.append({"employee_id": str(person.pk), "reason": "ALREADY_ENROLLED"})
        else:
            placed.append(place(session, person, user=user))
    fresh = catalogue.get_session(session.pk) or session
    _tell_placed(fresh, placed)
    if placed:
        calendar_sync.sync(fresh)
    return {
        "enrolled": [str(r.pk) for r in placed if r.status == Enrolment.Status.ENROLLED],
        "waitlisted": [str(r.pk) for r in placed if r.status == Enrolment.Status.WAITLISTED],
        "skipped": skipped,
    }


def _tell_placed(session: Session, rows: Iterable[Enrolment]) -> None:
    for status, title, body in (
        (Enrolment.Status.ENROLLED, "You were enrolled", "You have a seat."),
        (
            Enrolment.Status.WAITLISTED,
            "You are on the waiting list",
            "You will be told when a seat becomes free.",
        ),
    ):
        notices.tell(
            [notices.account_of(r.employee_id) for r in rows if r.status == status],
            kind="training.enrolled",
            title=f"{title}: {session.course.title}",
            body=body,
            link=notices.session_link(session.pk),
            subject_type=catalogue.SESSION,
            subject_id=session.pk,
        )


def _cancel_row(row: Enrolment, *, reason: str, user: Any) -> None:
    row.status = Enrolment.Status.CANCELLED
    row.cancel_reason = reason
    row.cancelled_at = clock.now()
    row.save(update_fields=["status", "cancel_reason", "cancelled_at", "updated_at"])
    log(row, "cancelled", user, reason)
    _audit("enrolment.cancel", row, user, reason=reason)


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def cancel(enrolment_id: Any, *, user: Any) -> Enrolment:
    """The person cancels their own place before the session starts; HR in scope cancels any until
    the session is over. A freed seat goes to the first person on the waiting list."""
    found = get_enrolment(enrolment_id)
    if found is None or not access.may_see(user, found.employee):
        raise NotFound("Enrolment not found.")
    mine = access.employee_id_of(user) == found.employee_id
    if not mine and not access.manages(user, found.employee):
        raise PermissionDenied()
    session = catalogue.get_session(found.session_id, lock=True)
    if session is None:  # pragma: no cover (the enrolment holds a foreign key)
        raise NotFound("Enrolment not found.")
    row = Enrolment.objects.select_for_update().select_related("employee").get(pk=found.pk)
    if row.status == Enrolment.Status.CANCELLED:
        raise StateInvalid("This enrolment is cancelled already.")
    if session.status != Session.Status.SCHEDULED:
        raise StateInvalid("The session is over; the enrolment can no longer be cancelled.")
    if mine and session.starts_at <= clock.now():
        raise StateInvalid("The session has started; ask HR to change your enrolment.")
    freed = row.status == Enrolment.Status.ENROLLED
    _cancel_row(row, reason="by_person" if mine else "by_hr", user=user)
    if not mine:
        notices.tell(
            [notices.account_of(row.employee_id)],
            kind="training.enrolment_cancelled",
            title=f"Your enrolment was cancelled: {session.course.title}",
            link=notices.session_link(session.pk),
            subject_type=catalogue.SESSION,
            subject_id=session.pk,
        )
    if freed:
        promote(session.pk, actor=user)
    calendar_sync.sync(catalogue.get_session(session.pk) or session)
    return get_enrolment(row.pk) or row


def close_all(session: Session, *, reason: str, actor: Any) -> None:
    """Cancel every live enrolment of a session that is cancelled."""
    for row in (
        Enrolment.objects.select_for_update()
        .filter(session=session)
        .exclude(status=Enrolment.Status.CANCELLED)
    ):
        _cancel_row(row, reason=reason, user=actor)


def close_waitlist(session: Session, *, reason: str, actor: Any) -> None:
    for row in Enrolment.objects.select_for_update().filter(
        session=session, status=Enrolment.Status.WAITLISTED
    ):
        _cancel_row(row, reason=reason, user=actor)


# --- attendance and completion -----------------------------------------------------------------


def may_record(user: Any, row: Enrolment) -> bool:
    """HR in scope (never for oneself), or the session's trainer (never for oneself)."""
    if access.employee_id_of(user) == row.employee_id:
        return False
    trainer = row.session.trainer_id
    if trainer is not None and trainer == access.employee_id_of(user):
        return True
    return access.manages(user, row.employee)


def may_open(user: Any, row: Enrolment) -> bool:
    """May read the enrolment at all: the person, a superior, HR in scope or the trainer."""
    if access.may_see(user, row.employee):
        return True
    trainer = row.session.trainer_id
    return trainer is not None and trainer == access.employee_id_of(user)


def _recordable(user: Any, enrolment_id: Any) -> Enrolment:
    found = get_enrolment(enrolment_id)
    if found is None or not may_open(user, found):
        raise NotFound("Enrolment not found.")
    if not may_record(user, found):
        raise PermissionDenied()
    return found


def _check_held(row: Enrolment) -> None:
    if row.status != Enrolment.Status.ENROLLED:
        raise StateInvalid("Only an enrolled person has attendance or an outcome.")
    if row.session.status == Session.Status.CANCELLED:
        raise StateInvalid("The session was cancelled.")
    if row.session.starts_at > clock.now():
        raise StateInvalid("The session has not started yet.")


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def record_attendance(enrolment_id: Any, data: Mapping[str, Any], *, user: Any) -> Enrolment:
    found = _recordable(user, enrolment_id)
    catalogue.get_session(found.session_id, lock=True)
    row = Enrolment.objects.select_for_update().get(pk=found.pk)
    row.session = found.session
    row.employee = found.employee
    _check_held(row)
    value = inputs.choice(data, "attendance", ("present", "absent", "excused"), "")
    if not value:
        raise error("attendance", "REQUIRED", "Choose present, absent or excused.")
    before = row.attendance
    if before == value:
        return row
    row.attendance = value
    update = ["attendance", "updated_at"]
    voided = False
    if value != "present" and row.outcome == Enrolment.Outcome.COMPLETED:
        # A person who was not there cannot have completed: the outcome is withdrawn with it.
        row.outcome = Enrolment.Outcome.NONE
        row.outcome_at = None
        update += ["outcome", "outcome_at"]
        voided = certificates.void_for(row, user=user)
    row.save(update_fields=update)
    log(row, "attendance", user, value)
    _audit("enrolment.attendance", row, user, attendance=value, was=before, voided=voided)
    return get_enrolment(row.pk) or row


@requires_module(MODULE, CATALOGUE)
@transaction.atomic
def record_completion(enrolment_id: Any, data: Mapping[str, Any], *, user: Any) -> Enrolment:
    found = _recordable(user, enrolment_id)
    catalogue.get_session(found.session_id, lock=True)
    row = Enrolment.objects.select_for_update().get(pk=found.pk)
    row.session = found.session
    row.employee = found.employee
    _check_held(row)
    outcome = inputs.choice(data, "outcome", ("completed", "not_completed"), "")
    if not outcome:
        raise error("outcome", "REQUIRED", "Choose completed or not completed.")
    if outcome == Enrolment.Outcome.COMPLETED and row.attendance != Enrolment.Attendance.PRESENT:
        raise StateInvalid("Record that the person was present before marking them completed.")
    from orgflow.modules.training.config import decimal

    score = decimal(data.get("score"), "score", maximum="100") if "score" in data else row.score
    feedback = inputs.block(data, "feedback", limit=1000) if "feedback" in data else row.feedback
    before = row.outcome
    row.outcome = outcome
    row.score = score
    row.feedback = feedback
    row.outcome_at = clock.now()
    row.save(update_fields=["outcome", "score", "feedback", "outcome_at", "updated_at"])
    log(row, "outcome", user, outcome)
    _audit(
        "enrolment.completion",
        row,
        user,
        outcome=outcome,
        was=before,
        score=score,
        feedback=feedback,
    )
    if outcome == Enrolment.Outcome.COMPLETED:
        issued = certificates.issue_for(row, user=user)
        notices.tell(
            [notices.account_of(row.employee_id)],
            kind="training.completed",
            title=f"Training completed: {row.session.course.title}",
            body="A certificate record was added." if issued is not None else "",
            link=notices.session_link(row.session_id),
            subject_type=ENTITY,
            subject_id=row.pk,
        )
    else:
        certificates.void_for(row, user=user)
    return get_enrolment(row.pk) or row
