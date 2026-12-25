"""Position requests: a department head (or HR) asks for a position; the approval engine decides;
an approved request becomes a draft job opening for HR to complete."""

from collections.abc import Mapping
from typing import Any

from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction

from orgflow.common import inputs
from orgflow.common.errors import NotFound, StateInvalid, ValidationFailed
from orgflow.modules.accounts.interface import resolve, responsible_holders
from orgflow.modules.audit.interface import record
from orgflow.modules.modules.interface import requires_module
from orgflow.modules.notifications.interface import notify
from orgflow.modules.recruitment import config, openings
from orgflow.modules.recruitment.config import (
    MANAGE,
    MODULE,
    POSITIONS,
    REQUEST,
    SUBJECT,
    actor_of,
    error,
)
from orgflow.modules.recruitment.models import PositionRequest

SENSITIVE = ("salary_min", "salary_max", "currency")


def snapshot(r: PositionRequest) -> dict[str, Any]:
    return {
        "title": r.title,
        "department": str(r.department_id),
        "headcount": r.headcount,
        "employment_type": r.employment_type,
        "salary_min": r.salary_min,
        "salary_max": r.salary_max,
        "currency": r.currency,
        "status": r.status,
    }


def get_request(request_id: Any, *, lock: bool = False) -> PositionRequest | None:
    queryset = PositionRequest.objects.select_related(
        "department", "branch", "requester", "requester__department", "requester__branch"
    )
    if lock:
        queryset = queryset.select_for_update(of=("self",))
    try:
        return queryset.filter(pk=request_id).first()
    except (ValueError, TypeError, DjangoValidationError):
        return None


def may_request_for(user: Any, department_id: Any, branch_id: Any = None) -> bool:
    """Holders of the manage right ask for any department; others for the departments (or the
    office) their ``recruitment.position.request`` reaches."""
    if not resolve(user, MANAGE).empty:
        return True
    reach = resolve(user, REQUEST)
    return reach.contains_department(department_id) or (
        branch_id is not None and reach.contains_branch(branch_id)
    )


@requires_module(MODULE, POSITIONS)
@transaction.atomic
def create_and_submit(data: Mapping[str, Any], *, user: Any) -> PositionRequest:
    from orgflow.modules.approvals.interface import submit

    employee = getattr(user, "employee", None)
    if employee is None or employee.status != "active":
        raise ValidationFailed(
            details=[error("", "NO_EMPLOYEE", "Your account is not linked to an employee record.")]
        )
    title = inputs.line(data, "title", limit=150, required=True, label="A job title")
    department = openings._department(data.get("department_id"))
    branch = openings._branch(data.get("branch_id"))
    if not may_request_for(user, department.pk, branch.pk if branch else None):
        raise ValidationFailed(
            details=[error("department_id", "NOT_ALLOWED", "You cannot ask for a position here.")]
        )
    low = config.money(data.get("salary_min"), "salary_min")
    high = config.money(data.get("salary_max"), "salary_max")
    if low is not None and high is not None and low > high:
        raise ValidationFailed(
            details=[error("salary_max", "INVALID", "The top of the range is below the bottom.")]
        )
    made = PositionRequest.objects.create(
        title=title,
        department=department,
        branch=branch,
        headcount=inputs.integer(
            data.get("headcount", 1), "headcount", minimum=1, maximum=500, required=True
        )
        or 1,
        employment_type=config.employment_type(data.get("employment_type")),
        salary_min=low,
        salary_max=high,
        currency=config.currency_of(data.get("currency")),
        reason=inputs.block(data, "reason", limit=2000, required=True, label="A reason"),
        wanted_start=inputs.day(data.get("wanted_start"), "wanted_start"),
        requester=employee,
    )
    sent = submit(SUBJECT, made.pk, requested_by=user, requester_employee_id=employee.pk)
    made.approval_request_id = sent.pk
    made.save(update_fields=["approval_request_id"])
    record(
        module=MODULE,
        action="position_request.submit",
        entity_type="recruitment.position_request",
        entity_id=made.pk,
        actor=actor_of(user),
        after=snapshot(made),
        sensitive_fields=SENSITIVE,
    )
    return made


@requires_module(MODULE, POSITIONS)
@transaction.atomic
def cancel(request_id: Any, *, user: Any) -> PositionRequest:
    from orgflow.modules.approvals.interface import cancel_open_request, lock_open_request

    lock_open_request(SUBJECT, request_id)
    found = get_request(request_id, lock=True)
    if found is None or found.requester_id != getattr(user, "employee_id", None):
        raise NotFound("Position request not found.")
    if found.status != PositionRequest.Status.SUBMITTED:
        raise StateInvalid("Only a request that waits for approval can be withdrawn.")
    found.status = PositionRequest.Status.CANCELLED
    found.save(update_fields=["status"])
    cancel_open_request(SUBJECT, found.pk, actor=actor_of(user))
    record(
        module=MODULE,
        action="position_request.cancel",
        entity_type="recruitment.position_request",
        entity_id=found.pk,
        actor=actor_of(user),
        before={"status": "submitted"},
        after={"status": "cancelled"},
    )
    return found


# --- the engine's callbacks --------------------------------------------------------------------


def mark_approved(request_id: str, approval_id: str, *, by: Any = None) -> None:
    found = PositionRequest.objects.select_for_update().filter(pk=request_id).first()
    if found is None or found.status != PositionRequest.Status.SUBMITTED:
        return
    found.status = PositionRequest.Status.APPROVED
    found.save(update_fields=["status"])
    opening = openings.create_from_request(found, by=by)
    record(
        module=MODULE,
        action="position_request.approve",
        entity_type="recruitment.position_request",
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "approved", "opening": str(opening.pk)},
        context={"approval_request": approval_id},
    )
    # The requester is told by the engine ("Request approved"); HR learns that a draft is waiting.
    recipients = responsible_holders(MANAGE, None)
    if recipients:
        notify(
            recipients,
            source_module=MODULE,
            kind="recruitment.position_approved",
            title="A position was approved",
            body=f"{found.title}: complete and publish the opening."[:500],
            link=f"/recruitment/openings/{opening.pk}",
            subject_type="recruitment.opening",
            subject_id=opening.pk,
        )


def mark_rejected(request_id: str, approval_id: str, comment: str, *, by: Any = None) -> None:
    found = PositionRequest.objects.select_for_update().filter(pk=request_id).first()
    if found is None or found.status != PositionRequest.Status.SUBMITTED:
        return
    found.status = PositionRequest.Status.REJECTED
    found.save(update_fields=["status"])
    record(
        module=MODULE,
        action="position_request.reject",
        entity_type="recruitment.position_request",
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "rejected"},
        context={"approval_request": approval_id},
    )


def mark_cancelled(request_id: str, approval_id: str, *, by: Any = None) -> None:
    found = PositionRequest.objects.select_for_update().filter(pk=request_id).first()
    if found is None or found.status != PositionRequest.Status.SUBMITTED:
        return
    found.status = PositionRequest.Status.CANCELLED
    found.save(update_fields=["status"])
    record(
        module=MODULE,
        action="position_request.cancel",
        entity_type="recruitment.position_request",
        entity_id=found.pk,
        actor=actor_of(by),
        before={"status": "submitted"},
        after={"status": "cancelled"},
        context={"approval_request": approval_id},
    )


__all__ = ["SUBJECT"]
