"""Training requests: an employee asks for a training (optionally a session) with a reason; the
approval engine sends it to the line manager (HR can be added as a further level in the workflow);
an approval enrols the person when a session was named and is still open, and otherwise tells HR
that a session has to be chosen."""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock, inputs
from orgflow.common.errors import Conflict, NotFound, StateInvalid
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.training import access, calendar_sync, catalogue, enrolments, notices
from orgflow.modules.training.config import MODULE, REQUESTS, SUBJECT, actor_of, error
from orgflow.modules.training.models import Enrolment, Session, TrainingRequest

ENTITY = "training.request"


def get_request(request_id: Any, *, lock: bool = False) -> TrainingRequest | None:
    queryset = TrainingRequest.objects.select_related(
        "employee", "employee__department", "course", "session", "enrolment"
    )
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=request_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def snapshot(r: TrainingRequest) -> dict[str, Any]:
    return {
        "employee": str(r.employee_id),
        "course": str(r.course_id),
        "session": str(r.session_id) if r.session_id else None,
        "status": r.status,
    }


def session_open_for_request(session: Session) -> str | None:
    """Why an employee cannot ask for this session, or ``None`` when they can."""
    now = clock.now()
    if session.status != Session.Status.SCHEDULED:
        return "This session is not open."
    if session.starts_at <= now:
        return "This session has started."
    if session.enrol_deadline is not None and session.enrol_deadline < now:
        return "The enrolment deadline of this session has passed."
    return None


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def create_and_submit(data: Mapping[str, Any], *, user: Any) -> TrainingRequest:
    from orgflow.modules.approvals.interface import submit

    employee = getattr(user, "employee", None)
    if employee is None or employee.status != "active":
        raise error("", "NO_EMPLOYEE", "Your account is not linked to an employee record.")
    course = catalogue.get_course(inputs.uuid_of(data.get("course_id"), "course_id"))
    if course is None or not course.is_active:
        raise error("course_id", "INVALID", "Choose a course from the catalogue.")
    session = None
    if data.get("session_id") not in (None, ""):
        session = catalogue.get_session(inputs.uuid_of(data["session_id"], "session_id"))
        if session is None or session.course_id != course.pk:
            raise error("session_id", "INVALID", "Choose a session of this course.")
        why = session_open_for_request(session)
        if why:
            raise error("session_id", "NOT_OPEN", why)
        if (
            Enrolment.objects.filter(session=session, employee=employee)
            .exclude(status=Enrolment.Status.CANCELLED)
            .exists()
        ):
            raise error("session_id", "ALREADY_ENROLLED", "You are enrolled in this session.")
    reason = inputs.block(data, "reason", limit=1000, required=True, label="A reason")
    try:
        with transaction.atomic():
            made = TrainingRequest.objects.create(
                employee=employee,
                course=course,
                session=session,
                reason=reason,
            )
    except IntegrityError:
        raise Conflict("You have asked for this course already; wait for the answer.") from None
    sent = submit(SUBJECT, made.pk, requested_by=user, requester_employee_id=employee.pk)
    made.approval_request_id = sent.pk
    made.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="request.submit",
        entity_type=ENTITY,
        entity_id=made.pk,
        actor=actor_of(user),
        after=snapshot(made),
    )
    return get_request(made.pk) or made


@requires_module(MODULE, REQUESTS)
@transaction.atomic
def cancel(request_id: Any, *, user: Any) -> TrainingRequest:
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(SUBJECT, request_id)
    found = get_request(request_id, lock=True)
    if found is None or found.employee_id != access.employee_id_of(user):
        raise NotFound("Training request not found.")
    if found.status != TrainingRequest.Status.SUBMITTED:
        raise StateInvalid("Only a request that waits for approval can be withdrawn.")
    found.status = TrainingRequest.Status.CANCELLED
    found.save(update_fields=["status", "updated_at"])
    cancel_open_request(SUBJECT, found.pk, actor=actor_of(user))
    record(
        module=MODULE,
        action="request.cancel",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": "submitted"},
        after={"status": "cancelled"},
    )
    return get_request(found.pk) or found


# --- the engine's callbacks --------------------------------------------------------------------


def _locked_open(request_id: str) -> TrainingRequest | None:
    found = (
        TrainingRequest.objects.select_for_update(of=("self",))
        .select_related("employee", "course", "session")
        .filter(pk=request_id)
        .first()
    )
    if found is None or found.status != TrainingRequest.Status.SUBMITTED:
        return None
    return found


def mark_approved(request_id: str, approval_id: str, *, by: Any = None) -> None:
    found = _locked_open(request_id)
    if found is None:
        return
    found.status = TrainingRequest.Status.APPROVED
    found.decided_at = clock.now()
    found.save(update_fields=["status", "decided_at", "updated_at"])
    placed: Enrolment | None = None
    if found.session_id is not None:
        session = catalogue.get_session(found.session_id, lock=True)
        if (
            session is not None
            and session.status == Session.Status.SCHEDULED
            and session.starts_at > clock.now()
            and not Enrolment.objects.filter(session=session, employee=found.employee)
            .exclude(status=Enrolment.Status.CANCELLED)
            .exists()
        ):
            placed = enrolments.place(session, found.employee, user=by, how="enrolled_by_request")
            found.enrolment = placed
            found.save(update_fields=["enrolment", "updated_at"])
            calendar_sync.sync(catalogue.get_session(session.pk) or session)
    record(
        module=MODULE,
        action="request.approve",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "approved", "enrolment": str(placed.pk) if placed else None},
        context={"approval_request": approval_id},
    )
    # The requester hears the decision from the engine ("Request approved"). Their seat is a second,
    # useful message to the same person; HR is told only when somebody has to pick a session.
    if placed is not None:
        notices.tell(
            [notices.account_of(found.employee_id)],
            kind="training.enrolled",
            title=(
                f"You have a seat: {found.course.title}"
                if placed.status == Enrolment.Status.ENROLLED
                else f"You are on the waiting list: {found.course.title}"
            ),
            link=notices.session_link(found.session_id),
            subject_type=catalogue.SESSION,
            subject_id=found.session_id,
        )
    else:
        notices.tell(
            notices.hr_of(found.employee),
            kind="training.request_needs_session",
            title=f"Choose a session for an approved training request: {found.course.title}",
            body=f"{found.employee.full_name} asked for it and a manager approved.",
            link=f"/training/requests/{found.pk}",
            subject_type=ENTITY,
            subject_id=found.pk,
        )


def mark_rejected(request_id: str, approval_id: str, comment: str, *, by: Any = None) -> None:
    found = _locked_open(request_id)
    if found is None:
        return
    found.status = TrainingRequest.Status.REJECTED
    found.decided_at = clock.now()
    found.save(update_fields=["status", "decided_at", "updated_at"])
    record(
        module=MODULE,
        action="request.reject",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "rejected"},
        context={"approval_request": approval_id},
    )


def mark_cancelled(request_id: str, approval_id: str, *, by: Any = None) -> None:
    found = _locked_open(request_id)
    if found is None:
        return
    found.status = TrainingRequest.Status.CANCELLED
    found.save(update_fields=["status", "updated_at"])
    record(
        module=MODULE,
        action="request.cancel",
        entity_type=ENTITY,
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "cancelled"},
        context={"approval_request": approval_id},
    )
