"""Explanations of very late arrivals and early leaves, decided through the approval engine.

A person sends one explanation per day and kind until the deadline of the rules. The line manager
(or whoever the workflow names, with the usual escalation) accepts or rejects it. An accepted
explanation lifts the pay effect of that kind (``daystatus``); a rejected or expired one leaves it.
A decision is final: there is one explanation per person, day and kind.

Nothing here is a pay rule: the day's outcome comes from ``daystatus`` and is kept by
``outcomes``.
"""

import datetime as dt
import uuid
from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import IntegrityError, transaction

from orgflow.common import clock
from orgflow.common.errors import (
    Conflict,
    FeatureDisabled,
    ModuleDisabled,
    NotFound,
    ValidationFailed,
)
from orgflow.modules.attendance import daystatus, outcomes, timeutil
from orgflow.modules.attendance.models import (
    AttendanceExplanation,
    ExplanationPrompt,
)
from orgflow.modules.attendance.records import _employee, lock_employee
from orgflow.modules.audit.interface import SYSTEM_ACTOR, Actor, record
from orgflow.modules.files.interface import link as link_file
from orgflow.modules.files.interface import retire as retire_file
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify

MODULE = "attendance"
SUBJECT = "attendance.explanation"
EXPLANATIONS = "attendance.explanations"
PURPOSE = "attendance.explanation_attachment"
KINDS = [k for k, _ in AttendanceExplanation.Kind.choices]
KIND_TEXT = {"very_late": "late arrival", "early_leave": "early leave"}


def _bad(field: str, code: str, message: str) -> ValidationFailed:
    return ValidationFailed(details=[timeutil.error(field, code, message)])


def snapshot(e: AttendanceExplanation) -> dict[str, Any]:
    """What the audit log keeps: the facts, not the person's words."""
    return {
        "employee": str(e.employee_id),
        "work_date": e.work_date.isoformat(),
        "kind": e.kind,
        "status": e.status,
        "deadline": e.deadline.isoformat(),
        "has_attachment": e.attachment_file_id is not None,
    }


def get_explanation(explanation_id: Any) -> AttendanceExplanation | None:
    try:
        return (
            AttendanceExplanation.objects.select_related(
                "employee", "employee__department", "employee__branch"
            )
            .filter(pk=explanation_id)
            .first()
        )
    except (ValueError, TypeError, DjangoValidationError):
        return None


def _clean_attachment(value: Any) -> uuid.UUID | None:
    if value in (None, ""):
        return None
    try:
        return value if isinstance(value, uuid.UUID) else uuid.UUID(str(value))
    except ValueError:
        raise _bad("attachment_file_id", "INVALID", "The attachment is not valid.") from None


@requires_module(MODULE, EXPLANATIONS)
@transaction.atomic
def create(employee_id: Any, data: Mapping[str, Any], *, user: Any) -> AttendanceExplanation:
    """The person explains a day (their own: nobody explains for someone else)."""
    from orgflow.modules.approvals.interface import submit

    unknown = sorted(set(data) - {"work_date", "kind", "reason", "attachment_file_id"})
    if unknown:
        raise _bad(unknown[0], "UNKNOWN", "This field does not exist.")
    employee = _employee(employee_id)
    if getattr(user, "employee_id", None) != employee.pk:
        raise NotFound("Day not found.")
    work_date = timeutil.parse_date(data.get("work_date"), "work_date")
    kind = data.get("kind")
    if kind not in KINDS:
        raise _bad("kind", "INVALID", "Choose a late arrival or an early leave.")
    reason = data.get("reason")
    if not isinstance(reason, str) or not 1 <= len(reason.strip()) <= 500:
        raise _bad("reason", "INVALID", "Give a reason of up to 500 characters.")
    attachment = _clean_attachment(data.get("attachment_file_id"))
    lock_employee(employee.pk)
    if AttendanceExplanation.objects.filter(
        employee_id=employee.pk, work_date=work_date, kind=kind
    ).exists():
        raise Conflict("You have already explained this.")
    day = daystatus.compute([employee], work_date, work_date).get((employee.pk, work_date))
    if day is None or (kind not in day.needs):
        if day is not None and day.explain_by is not None and timeutil.today() > day.explain_by:
            raise _bad("work_date", "DEADLINE_PASSED", "The time to explain this day has passed.")
        raise _bad("kind", "NOT_NEEDED", "There is nothing to explain for this day.")
    deadline = day.explain_by or timeutil.today()
    try:
        with transaction.atomic():
            explanation = AttendanceExplanation.objects.create(
                employee_id=employee.pk,
                work_date=work_date,
                kind=kind,
                reason=reason.strip(),
                attachment_file_id=attachment,
                deadline=deadline,
                created_by_id=user.pk,
            )
    except IntegrityError:
        raise Conflict("You have already explained this.") from None
    if attachment is not None:
        link_file(
            attachment,
            user=user,
            owner_module=MODULE,
            owner_type=SUBJECT,
            owner_id=explanation.pk,
            purpose=PURPOSE,
        )
    request = submit(SUBJECT, explanation.pk, requested_by=user, requester_employee_id=employee.pk)
    explanation.approval_request_id = request.pk
    explanation.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="attendance_explanation.create",
        entity_type="attendance_explanation",
        entity_id=explanation.pk,
        actor=Actor(user_id=user.pk),
        after=snapshot(explanation),
    )
    outcomes.refresh([employee], work_date, work_date)
    return explanation


def _locked(explanation_id: Any) -> AttendanceExplanation:
    try:
        return AttendanceExplanation.objects.select_for_update().get(pk=explanation_id)
    except (AttendanceExplanation.DoesNotExist, ValueError, TypeError, DjangoValidationError):
        raise NotFound("Explanation not found.") from None


def _actor_of(by: Any) -> Actor:
    return Actor(user_id=by.pk) if by is not None else SYSTEM_ACTOR


def _decide(
    explanation_id: str, status: str, request_id: str, comment: str, by: Any
) -> AttendanceExplanation | None:
    explanation = _locked(explanation_id)
    if explanation.status != AttendanceExplanation.Status.PENDING:
        return None
    before = snapshot(explanation)
    explanation.status = status
    explanation.decided_by_id = getattr(by, "pk", None)
    explanation.decided_at = clock.now()
    explanation.note = (comment or "")[:500]
    explanation.save(update_fields=["status", "decided_by", "decided_at", "note", "updated_at"])
    record(
        module=MODULE,
        action=f"attendance_explanation.{status}",
        entity_type="attendance_explanation",
        entity_id=explanation.pk,
        actor=_actor_of(by),
        before=before,
        after=snapshot(explanation),
        context={"approval_request": request_id},
    )
    outcomes.refresh([explanation.employee], explanation.work_date, explanation.work_date)
    return explanation


def mark_accepted(explanation_id: str, request_id: str, *, by: Any = None) -> None:
    _decide(explanation_id, AttendanceExplanation.Status.ACCEPTED, request_id, "", by)


def mark_rejected(explanation_id: str, request_id: str, comment: str, *, by: Any = None) -> None:
    _decide(explanation_id, AttendanceExplanation.Status.REJECTED, request_id, comment, by)


def mark_cancelled(explanation_id: str, request_id: str, *, by: Any = None) -> None:
    """The person withdrew the request: the explanation is removed so they can send it again."""
    explanation = _locked(explanation_id)
    if explanation.status != AttendanceExplanation.Status.PENDING:
        return
    before = snapshot(explanation)
    employee, day, file_id = (
        explanation.employee,
        explanation.work_date,
        explanation.attachment_file_id,
    )
    explanation.delete()
    if file_id is not None:
        retire_file(file_id, owner_type=SUBJECT, owner_id=explanation_id)
    record(
        module=MODULE,
        action="attendance_explanation.cancel",
        entity_type="attendance_explanation",
        entity_id=explanation_id,
        actor=_actor_of(by),
        before=before,
        context={"approval_request": request_id},
    )
    outcomes.refresh([employee], day, day)


# --- reading -------------------------------------------------------------------------------------


def body(e: AttendanceExplanation, *, with_employee: bool = False) -> dict[str, Any]:
    result: dict[str, Any] = {
        "id": e.pk,
        "work_date": e.work_date,
        "kind": e.kind,
        "reason": e.reason,
        "status": e.status,
        "deadline": e.deadline,
        "attachment_file_id": e.attachment_file_id,
        "approval_request_id": e.approval_request_id,
        "decided_at": e.decided_at,
        "note": e.note,
        "created_at": e.created_at,
    }
    if with_employee:
        emp = e.employee
        result["employee"] = {
            "id": emp.pk,
            "employee_code": emp.employee_code,
            "full_name": emp.full_name,
        }
    return result


# --- jobs ----------------------------------------------------------------------------------------


def _tell(explanation: AttendanceExplanation, kind: str, title: str) -> None:
    from orgflow.modules.accounts.interface import active_user_for_employee

    user = active_user_for_employee(explanation.employee_id)
    if user is None:
        return
    try:
        notify(
            [user.pk],
            source_module=MODULE,
            kind=kind,
            title=title,
            body=f"Attendance of {explanation.work_date.isoformat()}",
            link="/attendance",
            subject_type=SUBJECT,
            subject_id=explanation.pk,
        )
    except (ModuleDisabled, FeatureDisabled):
        return


def expire_overdue() -> int:
    """Explanations still waiting after their deadline expire (the day then costs pay) and their
    approval requests are closed. The person is told."""
    from orgflow.modules.approvals.interface import cancel_open_request

    today = timeutil.today()
    expired = 0
    ids = list(
        AttendanceExplanation.objects.filter(
            status=AttendanceExplanation.Status.PENDING, deadline__lt=today
        ).values_list("pk", flat=True)[:500]
    )
    for pk in ids:
        with transaction.atomic():
            explanation = _locked(pk)
            if explanation.status != AttendanceExplanation.Status.PENDING:
                continue
            explanation.status = AttendanceExplanation.Status.EXPIRED
            explanation.decided_at = clock.now()
            explanation.note = "Not decided before the deadline."
            explanation.save(update_fields=["status", "decided_at", "note", "updated_at"])
            cancel_open_request(SUBJECT, explanation.pk, actor=SYSTEM_ACTOR)
            record(
                module=MODULE,
                action="attendance_explanation.expired",
                entity_type="attendance_explanation",
                entity_id=explanation.pk,
                actor=SYSTEM_ACTOR,
                after=snapshot(explanation),
            )
            outcomes.refresh([explanation.employee], explanation.work_date, explanation.work_date)
        _tell(
            explanation,
            "attendance.explanation_expired",
            f"Your explanation of {explanation.work_date.isoformat()} was not decided in time",
        )
        expired += 1
    return expired


def send_prompts(*, days_back: int = 1) -> int:
    """Ask for an explanation of the last days that need one (once per person, day and kind)."""
    from orgflow.modules.accounts.interface import active_user_for_employee
    from orgflow.modules.people.interface import employees as people_employees

    today = timeutil.today()
    start = today - dt.timedelta(days=days_back)
    people = list(people_employees())
    sent = 0
    for offset in range(0, len(people), 200):
        batch = people[offset : offset + 200]
        for (employee_id, day_date), day in daystatus.compute(batch, start, today).items():
            for kind in day.needs:
                user = active_user_for_employee(employee_id)
                if user is None:
                    continue
                try:
                    with transaction.atomic():
                        ExplanationPrompt.objects.create(
                            employee_id=employee_id, work_date=day_date, kind=kind
                        )
                        label = day_date.strftime("%d %b %Y")
                        notify(
                            [user.pk],
                            source_module=MODULE,
                            kind="attendance.explanation_needed",
                            title=f"Please explain your {KIND_TEXT[kind]} on {label}",
                            body=f"Send your reason by {day.explain_by:%d %b %Y}.",
                            link="/attendance",
                            subject_type="attendance.day",
                            subject_id=f"{employee_id}:{day_date}:{kind}",
                        )
                except IntegrityError:
                    continue  # asked before
                except (ModuleDisabled, FeatureDisabled):
                    return sent
                sent += 1
    return sent
